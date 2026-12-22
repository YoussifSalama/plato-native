import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { JobRemoteType, JobSource } from '@prisma/client';

jest.mock('../discovery/job-freshness.service', () => ({
  ...jest.requireActual('../discovery/job-freshness.service'),
  probeListing: jest.fn(),
}));

import { probeListing } from '../discovery/job-freshness.service';
import { AlertMatcherService, SeekerWork } from './alert-matcher.service';
import {
  headline,
  isDue,
  JobLike,
  matchesAlert,
  placeOk,
  verdict,
  withinLimits,
} from './alert-rules';
import { digestEmail } from './digest-email';
import { DigestService } from './digest.service';
import { InsightsService } from './insights.service';
import { normalizeCompany } from '../discovery/company';

// A mock method that resolves to a fixed value.
const ok =
  <T>(v: T) =>
  () =>
    Promise.resolve(v);
const probe = probeListing as jest.MockedFunction<typeof probeListing>;
const NOW = new Date('2026-10-27T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

let ids = 0;
const job = (
  over: Partial<JobLike & { url: string; apply_url: string | null }> = {},
) => ({
  id: `j${++ids}`,
  source: JobSource.LINKEDIN as JobSource,
  title: 'Frontend Engineer',
  company: 'Stripe',
  location: 'Cairo, Egypt',
  remote_type: JobRemoteType.ONSITE as JobRemoteType,
  posted_at: daysAgo(1) as Date | null,
  created_at: daysAgo(1),
  expired_at: null as Date | null,
  checked_at: null as Date | null,
  url: 'https://example.com/job',
  apply_url: null as string | null,
  // An accountant's job (ESCO 2411.1) unless a case says otherwise.
  occupation: '2411.1' as string | null,
  ...over,
});

// A follow: the company Stripe unless a case says otherwise.
const field = (over = {}) => ({
  id: 'a1',
  job_seeker_id: 's1',
  kind: 'COMPANY' as 'COMPANY' | 'FIELD',
  title: null as string | null,
  location: null as string | null,
  remote_only: false as boolean | null,
  company: 'Stripe' as string | null,
  company_key: 'stripe' as string | null,
  paused: false,
  created_at: daysAgo(10),
  updated_at: daysAgo(10),
  ...over,
});

describe('matchesAlert and placeOk', () => {
  it('following a company matches every spelling of it, and paused alerts match nothing', () => {
    const c = field();
    expect(
      matchesAlert(c, job({ company: 'Stripe, Inc.', title: 'Accountant' })),
    ).toBe(true);
    expect(matchesAlert(c, job({ company: 'Stripes Media' }))).toBe(false);
    expect(
      matchesAlert({ ...c, paused: true }, job({ company: 'Stripe' })),
    ).toBe(false);
  });

  it('a followed job title (older rows) sends nothing (owner, 22 Dec: companies only)', () => {
    const t = field({
      kind: 'FIELD',
      title: 'Accountant',
      company: null,
      company_key: null,
    });
    expect(matchesAlert(t, job({ title: 'Accountant' }))).toBe(false);
  });

  it("a place narrows it, remote jobs count when they hire from the city's country; remote-only means remote only", () => {
    const cairo = { location: 'Cairo', remote_only: false };
    expect(placeOk(cairo, job({ location: 'Cairo, Egypt' }))).toBe(true);
    expect(placeOk(cairo, job({ location: 'Berlin' }))).toBe(false);
    const remoteIn = (location: string) =>
      job({ location, remote_type: JobRemoteType.REMOTE });
    expect(placeOk(cairo, remoteIn('Berlin'))).toBe(false);
    expect(placeOk(cairo, remoteIn('Anywhere'))).toBe(true);
    expect(placeOk(cairo, remoteIn('Egypt'))).toBe(true);
    const remote = { location: null, remote_only: true };
    expect(placeOk(remote, job())).toBe(false);
    expect(placeOk(remote, remoteIn('Anywhere'))).toBe(true);
    // No place asked (or willing to move): anywhere.
    expect(placeOk(null, job({ location: 'Berlin' }))).toBe(true);
  });

  it('a country matches any place in it; a remote job placed elsewhere does not', () => {
    const egypt = { location: 'Egypt', remote_only: false };
    expect(placeOk(egypt, job({ location: 'Nasr City' }))).toBe(true);
    expect(placeOk(egypt, job({ location: 'Giza, EG' }))).toBe(true);
    const remoteIn = (location: string) =>
      job({ location, remote_type: JobRemoteType.REMOTE });
    expect(placeOk(egypt, remoteIn('Berlin, Germany'))).toBe(false);
    expect(placeOk(egypt, remoteIn('Anywhere'))).toBe(true);
  });
});

describe('plan limits and cadence', () => {
  it('after a downgrade, the oldest alerts within the plan keep working', () => {
    const alerts = [1, 2, 3, 4, 5].map((i) =>
      field({ id: `a${i}`, created_at: daysAgo(10 - i) }),
    );
    const six = [...alerts, field({ id: 'a6', created_at: daysAgo(1) })];
    // Board 4b: Free follows 5 companies and, the same, 5 job titles.
    expect(withinLimits(six, 'free').map((a) => a.id)).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
    ]);
    expect(withinLimits(six, 'pro')).toHaveLength(6);
  });

  it('a digest is due after its cadence, never before', () => {
    expect(isDue({ cadence: 'EVERY_3_DAYS', last_digest_at: null }, NOW)).toBe(
      true,
    );
    expect(
      isDue({ cadence: 'EVERY_3_DAYS', last_digest_at: daysAgo(2) }, NOW),
    ).toBe(false);
    expect(
      isDue({ cadence: 'EVERY_3_DAYS', last_digest_at: daysAgo(3) }, NOW),
    ).toBe(true);
    expect(isDue({ cadence: 'WEEKLY', last_digest_at: daysAgo(6) }, NOW)).toBe(
      false,
    );
    expect(isDue({ cadence: 'DAILY', last_digest_at: daysAgo(1) }, NOW)).toBe(
      true,
    );
  });
});

