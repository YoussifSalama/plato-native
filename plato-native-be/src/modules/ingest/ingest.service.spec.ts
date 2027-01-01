import { ConflictException } from '@nestjs/common';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { gunzipSync } from 'zlib';
import * as mapper from './fantastic.mapper';
import * as client from './fantastic.client';
import { apiDate, windowEnd } from './ingest-budget';
import { IngestAdminController } from './ingest-admin.controller';
import { PULLS, type Pull } from './ingest-scope';
import { IngestService } from './ingest.service';
import { recordUsage } from '../usage/usage';

// No test here reaches Fantastic or a database: the client is mocked and prisma is the fake below.
jest.mock('@nestjs/config', () => ({ ConfigService: class {} })); // ESM-only
jest.mock('./fantastic.client', () => ({
  ...jest.createMockFromModule<object>('./fantastic.client'),
  FantasticError:
    jest.requireActual<typeof import('./fantastic.client')>(
      './fantastic.client',
    ).FantasticError,
}));
jest.mock('../usage/usage', () => ({ recordUsage: jest.fn() }));
jest.mock('./ingest-scope', () => ({
  ...jest.requireActual<object>('./ingest-scope'),
  PULLS: [],
}));

// The fake prisma below scans arrays, so the tests with thousands of rows take a few seconds.
jest.setTimeout(30_000);

const api = jest.mocked(client);
type Row = Record<string, any>;
type Where = Record<string, any>;

// ---- a small in-memory prisma: just the calls the service makes ----
function test(v: unknown, cond: unknown): boolean {
  if (cond === null) return v == null;
  if (cond instanceof Date) return v instanceof Date && +v === +cond;
  if (typeof cond !== 'object') return v === cond;
  const c = cond as Where;
  if ('in' in c && !(c.in as unknown[]).includes(v)) return false;
  if ('gte' in c && !(v != null && v >= c.gte)) return false;
  if ('lt' in c && !(v != null && v < c.lt)) return false;
  if ('not' in c && test(v, c.not)) return false;
  if ('isSet' in c && (v !== undefined) !== c.isSet) return false;
  return true;
}
const matches = (row: Row, where: Where = {}): boolean =>
  Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Where[]).some((w) => matches(row, w));
    if (k === 'NOT') return !matches(row, cond as Where);
    return test(row[k], cond);
  });

function fakePrisma() {
  const db = {
    runs: [] as Row[],
    states: [] as Row[],
    locks: [] as Row[],
    jobs: [] as Row[],
  };
  let seq = 0;
  const table = (rows: Row[], unique: (w: Where) => Where = (w) => w) => ({
    create: jest.fn(({ data }: { data: Row }) => {
      const row = { id: `id${++seq}`, seq, ...data };
      rows.push(row);
      return Promise.resolve(row);
    }),
    update: jest.fn(({ where, data }: { where: Where; data: Row }) => {
      const row = rows.find((r) => matches(r, unique(where)));
      if (!row) return Promise.reject(new Error('not found'));
      return Promise.resolve(Object.assign(row, data));
    }),
    updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return Promise.resolve({ count: hit.length });
    }),
    deleteMany: jest.fn(({ where }: { where: Where }) => {
      const keep = rows.filter((r) => !matches(r, where));
      rows.splice(0, rows.length, ...keep);
      return Promise.resolve({ count: 0 });
    }),
    findUnique: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(rows.find((r) => matches(r, unique(where))) ?? null),
    ),
    // newest first, as every caller asks
    findFirst: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(
        [...rows].reverse().find((r) => matches(r, where)) ?? null,
      ),
    ),
    findMany: jest.fn(({ where }: { where?: Where } = {}) =>
      Promise.resolve(rows.filter((r) => matches(r, where))),
    ),
    count: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(rows.filter((r) => matches(r, where)).length),
    ),
    upsert: jest.fn(
      ({
        where,
        create,
        update,
      }: {
        where: Where;
        create: Row;
        update: Row;
      }) => {
        const row = rows.find((r) => matches(r, unique(where)));
        if (row) return Promise.resolve(Object.assign(row, update));
        const made = { id: `id${++seq}`, ...create };
        rows.push(made);
        return Promise.resolve(made);
      },
    ),
  });
  const ingestRun = {
    ...table(db.runs),
    create: jest.fn(({ data }: { data: Row }) => {
      const row = {
        id: `id${++seq}`,
        status: 'RUNNING',
        fetched: 0,
        started_at: new Date(),
        ...data,
      };
      db.runs.push(row);
      return Promise.resolve(row);
    }),
    aggregate: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve({
        _sum: {
          fetched: db.runs
            .filter((r) => matches(r, where))
            .reduce((s, r) => s + (r.fetched as number), 0),
        },
      }),
    ),
  };
  const ingestLock = {
    ...table(db.locks),
    create: jest.fn(({ data }: { data: Row }) => {
      if (db.locks.some((l) => l.key === data.key))
        return Promise.reject(new Error('unique'));
      db.locks.push({ ...data });
      return Promise.resolve(data);
    }),
  };
  return {
    db,
    ingestRun,
    ingestLock,
    ingestState: table(db.states),
    job: table(db.jobs, (w) => w.source_external_id as Where),
  };
}

