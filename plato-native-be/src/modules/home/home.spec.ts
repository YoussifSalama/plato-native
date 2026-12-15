/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/require-await -- mocked Prisma */
import { NotFoundException } from '@nestjs/common';
import {
  applicationStats,
  firstName,
  needsYou,
  recentActivity,
  recentEvents,
  waitingItems,
  weeklyGoal,
  type AppRow,
} from './home.rules';
import { HomeService } from './home.service';

const NOW = new Date('2026-12-15T18:00:00Z').getTime();
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000);
let n = 0;
const app = (over: Partial<AppRow> = {}): AppRow => ({
  id: `a${++n}`,
  job_id: `j${n}`,
  status: 'SUBMITTED',
  outcome: null,
  outcome_at: null,
  submitted_at: daysAgo(1),
  created_at: daysAgo(2),
  updated_at: daysAgo(1),
  needs_input: null,
  ...over,
});

describe('home rules', () => {
  it('names its periods: sent this week = 7 days, funnel = 30 days', () => {
    const apps = [
      app({ submitted_at: daysAgo(1) }),
      app({ submitted_at: daysAgo(6.9) }),
      app({ submitted_at: daysAgo(8), outcome: 'VIEWED' }),
      app({ submitted_at: daysAgo(29), outcome: 'INTERVIEW' }),
      app({ submitted_at: daysAgo(31), outcome: 'OFFER' }), // too old for the funnel
      // Older rows without submitted_at fall back to their last change.
      app({ submitted_at: null, updated_at: daysAgo(2) }),
      app({ status: 'QUEUED', submitted_at: null }), // not sent
    ];
    const s = applicationStats(apps, NOW);
    expect(s.sentThisWeek).toBe(3);
    expect(s.funnel).toEqual({ days: 30, sent: 5, viewed: 2, interview: 1 });
    expect(s.total).toBe(7);
  });

  it('funnel stages nest: an interview is also viewed, and only sent applications count', () => {
    const s = applicationStats(
      [
        app({ outcome: 'OFFER' }),
        app({ outcome: 'REJECTED' }),
        app({ status: 'FAILED', outcome: 'INTERVIEW' }),
      ],
      NOW,
    );
    expect(s.funnel).toMatchObject({ sent: 2, viewed: 1, interview: 1 });
  });

  it('"needs you" is the sidebar badge rule, including an extension send Plato cannot confirm', () => {
    expect(needsYou(app({ status: 'NEEDS_INPUT' }))).toBe(true);
    expect(needsYou(app({ status: 'NEEDS_USER_VERIFICATION' }))).toBe(true);
    expect(
      needsYou(
        app({
          status: 'EXTENSION_ACTIVE',
          needs_input: { reason: 'verify_submission' },
        }),
      ),
    ).toBe(true);
    expect(needsYou(app({ status: 'EXTENSION_ACTIVE' }))).toBe(false);
    expect(needsYou(app({ status: 'SUBMITTED' }))).toBe(false);
  });

  it('waiting items list the questions, newest first', () => {
    const w = waitingItems([
      app({
        status: 'NEEDS_INPUT',
        updated_at: daysAgo(3),
        needs_input: { reason: 'questions', questions: [{ label: 'Salary' }] },
      }),
      app({
        status: 'NEEDS_INPUT',
        updated_at: daysAgo(1),
        needs_input: {
          reason: 'questions',
          message: 'Needs 2 answers',
          questions: [{ label: ' Notice period ' }, { label: 'Visa' }, {}],
        },
      }),
      app({ status: 'NEEDS_USER_VERIFICATION', updated_at: daysAgo(2) }),
      app(),
    ]);
    expect(w.map((x) => x.reason)).toEqual([
      'questions',
      'human_check',
      'questions',
    ]);
    expect(w[0]).toMatchObject({
      message: 'Needs 2 answers',
      questions: ['Notice period', 'Visa'],
    });
  });

  it('each event carries its own time, newest first', () => {
    const interview = app({
      submitted_at: daysAgo(10),
      outcome: 'INTERVIEW',
      outcome_at: daysAgo(0.1),
    });
    const sent = app({ submitted_at: daysAgo(1) });
    const queued = app({ status: 'QUEUED', updated_at: daysAgo(0.5) });
    const failed = app({ status: 'FAILED', updated_at: daysAgo(5) });
    const ev = recentEvents([failed, sent, queued, interview], 3);
    expect(ev.map((e) => [e.app.id, e.kind])).toEqual([
      [interview.id, 'interview'],
      [queued.id, 'queued'],
      [sent.id, 'sent'],
    ]);
    expect(ev[0].at).toEqual(daysAgo(0.1));
  });

  it('summary counts what was sent in the last 24 hours', () => {
    expect(
      recentActivity(
        [
          app({ submitted_at: daysAgo(0.5) }),
          app({ submitted_at: daysAgo(1.5) }),
        ],
        NOW,
      ).sent,
    ).toBe(1);
  });

  it('weekly goal defaults to 10 and stays within 1..100', () => {
    expect(weeklyGoal(null)).toBe(10);
    expect(weeklyGoal(0)).toBe(10);
    expect(weeklyGoal(20)).toBe(20);
    expect(weeklyGoal(500)).toBe(100);
  });

  it('greets by first name', () => {
    expect(firstName('YOUSSIF SALAMA')).toBe('Youssif');
    expect(firstName('  ')).toBe('');
    expect(firstName(undefined)).toBe('');
  });
});