describe('verdict: never send a closed or stale job', () => {
  it('closed, or older than three weeks: dropped', () => {
    expect(verdict(job({ expired_at: daysAgo(1) }), NOW)).toEqual({
      send: false,
      reason: 'closed',
    });
    expect(verdict(job({ posted_at: daysAgo(22) }), NOW)).toEqual({
      send: false,
      reason: 'too_old',
    });
  });

  it('an open job-index row goes whatever its posted date; a closed one never', () => {
    expect(verdict(job({ feed: 'ATS', posted_at: daysAgo(90) }), NOW)).toEqual({
      send: true,
    });
    expect(verdict(job({ feed: 'JB', expired_at: daysAgo(1) }), NOW)).toEqual({
      send: false,
      reason: 'closed',
    });
  });

  it('a board we can look at is looked at again unless we just did', () => {
    expect(verdict(job({ source: JobSource.GREENHOUSE }), NOW)).toEqual({
      check: true,
    });
    expect(
      verdict(
        job({
          source: JobSource.GREENHOUSE,
          checked_at: new Date(NOW.getTime() - 3_600_000),
        }),
        NOW,
      ),
    ).toEqual({ send: true });
  });

  it("a board we can't look at only sends jobs from the last week", () => {
    expect(verdict(job({ posted_at: daysAgo(3) }), NOW)).toEqual({
      send: true,
    });
    expect(verdict(job({ posted_at: daysAgo(9) }), NOW)).toEqual({
      send: false,
      reason: 'unverified',
    });
  });
});

describe('the digest', () => {
  it('reads as one line about what is in it', () => {
    const alerts = [
      { id: 'a1', kind: 'FIELD', title: 'Frontend Engineer', company: null },
      { id: 'a2', kind: 'COMPANY', title: null, company: 'Stripe' },
    ];
    const jobs = [
      { alertId: 'a1', company: 'X' },
      { alertId: 'a1', company: 'Y' },
      { alertId: 'a2', company: 'Stripe' },
    ];
    expect(headline(jobs, alerts)).toBe(
      '2 Frontend Engineer jobs and 1 at Stripe',
    );
  });

  it('the email lists ten, counts the rest, escapes what boards wrote, and can be stopped', () => {
    const jobs = Array.from({ length: 13 }, (_, i) => ({
      title: i === 0 ? '<script>x</script> Engineer' : `Role ${i}`,
      company: 'Acme',
      location: 'Cairo',
      remote: false,
      posted_at: daysAgo(1),
      url: `https://example.com/${i}`,
    }));
    const m = digestEmail({
      name: 'Mona Ali',
      headline: '13 Engineer jobs',
      jobs,
      appUrl: 'https://app.plato',
      unsubscribeUrl: 'https://app.plato/unsubscribe?token=t',
      cadenceLabel: 'every 3 days',
      now: NOW,
    });
    expect(m.subject).toBe('13 new jobs: 13 Engineer jobs');
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('See all 13 jobs');
    expect((m.html.match(/Posted yesterday/g) ?? []).length).toBe(10);
    expect(m.text).toContain('3 more: https://app.plato/insights');
    expect(m.html).toContain('unsubscribe?token=t');
  });
});