// ---- a fake Fantastic feed ----
const job = (id: number) => ({
  id,
  title: `Engineer ${id}`,
  url: `https://jobs.example.com/${id}`,
  organization: 'Acme',
  source: 'linkedin',
  date_created: '2026-12-01T10:00:00',
});
const usage = (jobsRemaining: number | null = 90_000, n = 0): client.Usage => ({
  jobsThisRequest: n,
  jobsRemaining,
  jobsLimit: 100_000,
  requestsRemaining: 49_000,
  requestsLimit: 50_000,
  nextBillingDate: '2026-12-24T01:30:00',
});
/** Serves `ids` as the API does: after `cursor` in id order, or from `offset`. */
function serve(feeds: Record<string, number[]>, remaining = 90_000) {
  api.activeJobs.mockImplementation((_feed, params) => {
    const key = params.location ?? '';
    const ids = feeds[key] ?? [];
    const from = params.cursor
      ? ids.filter((id) => id > Number(params.cursor))
      : ids.slice(Number(params.offset ?? 0));
    const page = from.slice(0, Number(params.limit));
    return Promise.resolve({
      data: page.map(job),
      usage: usage(remaining, page.length),
    });
  });
}
const range = (n: number, start = 101) =>
  Array.from({ length: n }, (_, i) => start + i);
const calls = () => api.activeJobs.mock.calls.map(([, params]) => params);
const pull = (key: string, more: Partial<Pull> = {}): Pull => ({
  key,
  feed: 'JB',
  enabled: true,
  params: { location: key },
  nightlyCap: 1300,
  monthly: 3000,
  ...more,
});

const NOW = new Date('2026-12-14T01:30:00Z');
let prisma: ReturnType<typeof fakePrisma>;
let service: IngestService;
let backupDir: string;

beforeEach(() => {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  jest.resetAllMocks();
  process.env.FANTASTIC_INGEST = 'manual';
  delete process.env.FANTASTIC_SAFETY_MARGIN;
  delete process.env.FANTASTIC_MONTHLY_JOB_CAP;
  backupDir = mkdtempSync(join(tmpdir(), 'ingest-backup-'));
  process.env.INGEST_BACKUP_DIR = backupDir;
  PULLS.splice(0, PULLS.length, pull('egypt'));
  prisma = fakePrisma();
  service = new IngestService(prisma as never);
  api.expiredIds.mockResolvedValue({ data: [], usage: usage() });
  api.modifiedJobs.mockResolvedValue({ data: [], usage: usage() });
  serve({});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  rmSync(backupDir, { recursive: true, force: true });
});

const runs = (kind: string) => prisma.db.runs.filter((r) => r.kind === kind);
const state = (key: string) => prisma.db.states.find((s) => s.key === key);

