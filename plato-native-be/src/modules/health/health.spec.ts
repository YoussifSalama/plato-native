// @nestjs/config is ESM-only, which this Jest setup does not load; nothing here needs it.
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));

import { PrismaService } from '../prisma/prisma.service';
import { readAnswer, readFantastic } from './health.service';
import { jobFailed, jobsStatus, runJob, stateOf } from './jobs';

const MIN = 60_000;
const now = Date.UTC(2027, 0, 1, 12);
const booted = now - 10 * 60 * MIN;
const beat = (
  startedMinAgo: number,
  done = true,
  error: string | null = null,
) => ({
  started_at: new Date(now - startedMinAgo * MIN),
  finished_at: done ? new Date(now - startedMinAgo * MIN + 1000) : null,
  ok_at: null,
  error,
  fails: error ? 1 : 0,
});
const state = (
  b: ReturnType<typeof beat> | null,
  every?: number,
  boot = booted,
) => stateOf(b, every, now, boot);

it('reads how a job is doing from its last run', () => {
  expect(state(beat(5), undefined)).toBe('off');
  expect(state(beat(5), 10 * MIN)).toBe('ok');
  expect(state(beat(5, true, 'boom'), 10 * MIN)).toBe('failing');
  expect(state(beat(40), 10 * MIN)).toBe('late');
  // a 5-second job gets 15 minutes before it reads as late
  expect(state(beat(10), 5_000)).toBe('ok');
  expect(state(null, 10 * MIN)).toBe('late');
  // right after a deploy nothing is late, and a run the old process left open is not running
  expect(state(beat(600), 10 * MIN, now - MIN)).toBe('ok');
  expect(state(null, 10 * MIN, now - MIN)).toBe('waiting');
  expect(state(beat(60, false), 10 * MIN, now - MIN)).toBe('waiting');
  // the nightly pull may take an hour; over three hours is stuck
  expect(state(beat(60, false), 10 * MIN)).toBe('running');
  expect(state(beat(200, false), 10 * MIN)).toBe('late');
});

describe('heartbeats', () => {
  const upsert = jest.fn().mockResolvedValue({});
  const before = PrismaService.instance;
  beforeEach(() => {
    upsert.mockClear();
    PrismaService.instance = { jobHeartbeat: { upsert } } as never;
  });
  afterAll(() => (PrismaService.instance = before));
  const update = () =>
    (upsert.mock.calls[0] as [{ update: unknown }])[0].update;

  it('a clean run resets the failures', async () => {
    await runJob('digest', () => Promise.resolve());
    expect(update()).toMatchObject({ error: null, fails: 0 });
  });

  it('a throw, and an error the job caught itself, are both failures; neither escapes', async () => {
    await runJob('freshness', () => Promise.reject(new Error('down')));
    expect(update()).toMatchObject({ error: 'down', fails: { increment: 1 } });
    upsert.mockClear();
    await runJob('ai-bills', () => {
      jobFailed('openai: 401');
      return Promise.resolve();
    });
    expect(update()).toMatchObject({ error: 'openai: 401' });
  });

  it('a job that runs every few seconds writes once a minute, and at once when it breaks', async () => {
    await runJob('apply', () => Promise.resolve());
    await runJob('apply', () => Promise.resolve());
    expect(upsert).toHaveBeenCalledTimes(1);
    await runJob('apply', () => Promise.reject(new Error('x')));
    expect(upsert).toHaveBeenCalledTimes(2);
  });
});

it('lists every job, problems first, switched-off ones with the reason', async () => {
  const t = Date.now();
  const prisma = {
    jobHeartbeat: {
      findMany: () =>
        Promise.resolve([
          {
            key: 'digest',
            started_at: new Date(t),
            finished_at: new Date(t),
            ok_at: null,
            error: 'boom',
            fails: 2,
          },
        ]),
    },
  };
  const rows = await jobsStatus(prisma as never, t, new Map([['digest', MIN]]));
  expect(rows[0]).toMatchObject({
    key: 'digest',
    state: 'failing',
    fails: 2,
    note: 'boom',
  });
  expect(rows.at(-1)).toMatchObject({ state: 'off' });
  expect(rows.at(-1)!.note).toBeTruthy();
});

it('reads an integration’s answer without its body', () => {
  expect(readAnswer(200).state).toBe('ok');
  expect(readAnswer(401).state).toBe('down');
  expect(readAnswer(403).state).toBe('ok');
  expect(readAnswer(429).state).toBe('warning');
  expect(readAnswer(503).state).toBe('down');
});

it('reads Fantastic Jobs from our own runs', () => {
  const ago = (h: number) => new Date(now - h * 60 * MIN);
  const ok = { status: 'DONE', error: null };
  expect(readFantastic('off', null, null, now).state).toBe('off');
  expect(readFantastic('on', ago(10), ok, now).state).toBe('ok');
  expect(readFantastic('on', ago(40), ok, now).state).toBe('warning');
  expect(readFantastic('manual', ago(400), ok, now).state).toBe('ok');
  expect(
    readFantastic('on', ago(10), { status: 'FAILED', error: '503' }, now),
  ).toMatchObject({ state: 'down' });
});