// A small in-memory stand-in for the Prisma calls these services make.
function fakeDb(state: {
  jobs: ReturnType<typeof job>[];
  alerts?: ReturnType<typeof field>[];
  settings?: Record<string, unknown>[];
}) {
  const matches: Record<string, unknown>[] = [];
  const digests: Record<string, unknown>[] = [];
  const settings = state.settings ?? [];
  let cursor: { at: Date; last_id: string | null } | null = null;
  // Prisma on Mongo: `null` matches a null value only; a field never written needs isSet: false.
  const cmp = (a: unknown, b: unknown) =>
    a instanceof Date && b instanceof Date
      ? a.getTime() - b.getTime()
      : String(a).localeCompare(String(b));
  const hit = (
    row: Record<string, unknown>,
    where: Record<string, unknown> = {},
  ): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'OR')
        return (v as Record<string, unknown>[]).some((w) => hit(row, w));
      if (k === 'AND')
        return (v as Record<string, unknown>[]).every((w) => hit(row, w));
      const val = row[k];
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        const o = v as Record<string, unknown>;
        const low = (x: unknown) => String(x ?? '').toLowerCase();
        return Object.entries(o).every(([op, x]) => {
          if (op === 'isSet') return (val !== undefined) === x;
          if (op === 'in') return (x as unknown[]).includes(val);
          if (op === 'gt') return val != null && cmp(val, x) > 0;
          if (op === 'gte') return val != null && cmp(val, x) >= 0;
          if (op === 'lte') return val != null && cmp(val, x) <= 0;
          if (op === 'not') return val !== x;
          if (op === 'contains') return low(val).includes(low(x));
          if (op === 'startsWith') return low(val).startsWith(low(x));
          return true; // mode
        });
      }
      if (v instanceof Date)
        return val instanceof Date && val.getTime() === v.getTime();
      return v === null ? val === null : val === v;
    });
  const db = {
    insightsCursor: {
      findUnique: async () => cursor,
      upsert: async ({
        update,
      }: {
        update: { at: Date; last_id: string | null };
      }) => (cursor = { ...update }),
    },
    job: {
      findMany: async ({
        where,
        take,
      }: {
        where: Record<string, unknown>;
        take?: number;
      }) =>
        state.jobs
          .filter((j) => hit(j, where))
          .sort(
            (a, b) =>
              a.created_at.getTime() - b.created_at.getTime() ||
              a.id.localeCompare(b.id),
          )
          .slice(0, take ?? 1e9),
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: object;
      }) =>
        Object.assign(
          state.jobs.find((j) => j.id === where.id)!,
          data,
        ),
    },
    jobAlert: {
      findMany: async ({ where }: { where?: Record<string, unknown> } = {}) =>
        (state.alerts ?? []).filter((a) => hit(a, where)),
    },
    jobSeeker: {
      findMany: async () => [{ id: 's1', user_id: 'u1' }],
      findUnique: async () => ({
        user: {
          email: 'mona@example.com',
          full_name: 'Mona Ali',
          email_verified_at: NOW,
        },
      }),
    },
    creditAccount: { findMany: async () => [{ user_id: 'u1', plan: 'free' }] },
    alertMatch: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (
          matches.some(
            (m) =>
              m.job_seeker_id === data.job_seeker_id &&
              m.job_id === data.job_id,
          )
        )
          throw new Error('unique');
        matches.push({ ...data });
      },
      upsert: async ({ create }: { create: Record<string, unknown> }) => {
        const dup = matches.find(
          (m) =>
            m.job_seeker_id === create.job_seeker_id &&
            m.job_id === create.job_id,
        );
        if (!dup) matches.push({ ...create });
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        matches.filter((m) => hit(m, where)),
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: object;
      }) =>
        matches
          .filter((m) => hit(m, where))
          .forEach((m) => Object.assign(m, data)),
    },
    alertSettings: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        settings.filter((s) => hit(s, where)),
      findUnique: async ({ where }: { where: Record<string, unknown> }) =>
        settings.find((s) => hit(s, where)) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: object;
      }) =>
        Object.assign(
          settings.find((s) => hit(s, where))!,
          data,
        ),
    },
    alertDigest: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const d = { id: `d${digests.length + 1}`, created_at: NOW, ...data };
        digests.push(d);
        return d;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: object;
      }) =>
        Object.assign(
          digests.find((d) => d.id === where.id)!,
          data,
        ),
    },
  };
  return { db, matches, digests, settings };
}

// The matcher with a seeker whose work is known: an accountant (2411.1) in Egypt, match % by title.
class TestMatcher extends AlertMatcherService {
  work: SeekerWork | null = {
    codes: ['2411.1'],
    names: ['Accountant', 'accountant'],
    place: { location: 'Egypt', remote_only: false },
    fit: (j) => (j.title.includes('Senior') ? 64 : 82),
  };
  protected workOf() {
    return Promise.resolve(this.work);
  }
}