describe('backfill', () => {
  it('pages by cursor, stops on a short page, and never runs twice', async () => {
    serve({ egypt: range(2500) });
    expect(await service.runBackfill()).toBe('done');

    const to = apiDate(windowEnd(NOW));
    expect(calls().map((p) => [p.cursor, p.limit])).toEqual([
      ['1', '1000'],
      ['1100', '1000'],
      ['2100', '1000'],
    ]);
    for (const p of calls()) {
      expect(p.time_frame).toBe('6m');
      expect(p.date_created_lt).toBe(to);
      expect(p.date_created_gte).toBeUndefined();
    }
    expect(prisma.db.jobs).toHaveLength(2500);
    expect(runs('BACKFILL')).toEqual([
      expect.objectContaining({
        status: 'DONE',
        fetched: 2500,
        created: 2500,
        requests: 3,
        cursor: '2600',
      }),
    ]);
    // the nightly starts exactly where the backfill stopped reading
    expect(state('egypt:JB')?.watermark).toEqual(windowEnd(NOW));
    expect(recordUsage).toHaveBeenCalledWith({
      feature: 'discovery.ingest',
      cost_usd: 6.25,
      meta: { pull: 'egypt', feed: 'JB', kind: 'BACKFILL' },
    });
    expect(prisma.db.locks).toHaveLength(0);

    await service.runBackfill();
    expect(calls()).toHaveLength(3);
    await service.runBackfill({ force: true });
    expect(calls()).toHaveLength(6);
  });

  it('resumes from the saved cursor and asks for nothing twice', async () => {
    serve({ egypt: range(2500) });
    await service.runBackfill({ maxJobs: 1500 });
    expect(runs('BACKFILL')[0]).toMatchObject({
      status: 'CAPPED',
      fetched: 1500,
      cursor: '1600',
    });
    expect(state('egypt:JB')).toBeUndefined();

    jest.setSystemTime(new Date('2026-12-16T09:00:00Z'));
    await service.runBackfill();
    expect(calls()[2]).toMatchObject({
      cursor: '1600',
      date_created_lt: apiDate(windowEnd(NOW)), // the first start, not today
    });
    const served = (
      await Promise.all(api.activeJobs.mock.results.map((r) => r.value))
    ).flatMap((r: { data: { id: number }[] }) => r.data.map((j) => j.id));
    expect(served).toHaveLength(2500);
    expect(new Set(served).size).toBe(2500);
    expect(runs('BACKFILL')[1]).toMatchObject({
      status: 'DONE',
      fetched: 1000,
    });
    expect(state('egypt:JB')?.watermark).toEqual(windowEnd(NOW));
  });

  it('never fetches more than maxJobs, over all pulls', async () => {
    PULLS.push(pull('remote'));
    serve({ egypt: range(150), remote: range(5000, 9000) });
    await service.runBackfill({ maxJobs: 200 });
    expect(calls().map((p) => [p.location, p.limit])).toEqual([
      ['egypt', '200'],
      ['remote', '50'],
    ]);
    expect(prisma.db.jobs).toHaveLength(200);
    expect(runs('BACKFILL').map((r) => r.status)).toEqual(['DONE', 'CAPPED']);
  });

  it('stops as CAPPED when the budget runs out, and no request asks for more than is left', async () => {
    // 4,500 left on the plan, 3,000 kept as margin: 1,500 to spend.
    api.expiredIds.mockResolvedValue({ data: [], usage: usage(4500) });
    // Their "remaining" header lags: it keeps saying 4,500.
    serve({ egypt: range(5000) }, 4500);
    PULLS.push(pull('remote'));
    await service.runBackfill();

    expect(calls().map((p) => p.limit)).toEqual(['1000', '500']);
    expect(runs('BACKFILL')).toEqual([
      expect.objectContaining({
        status: 'CAPPED',
        fetched: 1500,
        error: 'the monthly budget is used up',
      }),
    ]);
  });

  it('backfillDays reads only the last n days before `to`', async () => {
    PULLS[0].backfillDays = 31;
    serve({ egypt: range(10) });
    await service.runBackfill();
    expect(calls()[0]).toMatchObject({
      time_frame: '6m',
      cursor: '1',
      date_created_gte: '2026-11-12T23:00:00', // windowEnd(NOW) - 31 days
      date_created_lt: apiDate(windowEnd(NOW)),
    });
    expect(state('egypt:JB')?.watermark).toEqual(windowEnd(NOW));
  });

  it('a DONE backfill whose watermark write was lost gets it back, without a request', async () => {
    const W = new Date('2026-12-10T05:00:00Z');
    prisma.db.runs.push({
      kind: 'BACKFILL',
      pull: 'egypt',
      feed: 'JB',
      status: 'DONE',
      fetched: 2500,
      window_to: W,
      started_at: NOW,
    });
    serve({ egypt: range(2500) });
    await service.runBackfill();
    expect(calls()).toHaveLength(0);
    expect(state('egypt:JB')?.watermark).toEqual(W);
  });

  it('day 1: once the guaranteed backfills are DONE, reads the leftover pulls once, budget minus reserve', async () => {
    // Plan: 6,000 left, 3,000 margin. Egypt takes 100, so 2,900 is left to spend.
    // 10 nights left; reserve = 300 / 30 x 10 x 1.0 = 100; allowance 2,800, all at once.
    api.expiredIds.mockResolvedValue({ data: [], usage: usage(6000) });
    PULLS[0].monthly = 300;
    PULLS.push(
      pull('de', { leftover: true, nightlyCap: 100 }),
      pull('uk', { leftover: true, nightlyCap: 100 }),
    );
    serve({ egypt: range(100), de: range(50), uk: range(9000, 5000) }, 6000);
    await service.runBackfill();

    const to = apiDate(windowEnd(NOW));
    const leftover = calls().filter((p) => p.location !== 'egypt');
    // de: share 1,400, uses 50; uk: the 2,750 left (nightlyCap is not a limit here)
    expect(leftover.map((p) => [p.location, p.limit, p.offset])).toEqual([
      ['de', '1000', undefined],
      ['uk', '1000', undefined],
      ['uk', '1000', '1000'],
      ['uk', '750', '2000'],
    ]);
    for (const p of leftover) {
      expect(p.cursor).toBeUndefined(); // newest first
      expect(p.time_frame).toBe('6m');
      expect(p.date_created_lt).toBe(to);
      expect(p.date_created_gte).toBeUndefined();
    }
    expect(runs('BACKFILL').map((r) => [r.pull, r.status, r.fetched])).toEqual([
      ['egypt', 'DONE', 100],
      ['de', 'DONE', 50],
      ['uk', 'CAPPED', 2750],
    ]);
    // the nightly continues both from `to`
    expect(state('de:JB')?.watermark).toEqual(windowEnd(NOW));
    expect(state('uk:JB')?.watermark).toEqual(windowEnd(NOW));
    // never above the budget: exactly the reserve is left
    const st = await service.status();
    expect(st.budget.fetchedThisCycle).toBe(2900);
    expect(st.budget.left).toBe(100);
    // the plan's fixed monthly price (no setting stored: the $250 default)
    expect(st.subscriptionUsd).toBe(250);
    expect(st.subscriptionIsDefault).toBe(true);

    // read once: not again
    await service.runBackfill();
    expect(calls()).toHaveLength(1 + leftover.length);
  });

  it('the leftover backfill waits for every guaranteed backfill, and a guaranteed filter leaves it out', async () => {
    PULLS.push(pull('de', { leftover: true }));
    serve({ egypt: range(500), de: range(100) });
    await service.runBackfill({ maxJobs: 200 });
    expect(calls().map((p) => p.location)).toEqual(['egypt']);
    await service.runBackfill({ pull: 'egypt' });
    expect(calls().map((p) => p.location)).toEqual(['egypt', 'egypt']);
    expect(state('de:JB')).toBeUndefined();
    await service.runBackfill({ pull: 'de' }); // names the leftover pull
    expect(calls().map((p) => p.location)).toEqual(['egypt', 'egypt', 'de']);
  });

  it('a cursor that does not move ends the run as FAILED, with no more requests', async () => {
    api.activeJobs.mockResolvedValue({
      data: range(1000, 1).map(job),
      usage: usage(90_000, 1000),
    });
    expect(await service.runBackfill()).toBe('done');
    expect(calls().map((p) => [p.cursor, p.offset])).toEqual([
      ['1', undefined],
      ['1000', undefined], // no offset in cursor mode
    ]);
    expect(runs('BACKFILL')[0]).toMatchObject({
      status: 'FAILED',
      fetched: 2000,
      cursor: '1000',
      error: 'the cursor did not move past 1000',
    });
    expect(state('egypt:JB')).toBeUndefined();
  });

  it('a row the mapper throws on, or a null row, is skipped; the page is kept', async () => {
    jest.spyOn(mapper, 'mapFantasticJob').mockImplementationOnce(() => {
      throw new Error('bad row');
    });
    api.activeJobs.mockResolvedValueOnce({
      data: [job(101), null as never, job(102), job(103)],
      usage: usage(90_000, 4),
    });
    await service.runBackfill();
    expect(runs('BACKFILL')[0]).toMatchObject({
      status: 'DONE',
      fetched: 4,
      created: 2,
      skipped: 2,
      cursor: '103',
    });
    expect(prisma.db.jobs.map((j) => j.external_id)).toEqual(['102', '103']);
  });

  it('writes every paid page to the backup before storing it, and restore puts it back for free', async () => {
    serve({ egypt: range(30) });
    await service.runBackfill();
    expect(readdirSync(backupDir)).toEqual(['2026-12-14_egypt_JB.ndjson.gz']);
    const lines = gunzipSync(
      readFileSync(join(backupDir, '2026-12-14_egypt_JB.ndjson.gz')),
    )
      .toString()
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Row);
    expect(lines).toHaveLength(30);
    expect(lines[0]).toEqual({
      kind: 'active',
      pull: 'egypt',
      feed: 'JB',
      fetched_at: NOW.toISOString(),
      job: job(101),
    });

    // the database is reset; one old row is still there, expired since
    const expired = new Date('2026-12-20T00:00:00Z');
    prisma.db.jobs.splice(0, prisma.db.jobs.length, {
      source: 'LINKEDIN',
      external_id: '101',
      expired_at: expired,
    });
    const requests = api.activeJobs.mock.calls.length;
    expect(await service.restoreFromBackup()).toEqual({
      files: 1,
      rows: 30,
      created: 29,
      updated: 1,
      skipped: 0,
    });
    expect(api.activeJobs).toHaveBeenCalledTimes(requests);
    expect(prisma.db.jobs).toHaveLength(30);
    expect(prisma.db.jobs[0]).toMatchObject({
      title: 'Engineer 101',
      expired_at: expired, // a restore never reopens a job
    });
  });

  it('a page that cannot be backed up stops the run before it is stored or another is bought', async () => {
    const notADir = join(backupDir, 'file');
    writeFileSync(notADir, '');
    process.env.INGEST_BACKUP_DIR = join(notADir, 'sub');
    PULLS.push(pull('remote'));
    serve({ egypt: range(2500), remote: range(10) });
    expect(await service.runBackfill()).toBe('failed');
    expect(calls()).toHaveLength(1);
    expect(prisma.db.jobs).toHaveLength(0);
    expect(runs('BACKFILL')[0]).toMatchObject({
      status: 'FAILED',
      fetched: 1000, // the spend is still counted
      cursor: '1',
    });
    expect(runs('BACKFILL')[0].error).toContain('backup');
  });

  it('stops everything on a 403', async () => {
    PULLS.push(pull('remote'));
    api.activeJobs.mockRejectedValue(
      new client.FantasticError(403, '/v1/active-jb', 'jobs quota'),
    );
    expect(await service.runBackfill()).toBe('failed');
    expect(calls()).toHaveLength(1);
    expect(runs('BACKFILL')[0]).toMatchObject({ status: 'FAILED' });
  });
});