describe('HomeService', () => {
  const SEEKER = 'seeker-1';
  const setup = (
    opts: { seeker?: boolean; weekly_goal?: number | null } = {},
  ) => {
    const calls: Record<string, unknown[]> = {};
    const log = (k: string, a: unknown) => (calls[k] ??= []).push(a);
    const prisma: any = {
      jobSeeker: {
        findUnique: jest.fn(async (a: unknown) => {
          log('jobSeeker.findUnique', a);
          return opts.seeker === false
            ? null
            : {
                id: SEEKER,
                location: { city: 'Cairo', country: 'Egypt' },
                weekly_goal: opts.weekly_goal ?? null,
                user: { full_name: 'raef ahmed' },
              };
        }),
        update: jest.fn(async (a: { data: { weekly_goal: number } }) => {
          log('jobSeeker.update', a);
          return { weekly_goal: a.data.weekly_goal };
        }),
      },
      jobApplication: {
        findMany: jest.fn(async (a: unknown) => {
          log('jobApplication.findMany', a);
          return [
            app({
              submitted_at: new Date(Date.now() - 3600_000),
              job_id: 'jA',
            }),
            app({
              status: 'NEEDS_INPUT',
              job_id: 'jB',
              updated_at: new Date(),
              needs_input: {
                reason: 'questions',
                questions: [{ label: 'Salary' }],
              },
            }),
          ];
        }),
      },
      jobSeekerJobMatch: {
        count: jest.fn(async (a: unknown) => {
          log('jobSeekerJobMatch.count', a);
          return 18;
        }),
      },
      job: {
        findMany: jest.fn(async (a: unknown) => {
          log('job.findMany', a);
          return [
            {
              id: 'jA',
              title: 'ERP Consultant',
              company: 'Mozn',
              company_url: null,
              org_logo: null,
              org_domain: 'mozn.sa',
              raw: null,
            },
            {
              id: 'jB',
              title: 'Analyst',
              company: 'Odion',
              company_url: null,
              org_logo: null,
              org_domain: null,
              raw: null,
            },
          ];
        }),
      },
      // extensionProgress reads these.
      applyBatchItem: {
        findMany: jest.fn(
          async (a: unknown) => (log('applyBatchItem.findMany', a), []),
        ),
      },
      extensionDevice: {
        findMany: jest.fn(
          async (a: unknown) => (log('extensionDevice.findMany', a), []),
        ),
      },
    };
    const discovery: any = {
      newMatchCount: jest.fn(async () => 18),
      getMatches: jest.fn(async () => ({
        total: 122,
        items: [
          {
            id: 'm1',
            job_id: 'j9',
            match_percent: 94,
            match_label: 'Excellent match',
            match_score: 9,
            ai_reason: null,
            reasons: ['SAP'],
            saved: false,
            job: {
              id: 'j9',
              title: 'Presales',
              company: 'Mozn',
              company_logo: null,
              company_domain: 'mozn.sa',
              location: 'Riyadh',
              remote_type: 'HYBRID',
              work_arrangement: null,
              posted_at: null,
              eligibility: { status: 'open', note: '' },
              description: 'long text that Home never sends',
            },
          },
        ],
      })),
    };
    const jobList: any = {
      followedCompanyJobs: jest.fn(async () => ({
        companies: 2,
        total: 1,
        items: [
          {
            job_id: 'jF',
            match_score: null,
            match_percent: 0,
            discovered_at: new Date(),
            job: {
              title: 'SAP Lead',
              company: 'PwC',
              company_logo: null,
              company_domain: 'pwc.com',
              location: 'Cairo',
              remote_type: 'ONSITE',
              posted_at: null,
            },
          },
        ],
      })),
    };
    return {
      svc: new HomeService(prisma, discovery, jobList),
      prisma,
      discovery,
      jobList,
      calls,
    };
  };

  it("reads only the caller's seeker, and scopes every query to it", async () => {
    const { svc, discovery, jobList, calls } = setup();
    const home = await svc.overview('user-1');
    expect(calls['jobSeeker.findUnique'][0]).toMatchObject({
      where: { user_id: 'user-1' },
    });
    expect(calls['jobApplication.findMany'][0]).toMatchObject({
      where: { job_seeker_id: SEEKER },
    });
    // "New matches" is the list's own count (DiscoveryService.newMatchCount), for this seeker.
    expect(discovery.newMatchCount).toHaveBeenCalledWith(
      SEEKER,
      expect.any(Number),
    );
    expect(calls['applyBatchItem.findMany'][0]).toMatchObject({
      where: { job_seeker_id: SEEKER },
    });
    expect(discovery.getMatches).toHaveBeenCalledWith(
      SEEKER,
      expect.objectContaining({
        take: 3,
        filters: expect.objectContaining({
          tab: 'discover',
          sort: 'best',
          acceptsCountry: 'Egypt',
        }),
      }),
    );
    expect(jobList.followedCompanyJobs).toHaveBeenCalledWith(SEEKER, 3);
    // Only the jobs shown in rows are read.
    expect((calls['job.findMany'][0] as any).where.id.in.sort()).toEqual([
      'jA',
      'jB',
    ]);
    expect(home.first_name).toBe('Raef');
  });

  it('returns named periods, the goal, waiting items and sidebar counts', async () => {
    const { svc } = setup({ weekly_goal: 20 });
    const home = await svc.overview('user-1');
    expect(home.stats).toEqual({
      new_matches: { value: 18, days: 7 },
      sent: { value: 1, days: 7 },
      interviews: { value: 0, days: 30 },
    });
    expect(home.goal).toEqual({ target: 20, done: 1, days: 7 });
    expect(home.activity).toMatchObject({ sent: 1, applying_now: null });
    expect(home.waiting.total).toBe(1);
    expect(home.waiting.items[0]).toMatchObject({
      reason: 'questions',
      questions: ['Salary'],
      job: { company: 'Odion' },
    });
    expect(home.applications.recent.map((r) => r.kind)).toEqual([
      'needs_you',
      'sent',
    ]);
    expect(home.badges).toEqual({ new_matches: 18, needs_you: 1 });
    // A followed company's job no search ranked shows no %.
    expect(home.following).toMatchObject({
      companies: 2,
      items: [{ company: 'PwC', match_percent: null }],
    });
    // Top matches are trimmed: no description on the wire.
    expect(home.matches.total).toBe(122);
    expect(home.matches.items[0].job).not.toHaveProperty('description');
  });

  it('404 when the session has no job seeker', async () => {
    const { svc } = setup({ seeker: false });
    await expect(svc.overview('user-x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("saves the weekly goal on the caller's own seeker", async () => {
    const { svc, calls } = setup();
    expect(await svc.setGoal('user-1', 15)).toEqual({ target: 15 });
    expect(calls['jobSeeker.update'][0]).toMatchObject({
      where: { id: SEEKER },
      data: { weekly_goal: 15 },
    });
  });
});