describe('AlertMatcherService', () => {
  it("holds a followed company's new jobs of the seeker's own work, in their place, with the match %, once each", async () => {
    const jobs = [
      job({ feed: 'ATS', title: 'Accountant', created_at: daysAgo(0.2) }),
      // Another occupation at the same company: never sent.
      job({
        feed: 'ATS',
        title: 'Frontend Engineer',
        occupation: '2512.4',
        created_at: daysAgo(0.2),
      }),
      // Their work, but in another country.
      job({
        feed: 'JB',
        title: 'Senior Accountant',
        location: 'Berlin, Germany',
        created_at: daysAgo(0.3),
      }),
      job({
        feed: 'JB',
        title: 'Senior Accountant',
        company: 'Stripe Inc',
        created_at: daysAgo(0.3),
      }),
      // Not a followed company.
      job({ feed: 'ATS', company: 'Clinic', created_at: daysAgo(0.1) }),
      // Older than the scan looks back.
      job({ feed: 'ATS', created_at: daysAgo(5) }),
    ];
    // Most jobs in the index never had expired_at written: they still count.
    delete (jobs[3] as { expired_at?: unknown }).expired_at;
    const { db, matches } = fakeDb({ jobs, alerts: [field()] });
    const svc = new TestMatcher(db as never);
    await svc.scan(NOW);
    expect(matches.map((m) => [m.job_id, m.fit_score])).toEqual(
      expect.arrayContaining([
        [jobs[0].id, 82],
        [jobs[3].id, 64],
      ]),
    );
    expect(matches).toHaveLength(2);
    expect(matches[0]).toMatchObject({ sent_at: null, dropped: null });
    await svc.scan(NOW);
    expect(matches).toHaveLength(2);
  });

  it('a job whose occupation was linked after it arrived is taken on the next scan', async () => {
    const late = job({
      feed: 'ATS',
      occupation: null,
      created_at: daysAgo(0.1),
    });
    const { db, matches } = fakeDb({ jobs: [late], alerts: [field()] });
    const svc = new TestMatcher(db as never);
    await svc.scan(NOW);
    expect(matches).toHaveLength(0);
    late.occupation = '2411.1';
    await svc.scan(NOW);
    expect(matches.map((m) => m.job_id)).toEqual([late.id]);
  });

  it('a title read only as its general group: a job of that group whose title holds its words (the search rule)', async () => {
    // "English Teacher" read as school teachers (2330): a maths teacher is that group, not this work.
    const t = (title: string, occupation: string) =>
      job({ feed: 'ATS', title, occupation, created_at: daysAgo(0.1) });
    const jobs = [
      t('English Language Teacher', '2330.1'),
      t('Teacher of English (IGCSE)', '2330'),
      t('Maths Teacher', '2330.1'),
      t('English Teacher', '2353.1'),
    ];
    const { db, matches } = fakeDb({ jobs, alerts: [field()] });
    const svc = new TestMatcher(db as never);
    svc.work = {
      ...svc.work!,
      codes: ['2330'],
      names: ['مدرس انجليزي', 'english teacher'],
      place: null,
    };
    await svc.scan(NOW);
    expect(matches.map((m) => m.job_id).sort()).toEqual(
      [jobs[0].id, jobs[1].id].sort(),
    );
  });

  it("inside a wished general group, the occupations of the seeker's own CV jobs count too", async () => {
    // "Software Engineer" read as the group 2512; the CV's Full Stack Developer is 2512.4.
    const t = (title: string, occupation: string) =>
      job({ feed: 'ATS', title, occupation, created_at: daysAgo(0.1) });
    const jobs = [
      t('Full Stack Developer', '2512.4'),
      t('Senior Software Engineer', '2512.1'),
      t('Game Designer', '2512.7'),
      t('IT Support', '2512'),
    ];
    const { db, matches } = fakeDb({ jobs, alerts: [field()] });
    const svc = new TestMatcher(db as never);
    svc.work = {
      ...svc.work!,
      codes: ['2512'],
      names: ['Software Engineer', 'software engineer'],
      past: ['2512.4'],
      place: null,
    };
    await svc.scan(NOW);
    expect(matches.map((m) => m.job_id).sort()).toEqual(
      [jobs[0].id, jobs[1].id].sort(),
    );
  });

  it('no title to go on, or a followed job title: nothing is held', async () => {
    const jobs = [job({ feed: 'ATS', created_at: daysAgo(0.1) })];
    const none = fakeDb({ jobs, alerts: [field()] });
    const svc = new TestMatcher(none.db as never);
    svc.work = null;
    await svc.scan(NOW);
    expect(none.matches).toHaveLength(0);
    const titled = fakeDb({
      jobs,
      alerts: [
        field({
          kind: 'FIELD',
          title: 'Accountant',
          company: null,
          company_key: null,
        }),
      ],
    });
    await new TestMatcher(titled.db as never).scan(NOW);
    expect(titled.matches).toHaveLength(0);
  });

  it('never sends a link one seeker pasted to anyone else', async () => {
    // stripe.attacker.tld -> company "stripe", title chosen by that page.
    const pasted = job({
      source: JobSource.MANUAL,
      title: 'Accountant',
      company: 'stripe',
      created_at: daysAgo(0.01),
    });
    const alerts = [field()];
    const { db, matches } = fakeDb({ jobs: [pasted], alerts });
    const svc = new TestMatcher(db as never);
    await svc.scan(NOW);
    await svc.seed(alerts[0], NOW);
    expect(matches).toHaveLength(0);
    expect(matchesAlert(alerts[0], pasted)).toBe(false);
  });
});