describe('nightly: new jobs', () => {
  const W = new Date('2026-12-12T23:00:00Z');
  const mark = (key: string, watermark = W) =>
    prisma.db.states.push({ key, watermark });

  it('reads from the watermark to two hours ago, and moves the watermark', async () => {
    PULLS.push(pull('remote')); // no backfill yet
    mark('egypt:JB');
    serve({ egypt: range(40), remote: range(40, 500) });
    await service.runNightly();

    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toMatchObject({
      location: 'egypt',
      time_frame: '7d',
      cursor: '1',
      date_created_gte: '2026-12-12T23:00:00',
      date_created_lt: '2026-12-13T23:00:00',
    });
    expect(state('egypt:JB')?.watermark).toEqual(windowEnd(NOW));
    expect(state('remote:JB')).toBeUndefined();
    expect(runs('NIGHTLY')[0]).toMatchObject({ status: 'DONE', fetched: 40 });
  });

  it('a pull at its nightly ceiling continues from its cursor the next night, then takes the newer jobs', async () => {
    PULLS[0].nightlyCap = 300;
    mark('egypt:JB');
    serve({ egypt: range(500) });
    await service.runNightly();
    expect(runs('NIGHTLY')[0]).toMatchObject({
      status: 'CAPPED',
      cursor: '400',
    });
    expect(state('egypt:JB')?.watermark).toEqual(W);

    jest.setSystemTime(new Date('2026-12-15T01:30:00Z'));
    await service.runNightly();
    const [, second, third] = calls();
    // first the old slice, from its cursor
    expect(second).toMatchObject({
      cursor: '400',
      limit: '300',
      date_created_gte: '2026-12-12T23:00:00',
      date_created_lt: '2026-12-13T23:00:00',
    });
    // then the next slice, with what is left of tonight's ceiling
    expect(third).toMatchObject({
      cursor: '1',
      limit: '100',
      date_created_gte: '2026-12-13T23:00:00',
      date_created_lt: '2026-12-14T23:00:00',
    });
  });

  it('shares the leftover allowance in order, passing down what a pull did not use', async () => {
    // 10 nights left. Reserve = 3,000 / 30 x 10 x 1.0 = 1,000.
    // Budget = 13,500 - 3,000 margin = 10,500, so (10,500 - 1,000) / 10 = 950 tonight.
    api.expiredIds.mockResolvedValue({ data: [], usage: usage(13_500) });
    mark('egypt:JB', windowEnd(NOW)); // guaranteed pull: backfilled, nothing new
    PULLS.push(
      pull('de', { leftover: true, nightlyCap: 1000 }),
      pull('uk', { leftover: true, nightlyCap: 1000 }),
      pull('us', { leftover: true, nightlyCap: 1000 }),
    );
    serve(
      { de: range(100), uk: range(5000, 2000), us: range(5000, 9000) },
      13_500,
    );
    await service.runNightly();

    expect(calls().map((p) => [p.location, p.limit])).toEqual([
      ['de', '316'],
      ['uk', '425'],
      ['us', '425'],
    ]);
    for (const p of calls()) {
      expect(p.cursor).toBeUndefined(); // newest first
      expect(p.date_created_gte).toBe('2026-12-12T23:00:00'); // first night: one day
      expect(p.date_created_lt).toBe('2026-12-13T23:00:00');
    }
    // even a partial read moves the watermark: the rest is given up, never re-read
    expect(state('uk:JB')?.watermark).toEqual(windowEnd(NOW));
  });

  // The real scope and the plan's real numbers on 1 Jan 2027 (owner's one-night change).
  describe('the UAE night, 2 Jan 2027', () => {
    const real =
      jest.requireActual<typeof import('./ingest-scope')>(
        './ingest-scope',
      ).PULLS;
    const left = (jobsRemaining: number, jobsThisRequest = 0) => ({
      ...usage(jobsRemaining, jobsThisRequest),
      nextBillingDate: '2027-01-12T20:06:28',
    });
    const SINCE = new Date('2026-12-31T23:00:00Z');
    // [feed, country, arrangement, jobs got]; each feed has 100 remote / hybrid jobs and plenty on site
    const night = async (at: string, fail?: string) => {
      jest.setSystemTime(new Date(at));
      PULLS.splice(0, PULLS.length, ...real);
      // last read a day before this night's slice ends (SINCE, on 2 Jan)
      const since = new Date(windowEnd(new Date(at)).getTime() - 86_400_000);
      for (const p of real) mark(`${p.key}:${p.feed}`, since);
      let remaining = 24_899;
      let id = 1;
      const got: unknown[][] = [];
      api.expiredIds.mockResolvedValue({ data: [], usage: left(remaining) });
      api.modifiedJobs.mockResolvedValue({ data: [], usage: left(remaining) });
      api.activeJobs.mockImplementation((feed, params) => {
        const kind = params.ai_work_arrangement;
        if (fail && fail === `${feed}:${kind}`)
          return Promise.reject(
            new client.FantasticError(502, '/v1/active', 'bad gateway'),
          );
        const country = params.location
          ? 'EG'
          : params.location_advanced.startsWith("'Saudi")
            ? 'SA'
            : 'AE';
        const has =
          country === 'EG' ? 285 : kind?.startsWith('Remote') ? 100 : 5000;
        const n = Math.min(has, Number(params.limit));
        remaining -= n;
        got.push([feed, country, kind, n]);
        return Promise.resolve({
          data: Array.from({ length: n }, () => job(id++)),
          usage: left(remaining, n),
        });
      });
      await service.runNightly();
      return got;
    };

    it('Egypt first, no Saudi Arabia, then UAE remote and hybrid in full before on-site', async () => {
      const got = await night('2027-01-02T01:35:00Z');
      const ALL = 'Remote Solely,Remote OK,Hybrid';
      // (24,899 - 570 Egypt - 1,000 margin - 23,337 / 30 x 11 reserve) / 11 = 1,342
      expect(got).toEqual([
        ['JB', 'EG', undefined, 285],
        ['ATS', 'EG', undefined, 285],
        ['ATS', 'AE', ALL, 100],
        ['JB', 'AE', ALL, 100],
        ['ATS', 'AE', 'On-site', 571],
        ['JB', 'AE', 'On-site', 571],
      ]);
      const to = new Date('2027-01-01T23:00:00Z');
      expect(state('united-arab-emirates:JB')?.watermark).toEqual(to);
      // both UAE reads of a feed ask for the same new slice
      for (const p of calls().slice(2))
        expect(p.date_created_gte).toBe('2026-12-31T23:00:00');
      // Saudi Arabia's slice stays open for the next night
      expect(state('saudi-arabia:JB')?.watermark).toEqual(SINCE);
    });

    it('a failed remote read leaves that feed for the next night', async () => {
      const got = await night(
        '2027-01-02T01:35:00Z',
        'JB:Remote Solely,Remote OK,Hybrid',
      );
      expect(got.filter((g) => g[0] === 'JB' && g[1] === 'AE')).toEqual([]);
      expect(state('united-arab-emirates:JB')?.watermark).toEqual(SINCE);
    });

    it.each(['2027-01-01T01:35:00Z', '2027-01-03T01:35:00Z'])(
      'any other night is as before (%s)',
      async (at) => {
        const got = await night(at);
        expect(got.map((g) => g.slice(0, 3))).toEqual([
          ['JB', 'EG', undefined],
          ['ATS', 'EG', undefined],
          ['ATS', 'SA', undefined],
          ['JB', 'SA', undefined],
          ['ATS', 'AE', undefined],
          ['JB', 'AE', undefined],
        ]);
      },
    );
  });

  it('a DONE slice whose watermark write was lost is not read again', async () => {
    mark('egypt:JB');
    prisma.db.runs.push({
      kind: 'NIGHTLY',
      pull: 'egypt',
      feed: 'JB',
      status: 'DONE',
      fetched: 40,
      window_from: W,
      window_to: new Date('2026-12-13T11:00:00Z'),
      started_at: NOW,
    });
    serve({ egypt: range(40) });
    await service.runNightly();
    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toMatchObject({
      date_created_gte: '2026-12-13T11:00:00',
      date_created_lt: '2026-12-13T23:00:00',
    });
    expect(state('egypt:JB')?.watermark).toEqual(windowEnd(NOW));
  });

  describe('an open slice after a forced backfill moved the watermark', () => {
    const openSlice = () =>
      prisma.db.runs.push({
        kind: 'NIGHTLY',
        pull: 'egypt',
        feed: 'JB',
        status: 'CAPPED',
        fetched: 300,
        cursor: '400',
        window_from: W,
        window_to: new Date('2026-12-13T11:00:00Z'),
        started_at: NOW,
      });

    it('is clamped to the watermark and read from the first id', async () => {
      mark('egypt:JB', new Date('2026-12-13T05:00:00Z'));
      openSlice();
      serve({ egypt: range(50) });
      await service.runNightly();
      expect(
        calls().map((p) => [p.cursor, p.date_created_gte, p.date_created_lt]),
      ).toEqual([
        ['1', '2026-12-13T05:00:00', '2026-12-13T11:00:00'],
        ['1', '2026-12-13T11:00:00', '2026-12-13T23:00:00'],
      ]);
    });

    it('is dropped when the watermark is already past its end', async () => {
      mark('egypt:JB', new Date('2026-12-13T12:00:00Z'));
      openSlice();
      serve({ egypt: range(50) });
      await service.runNightly();
      expect(
        calls().map((p) => [p.cursor, p.date_created_gte, p.date_created_lt]),
      ).toEqual([['1', '2026-12-13T12:00:00', '2026-12-13T23:00:00']]);
    });
  });

  it('a leftover read that FAILED after paying for rows does not move its watermark', async () => {
    mark('egypt:JB', windowEnd(NOW));
    PULLS.push(pull('de', { leftover: true, nightlyCap: 2000 }));
    api.activeJobs
      .mockResolvedValueOnce({
        data: range(1000).map(job),
        usage: usage(90_000, 1000),
      })
      .mockRejectedValueOnce(
        new client.FantasticError(502, '/v1/active-jb', 'bad gateway'),
      );
    await service.runNightly();
    expect(calls()).toHaveLength(2);
    expect(runs('NIGHTLY')).toEqual([
      expect.objectContaining({ pull: 'de', status: 'FAILED', fetched: 1000 }),
    ]);
    expect(state('de:JB')).toBeUndefined();
  });

  it('offset paging that returns the same page again ends as FAILED', async () => {
    mark('egypt:JB', windowEnd(NOW));
    PULLS.push(pull('de', { leftover: true, nightlyCap: 5000 }));
    api.activeJobs.mockResolvedValue({
      data: range(1000).map(job),
      usage: usage(90_000, 1000),
    });
    await service.runNightly();
    expect(calls().map((p) => p.offset)).toEqual([undefined, '1000']);
    expect(runs('NIGHTLY')[0]).toMatchObject({
      status: 'FAILED',
      fetched: 2000,
      error: 'offset 1000 returned the same page again',
    });
    expect(state('de:JB')).toBeUndefined();
  });

  it('gives the leftover pulls nothing while a guaranteed backfill is not done', async () => {
    PULLS.push(pull('de', { leftover: true }));
    serve({ de: range(100) });
    await service.runNightly();
    expect(calls()).toHaveLength(0);
  });
});

describe('nightly: expired and modified', () => {
  it('marks our rows of the right source, by string id, and deletes nothing', async () => {
    prisma.db.jobs.push(
      { source: 'FANTASTIC_JOBS', feed: 'ATS', external_id: '7' },
      { source: 'FANTASTIC_JOBS', feed: 'ATS', external_id: '8' },
      { source: 'LINKEDIN', feed: 'JB', external_id: '9' },
      { source: 'LINKEDIN', external_id: '8' }, // a LinkedIn row the engine did not write
    );
    api.expiredIds.mockImplementation((feed, frame) =>
      Promise.resolve({
        data: frame === '1h' ? [] : feed === 'ATS' ? [7, 99] : [8, 9],
        usage: usage(),
      }),
    );
    await service.runNightly();

    expect(api.expiredIds.mock.calls).toEqual([
      ['ATS', '1h'], // the free quota check
      ['ATS', '1m'], // first time ever
      ['JB', '1m'],
    ]);
    expect(prisma.job.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          source: 'FANTASTIC_JOBS',
          feed: 'ATS',
          external_id: { in: ['7', '99'] },
        }),
      }),
    );
    expect(prisma.db.jobs.map((j) => !!j.expired_at)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(prisma.db.jobs).toHaveLength(4);
    expect(runs('EXPIRED')).toEqual([
      expect.objectContaining({ feed: 'ATS', status: 'DONE', expired: 1 }),
      expect.objectContaining({ feed: 'JB', status: 'DONE', expired: 1 }),
    ]);

    // the next night only needs yesterday's list
    jest.setSystemTime(new Date('2026-12-15T01:30:00Z'));
    await service.runNightly();
    expect(api.expiredIds.mock.calls.slice(-2)).toEqual([
      ['ATS', '1d'],
      ['JB', '1d'],
    ]);
  });

  it('modified updates only rows we hold, creates none, and does not count as spend', async () => {
    PULLS.splice(0, PULLS.length, pull('egypt', { feed: 'ATS' }));
    prisma.db.jobs.push({
      source: 'FANTASTIC_JOBS',
      feed: 'ATS',
      external_id: '7',
      title: 'Old title',
    });
    api.modifiedJobs.mockResolvedValue({
      data: [job(7), job(8)],
      usage: usage(),
    });
    await service.runNightly();

    const [params] = api.modifiedJobs.mock.calls[0];
    expect(params).toMatchObject({ location: 'egypt', limit: '1000' });
    expect(params.time_frame).toBeUndefined();
    expect(prisma.db.jobs).toHaveLength(1);
    expect(prisma.db.jobs[0].title).toBe('Engineer 7');
    expect(runs('MODIFIED')[0]).toMatchObject({
      status: 'DONE',
      fetched: 2,
      updated: 1,
    });
    expect(recordUsage).not.toHaveBeenCalled();
    expect((await service.status()).budget.fetchedThisCycle).toBe(0);
  });
});