describe('DigestService', () => {
  const mail = (enabled: boolean) => ({
    enabled,
    send: jest.fn(async () => true),
  });
  const bus = () => ({ publish: jest.fn() });
  const settingsRow = (over = {}) => ({
    job_seeker_id: 's1',
    cadence: 'EVERY_3_DAYS',
    email: true,
    in_app: true,
    unsubscribe_token: 'tok',
    last_digest_at: null,
    ...over,
  });

  beforeEach(() => probe.mockReset());
  // These cases use jobs from outside sites (no feed), which alerts send only with outside sources on.
  beforeEach(() => (process.env.SEARCH_OUTSIDE_SOURCES = 'on'));
  afterEach(() => delete process.env.SEARCH_OUTSIDE_SOURCES);

  it('outside sources off: only job-index rows are held, and they are sent without a live look', async () => {
    delete process.env.SEARCH_OUTSIDE_SOURCES;
    const jobs = [
      job({
        feed: 'ATS',
        source: JobSource.FANTASTIC_JOBS,
        title: 'Frontend Engineer',
        created_at: daysAgo(0.5),
      }),
      job({
        title: 'Frontend Engineer II',
        created_at: daysAgo(0.4),
        source: JobSource.GREENHOUSE,
      }),
    ];
    const { svc, matches, digests } = await setup(jobs);
    expect(matches.map((x) => x.job_id)).toEqual([jobs[0].id]);
    await svc.sendDue(NOW);
    expect(probe).not.toHaveBeenCalled();
    expect(digests[0].job_ids).toEqual([jobs[0].id]);
  });

  async function setup(
    jobs: ReturnType<typeof job>[],
    settings = settingsRow(),
  ) {
    const alerts = [field({ id: 'a1' })];
    const f = fakeDb({ jobs, alerts, settings: [settings] });
    await new TestMatcher(f.db as never).scan(NOW);
    const m = mail(true);
    const b = bus();
    const svc = new DigestService(f.db as never, m as never, b as never);
    return { ...f, m, b, svc };
  }

  it('sends one digest for many jobs, drops closed and stale ones, and checks live boards first', async () => {
    const jobs = [
      job({ title: 'Frontend Engineer', created_at: daysAgo(0.5) }),
      job({
        title: 'Frontend Developer',
        created_at: daysAgo(0.4),
        expired_at: daysAgo(0.1),
      }),
      job({
        title: 'Lead Frontend Engineer',
        created_at: daysAgo(0.3),
        posted_at: daysAgo(10),
      }),
      job({
        title: 'Frontend Engineer III',
        created_at: daysAgo(0.2),
        source: JobSource.GREENHOUSE,
      }),
      job({
        title: 'Frontend Engineer II',
        created_at: daysAgo(0.1),
        source: JobSource.LEVER,
      }),
    ];
    // Live look: the Greenhouse job is open, the Lever one has closed.
    probe.mockImplementation(async (url) =>
      url.includes('lever') ? true : false,
    );
    jobs[4].url = 'https://jobs.lever.co/x/1';
    const { svc, matches, digests, m, b } = await setup(jobs);
    // The matcher only walks open jobs, so the closed one was never held.
    expect(matches).toHaveLength(4);

    await svc.sendDue(NOW);

    expect(digests).toHaveLength(1);
    expect(digests[0].job_ids).toEqual(
      expect.arrayContaining([jobs[0].id, jobs[3].id]),
    );
    expect(digests[0].job_ids).toHaveLength(2);
    expect(matches.find((x) => x.job_id === jobs[2].id)?.dropped).toBe(
      'unverified',
    );
    expect(matches.find((x) => x.job_id === jobs[4].id)?.dropped).toBe(
      'closed',
    );
    expect(jobs[4].expired_at).toEqual(NOW);
    expect(b.publish).toHaveBeenCalledTimes(1);
    expect(b.publish.mock.calls[0][1]).toMatchObject({
      kind: 'alert',
      title: '2 new jobs for you',
    });
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(digests[0].emailed).toBe(true);
  });

  it('never sends the same job twice, and sends nothing when nothing is new', async () => {
    const jobs = [job({ created_at: daysAgo(0.5) })];
    const { svc, digests, settings } = await setup(jobs);
    await svc.sendDue(NOW);
    expect(digests).toHaveLength(1);
    settings[0].last_digest_at = daysAgo(4);
    await svc.sendDue(NOW);
    expect(digests).toHaveLength(1);
  });

  it('waits for the cadence', async () => {
    const jobs = [job({ created_at: daysAgo(0.5) })];
    const { svc, digests } = await setup(
      jobs,
      settingsRow({ last_digest_at: daysAgo(1) }),
    );
    await svc.sendDue(NOW);
    expect(digests).toHaveLength(0);
  });

  it('no email to an address its owner never confirmed', async () => {
    const jobs = [job({ created_at: daysAgo(0.5) })];
    const { svc, m, b, db } = await setup(jobs);
    db.jobSeeker.findUnique = async () => ({
      user: {
        email: 'mona@example.com',
        full_name: 'Mona Ali',
        email_verified_at: null as unknown as Date,
      },
    });
    await svc.sendDue(NOW);
    expect(m.send).not.toHaveBeenCalled();
    expect(b.publish).toHaveBeenCalledTimes(1);
  });

  it('lists the best match first with its %, and a followed title held before is set aside, not sent', async () => {
    const jobs = [
      job({ title: 'Senior Accountant', created_at: daysAgo(0.5) }),
      job({ title: 'Accountant', created_at: daysAgo(0.4) }),
    ];
    const { svc, matches, digests, m } = await setup(jobs);
    // An older title alert's match, waiting from before.
    matches.push({
      job_seeker_id: 's1',
      alert_id: 'old-title',
      job_id: 'j-old',
      digest_id: null,
      sent_at: null,
      dropped: null,
    });
    await svc.sendDue(NOW);
    expect(digests[0].job_ids).toEqual([jobs[1].id, jobs[0].id]);
    expect(matches.find((x) => x.job_id === 'j-old')?.dropped).toBe(
      'title_alert',
    );
    const mail = (
      m.send.mock.calls[0] as unknown as [{ html: string; text: string }]
    )[0];
    expect(mail.text).toContain('82% match');
    expect(mail.html.indexOf('82% match')).toBeLessThan(
      mail.html.indexOf('64% match'),
    );
  });

  it('email off, or in-app off, is respected', async () => {
    const jobs = [job({ created_at: daysAgo(0.5) })];
    const { svc, m, b } = await setup(
      jobs,
      settingsRow({ email: false, in_app: false }),
    );
    await svc.sendDue(NOW);
    expect(m.send).not.toHaveBeenCalled();
    expect(b.publish).not.toHaveBeenCalled();
  });
});