describe('nothing runs by accident', () => {
  it('refuses everything when the flag is off', async () => {
    process.env.FANTASTIC_INGEST = 'off';
    const controller = new IngestAdminController(service);
    await expect(controller.backfill({})).rejects.toThrow(ConflictException);
    await expect(controller.nightly()).rejects.toThrow(ConflictException);
    expect(() => controller.preview()).toThrow(ConflictException);
    expect(await service.runBackfill()).toBe('off');
    expect(await service.runNightly()).toBe('off');
    await service.tick(new Date('2026-12-14T02:00:00Z'));
    expect(api.expiredIds).not.toHaveBeenCalled();
    expect(api.activeJobs).not.toHaveBeenCalled();
  });

  it('answers 409 while a run holds the lock, and such a run is skipped', async () => {
    prisma.db.locks.push({
      key: 'ingest',
      holder: 'another server',
      expires_at: new Date(NOW.getTime() + 60_000),
    });
    const controller = new IngestAdminController(service);
    await expect(controller.nightly()).rejects.toThrow(ConflictException);
    expect(await service.runNightly()).toBe('locked');
    expect(api.expiredIds).not.toHaveBeenCalled();
  });

  it('the timer starts one nightly a day, after 01:30 UTC, and only when on', async () => {
    const nightly = jest.spyOn(service, 'runNightly').mockResolvedValue('done');
    await service.tick(new Date('2026-12-14T02:00:00Z'));
    expect(nightly).not.toHaveBeenCalled(); // manual
    process.env.FANTASTIC_INGEST = 'on';
    await service.tick(new Date('2026-12-14T01:20:00Z'));
    expect(nightly).not.toHaveBeenCalled();
    await service.tick(new Date('2026-12-14T01:40:00Z'));
    expect(nightly).toHaveBeenCalledTimes(1);
    // a nightly already recorded today (by any server): not again
    prisma.db.runs.push({ kind: 'EXPIRED', started_at: NOW });
    await service.tick(new Date('2026-12-14T03:00:00Z'));
    expect(nightly).toHaveBeenCalledTimes(1);
  });
});

describe('preview', () => {
  it('counts each pull twice without list-only parameters', async () => {
    PULLS.push(pull('egypt', { feed: 'ATS' }), pull('de', { leftover: true }));
    api.countJobs.mockImplementation((_feed, p) =>
      Promise.resolve({
        data: p.time_frame === '6m' ? 500 : 80,
        usage: usage(),
      }),
    );
    const out = await service.preview();
    expect(api.countJobs).toHaveBeenCalledTimes(6);
    expect(api.countJobs).toHaveBeenCalledWith('JB', {
      location: 'egypt',
      time_frame: '6m',
      source: 'linkedin',
      exclude_ats_duplicate: 'true',
    });
    expect(api.countJobs).toHaveBeenCalledWith('ATS', {
      location: 'egypt',
      time_frame: '1m',
    });
    expect(out.totals).toEqual({
      guaranteed: { open: 1000, monthly: 160 },
      leftover: { open: 500, monthly: 80 },
      errors: 0,
    });
    expect(api.activeJobs).not.toHaveBeenCalled();
  });
});