// An accountant (ESCO 2411.1): what the service reads for the seeker's own work.
const accountant = {
  snapshotFor: ok({ roles: ['Accountant'], experiences: [] }),
} as never;
const occupations = {
  knownCodes: ok([]),
  of: async (titles: string[]) =>
    new Map(titles.map((t) => [t, { plain: 'accountant', code: '2411.1' }])),
} as never;

describe('InsightsService.create', () => {
  const make = (used: number, plan = 'free') => {
    const create = jest.fn(async ({ data }: { data: object }) => ({
      id: 'new',
      ...data,
    }));
    const db = {
      jobAlert: {
        count: async () => used,
        findFirst: async () => null,
        create,
      },
      alertSettings: {
        upsert: ok({ cadence: 'EVERY_3_DAYS', last_digest_at: null }),
      },
      // The new card comes back with its jobs counted.
      job: { count: ok(0), findMany: ok([]) },
    };
    const svc = new InsightsService(
      db as never,
      { getByUserId: async () => ({ id: 's1' }) } as never,
      { account: async () => ({ plan }) } as never,
      { seed: jest.fn() } as never,
      { enabled: false } as never,
    );
    return { svc, create };
  };

  it('follows are free but capped by plan; a job title is not followed', async () => {
    await expect(
      make(5).svc.create('u1', { kind: 'COMPANY', company: 'Vodafone' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const { svc, create } = make(5, 'pro');
    await svc.create('u1', { kind: 'COMPANY', company: 'Vodafone' });
    expect(create).toHaveBeenCalledTimes(1);
    await expect(
      svc.create('u1', { kind: 'FIELD', title: 'Designer' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the placeholder "Company" (an unnamed employer in the index) cannot be followed', async () => {
    const { svc, create } = make(0);
    await expect(
      svc.create('u1', { kind: 'COMPANY', company: 'Company' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.create('u1', { kind: 'COMPANY', company: ' company ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('a followed company is stored under its one spelling', async () => {
    const { svc, create } = make(0);
    await svc.create('u1', { kind: 'COMPANY', company: 'STRIPE, INC.' });
    expect(create.mock.calls[0][0].data).toMatchObject({
      company: 'Stripe',
      company_key: 'stripe',
    });
  });
});

describe('InsightsService.overview and alerts', () => {
  const build = (db: object) =>
    new InsightsService(
      db as never,
      { getByUserId: ok({ id: 's1' }) } as never,
      { account: ok({ plan: 'free' }) } as never,
      { seed: jest.fn() } as never,
      { enabled: false } as never,
      undefined,
      undefined,
      accountant,
      occupations,
    );
  const settings = {
    upsert: ok({ cadence: 'EVERY_3_DAYS', last_digest_at: null }),
  };

  it('the header counts follows in the database and lists none of them', async () => {
    const count = jest.fn(({ where }: { where: { kind: string } }) =>
      Promise.resolve(where.kind === 'COMPANY' ? 3 : 1),
    );
    const o = await build({
      jobAlert: { count },
      alertSettings: settings,
    }).overview('u1');
    expect(o).toMatchObject({
      plan: 'free',
      limits: { company: 5, field: 5 },
      used: { company: 3, field: 1 },
    });
    expect(o).not.toHaveProperty('alerts');
  });

  it('one page of followed companies, newest first, each counted with the Following tab rule', async () => {
    const findMany = jest.fn(
      ok([{ id: 'a1', kind: 'COMPANY', company: 'PwC', paused: false }]),
    );
    const jobCount = jest.fn((args: { where: { created_at?: unknown } }) =>
      Promise.resolve(args.where.created_at ? 3 : 212),
    );
    const r = await build({
      jobAlert: { findMany, count: ok(9) },
      alertSettings: settings,
      job: {
        count: jobCount,
        // The index spells it three ways; one is another employer.
        findMany: ok([
          { company: 'PwC' },
          { company: 'PWC Ltd' },
          { company: 'PwC Middle East' },
        ]),
      },
    }).alerts('u1', 'COMPANY', 'pw', 8, 1);
    // The database pages and filters: skip, take, newest first, the typed name.
    expect(findMany.mock.calls[0]).toMatchObject([
      {
        where: {
          job_seeker_id: 's1',
          kind: 'COMPANY',
          company: { contains: 'pw', mode: 'insensitive' },
        },
        skip: 8,
        take: 1,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      },
    ]);
    expect(r).toMatchObject({ total: 9, hasMore: false });
    expect(r.items[0]).toMatchObject({ open: 212, new_count: 3 });
    expect(r.items[0]).toHaveProperty('new_since');
    expect(r.items[0]).not.toHaveProperty('for_you');
    // Every spelling of the followed company counts, only open job-index rows of the seeker's own work (as the
    // Following tab lists and the alerts send).
    expect(jobCount.mock.calls[0]).toMatchObject([
      {
        where: {
          company: { in: ['PwC', 'PWC Ltd'] },
          feed: { in: expect.any(Array) as unknown },
        },
      },
    ]);
    expect(JSON.stringify(jobCount.mock.calls[0])).toContain(
      '{"occupation":"2411.1"}',
    );
  });
});

describe('InsightsService.suggested', () => {
  it('companies behind most of your matches, not followed yet, with a matching role as the reason', async () => {
    const m = (company: string, title: string) => ({ job: { company, title } });
    const db = {
      jobSeekerJobMatch: {
        findMany: async () => [
          m('Deloitte', 'SAP Consultant'),
          m('Deloitte', 'SAP Consultant'),
          m('Deloitte', 'ERP Lead'),
          m('PwC', 'SAP Supply Chain Consultant'),
          m('KPMG', 'Supply Chain Advisor'),
        ],
      },
      jobAlert: {
        findMany: async () => [{ company_key: normalizeCompany('PwC').key }],
      },
    };
    const svc = new InsightsService(
      db as never,
      { getByUserId: async () => ({ id: 's1' }) } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const { items: s, hasMore } = await svc.suggested('u1');
    expect(s.map((c) => c.name)).toEqual(['Deloitte', 'KPMG']);
    expect(hasMore).toBe(false);
    expect(s[0]).toMatchObject({ jobs: 3, example: 'SAP Consultant' });
  });

  it('a new seeker with no matches gets the companies hiring most, minus the ones followed', async () => {
    const db = {
      jobSeekerJobMatch: { findMany: async () => [] },
      jobAlert: {
        findMany: async () => [{ company_key: normalizeCompany('PwC').key }],
      },
      // Counted over the whole index in one aggregation; the unnamed "Company" rows never show.
      job: {
        aggregateRaw: async () => [
          { _id: 'Amazon', n: 2, logo: null, domain: 'amazon.com' },
          { _id: 'Company', n: 9 },
          { _id: 'PwC', n: 1 },
          { _id: 'Careem', n: 1 },
        ],
      },
    };
    const svc = new InsightsService(
      db as never,
      { getByUserId: async () => ({ id: 's1' }) } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const { items: s } = await svc.suggested('u1');
    expect(s.map((c) => c.name)).toEqual(['Amazon', 'Careem']);
    expect(s[0]).toMatchObject({
      jobs: 2,
      example: null,
      basis: 'hiring',
      domain: 'amazon.com',
    });
  });

  it("onboarding titles first: the companies with the most open roles of the seeker's occupation in their places", async () => {
    const pipelines: unknown[] = [];
    const db = {
      jobSeekerPreference: {
        findUnique: ok({
          roles: ['Product Designer'],
          preferred_locations: ['Cairo'],
          work_setup: [],
          seniority_levels: [],
        }),
      },
      discoveryRun: { findMany: ok([]) },
      jobSeeker: { findUnique: ok(null) },
      jobAlert: {
        findMany: ok([{ company_key: normalizeCompany('Nawy').key }]),
      },
      job: {
        aggregateRaw: ({ pipeline }: { pipeline: unknown[] }) => {
          pipelines.push(pipeline);
          return Promise.resolve([
            { _id: 'Nawy', n: 9 },
            { _id: 'Paymob', n: 4 },
            { _id: 'Paymob Inc.', n: 1 },
            { _id: 'Swvl', n: 2 },
          ]);
        },
      },
    };
    const svc = new InsightsService(
      db as never,
      { getByUserId: ok({ id: 's1' }) } as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      accountant,
      occupations,
    );
    const { items: s } = await svc.suggested('u1', 0, 12);
    // Followed Nawy is left out; Paymob's two spellings count as one employer.
    expect(s.map((c) => [c.name, c.jobs, c.basis])).toEqual([
      ['Paymob', 5, 'fit'],
      ['Swvl', 2, 'fit'],
    ]);
    // The search's own index filter (open index rows, the place) and the occupation, never the title's words.
    expect(JSON.stringify(pipelines[0])).toContain(
      '"feed":{"$in":["ATS","JB"]}',
    );
    expect(JSON.stringify(pipelines[0])).toContain('{"occupation":"2411.1"}');
    expect(JSON.stringify(pipelines[0])).not.toContain('Product');
    // Pages come from the server: page 2 of 1 is Swvl, and nothing after it.
    expect(await svc.suggested('u1', 1, 1)).toMatchObject({
      items: [{ name: 'Swvl' }],
      hasMore: false,
    });
    expect(await svc.suggested('u1', 0, 1)).toMatchObject({
      items: [{ name: 'Paymob' }],
      hasMore: true,
    });
  });
});

describe('Following: company search and companies hiring a work', () => {
  it('searches every company in the index by name, the typed text escaped, minus the ones followed, a page at a time', async () => {
    const aggregateRaw = jest.fn(
      ok([
        { _id: 'Vodafone', n: 52 },
        { _id: 'VodafoneThree', n: 3 },
        { _id: 'Vodacom', n: 2 },
      ]),
    );
    const svc = new InsightsService(
      {
        job: { aggregateRaw },
        jobAlert: {
          findMany: ok([{ company_key: normalizeCompany('Vodacom').key }]),
        },
      } as never,
      { getByUserId: ok({ id: 's1' }) } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const r = await svc.companies('u1', 'voda(', 0, 1);
    expect(r).toEqual({
      items: [expect.objectContaining({ name: 'Vodafone', jobs: 52 })],
      hasMore: true,
    });
    expect(await svc.companies('u1', 'voda(', 1, 1)).toEqual({
      items: [expect.objectContaining({ name: 'VodafoneThree' })],
      hasMore: false,
    });
    expect(JSON.stringify(aggregateRaw.mock.calls[0])).toContain('voda\\\\(');
  });

  it('a search with few results: employers hiring that work (its occupation), minus the ones followed', async () => {
    const pipelines: unknown[] = [];
    const svc = new InsightsService(
      {
        job: {
          aggregateRaw: ({ pipeline }: { pipeline: unknown[] }) => {
            pipelines.push(pipeline);
            return Promise.resolve([
              { _id: 'PwC', n: 7 },
              { _id: 'EY', n: 3 },
            ]);
          },
        },
        jobAlert: {
          findMany: ok([{ company_key: normalizeCompany('EY').key }]),
        },
      } as never,
      { getByUserId: ok({ id: 's1' }) } as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      accountant,
      occupations,
    );
    const r = await svc.hiring('u1', 'محاسب', ['Cairo']);
    expect(r).toEqual({
      items: [
        expect.objectContaining({ name: 'PwC', jobs: 7, basis: 'hiring' }),
      ],
      hasMore: false,
    });
    expect(JSON.stringify(pipelines[0])).toContain('{"occupation":"2411.1"}');
    expect(JSON.stringify(pipelines[0])).not.toContain('محاسب');
  });
});
