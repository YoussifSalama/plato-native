import { Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaService } from '../prisma/prisma.service';

// Every timer in the API, for the admin panel's System health page. A service wraps its loop in job():
//   const run = job('digest', EVERY_MS, () => this.sendDue());
//   setInterval(run, EVERY_MS);
// Each run leaves a heartbeat (job_heartbeats); a job nobody wrapped at boot is switched off.

type Info = { label: string; what: string; off: string };
export const JOBS = {
  backup: {
    label: 'Database backup',
    what: 'Checks every 30 minutes whether tonight’s copy of the database is in the file storage (after 00:00 UTC).',
    off: 'Runs in production only',
  },
  ingest: {
    label: 'Nightly job pull',
    what: 'Checks every 10 minutes whether tonight’s pull from Fantastic Jobs has run (after 01:30 UTC).',
    off: 'FANTASTIC_INGEST is not "on"',
  },
  apply: {
    label: 'Apply worker',
    what: 'Sends applications from the server, one at a time.',
    off: 'APPLY_WORKER_ENABLED=false',
  },
  reminders: {
    label: 'Reminders',
    what: 'Reminds seekers of interviews and of what they left waiting.',
    off: 'Runs in production only (or REMINDERS=on)',
  },
  news: {
    label: 'News emails',
    what: 'Tells seekers how their applications, plan and tokens moved.',
    off: 'Runs in production only (or REMINDERS=on)',
  },
  'extension-sweep': {
    label: 'Extension clean-up',
    what: 'Frees applications whose browser stopped answering.',
    off: 'Not started',
  },
  'email-sync': {
    label: 'Email sync',
    what: 'Reads employers’ replies in connected Gmail and Outlook mailboxes.',
    off: 'No Gmail or Outlook keys set',
  },
  embeddings: {
    label: 'Job embeddings',
    what: 'Prepares new jobs for meaning-based search (OpenAI, paid).',
    off: 'Vector database off, or SEMANTIC_BACKFILL=off',
  },
  occupations: {
    label: 'Job occupations',
    what: 'Gives each new job its occupation (OpenAI, paid).',
    off: 'OCCUPATION_BACKFILL=off',
  },
  freshness: {
    label: 'Closed-job check',
    what: 'Looks for job posts that have closed.',
    off: 'FRESHNESS_CHECK=off',
  },
  'alert-matcher': {
    label: 'Following: new matches',
    what: 'Matches followed companies’ new jobs to seekers.',
    off: 'INSIGHTS_JOBS=off',
  },
  digest: {
    label: 'Following: digest emails',
    what: 'Sends each seeker their new matches.',
    off: 'INSIGHTS_JOBS=off',
  },
  'company-catalog': {
    label: 'Company list',
    what: 'Refreshes the companies seekers can follow.',
    off: 'INSIGHTS_JOBS=off',
  },
  'company-crawler': {
    label: 'Company job boards',
    what: 'Reads followed companies’ own job boards.',
    off: 'Outside sources are off (SEARCH_OUTSIDE_SOURCES)',
  },
  'board-backfill': {
    label: 'Public job boards',
    what: 'Reads Greenhouse, Lever and Ashby boards of followed companies.',
    off: 'Outside sources are off (SEARCH_OUTSIDE_SOURCES)',
  },
  'guest-purge': {
    label: 'Guest clean-up',
    what: 'Deletes unclaimed guest CVs after 7 days.',
    off: 'Not started',
  },
  'usage-rollup': {
    label: 'Daily cost totals',
    what: 'Adds up each finished day’s usage for this panel.',
    off: 'USAGE_ROLLUP=off',
  },
  'ai-bills': {
    label: 'AI bill check',
    what: 'Pulls the real OpenAI and Claude bills once a day.',
    off: 'AI_BILL_CHECK=off',
  },
  'admin-alerts': {
    label: 'Alert emails',
    what: 'Emails the super admin what needs attention.',
    off: 'ADMIN_ALERTS=off, or no SUPER_ADMIN_EMAIL',
  },
  plans: {
    label: 'Plans reload',
    what: 'Picks up plan and price edits.',
    off: 'Not started',
  },
  platforms: {
    label: 'Job source switches reload',
    what: 'Picks up which job sources are switched off.',
    off: 'Not started',
  },
} satisfies Record<string, Info>;
export type JobKey = keyof typeof JOBS;

const MIN = 60_000;
// The nightly pull and a long apply queue run for a while; past this, a run is stuck.
const LONGEST_RUN = 3 * 60 * MIN;
/** A job that runs every few seconds writes its "still fine" at most once a minute. */
const WRITE_EVERY = MIN;
const bootedAt = Date.now();
const logger = new Logger('Jobs');
const scheduled = new Map<JobKey, number>(); // → how often it runs, in ms
const wrote = new Map<JobKey, { at: number; failed: boolean }>();
const current = new AsyncLocalStorage<{ error?: string }>();

const text = (e: unknown) =>
  (e instanceof Error ? e.message || e.name : String(e)).slice(0, 300);

/** For a job that catches its own error and carries on: marks this run as failed. Outside a job, nothing. */
export function jobFailed(e: unknown) {
  const run = current.getStore();
  if (run) run.error ??= text(e);
}

/** The timer callback for a background job: runs it and records how it went. Never throws. */
export function job(
  key: JobKey,
  everyMs: number,
  work: () => Promise<unknown>,
): () => void {
  scheduled.set(key, everyMs);
  let running = false;
  return () => {
    if (running) return; // the last run is still going
    running = true;
    void runJob(key, work).finally(() => (running = false));
  };
}

export async function runJob(key: JobKey, work: () => Promise<unknown>) {
  const run: { error?: string } = {};
  const started_at = new Date();
  // a run that takes a while shows as running; quick ones cost one write, not two
  const slow = setTimeout(
    () => void save(key, { started_at, finished_at: null }),
    5_000,
  );
  slow.unref();
  try {
    await current.run(run, work);
  } catch (e) {
    run.error ??= text(e);
    logger.warn(`${key}: ${run.error}`);
  } finally {
    clearTimeout(slow);
  }
  const now = new Date();
  const last = wrote.get(key);
  const failed = run.error !== undefined;
  const quick = now.getTime() - started_at.getTime() < 5_000;
  if (
    last &&
    quick &&
    last.failed === failed &&
    now.getTime() - last.at < WRITE_EVERY
  )
    return;
  wrote.set(key, { at: now.getTime(), failed });
  await save(
    key,
    { started_at, finished_at: now, error: run.error ?? null },
    failed ? 'failed' : 'ok',
  );
}

async function save(
  key: JobKey,
  data: { started_at: Date; finished_at: Date | null; error?: string | null },
  end?: 'ok' | 'failed',
) {
  const db = PrismaService.instance;
  if (!db) return;
  await db.jobHeartbeat
    .upsert({
      where: { key },
      create: {
        key,
        ...data,
        ok_at: end === 'ok' ? data.finished_at : null,
        fails: end === 'failed' ? 1 : 0,
      },
      update: {
        ...data,
        ...(end === 'ok' && { ok_at: data.finished_at, fails: 0 }),
        ...(end === 'failed' && { fails: { increment: 1 } }),
      },
    })
    .catch((e: Error) => logger.warn(`${key} heartbeat: ${e.message}`));
}

export type JobState =
  'ok' | 'running' | 'waiting' | 'failing' | 'late' | 'off';
export type Beat = {
  started_at: Date;
  finished_at: Date | null;
  ok_at: Date | null;
  error: string | null;
  fails: number;
};

/**
 * How one job is doing. Late = nothing heard for three of its turns (at least 15 minutes), counted
 * from boot too, so a deploy never reads as late; or one run going for over three hours.
 */
export function stateOf(
  beat: Beat | null,
  everyMs: number | undefined,
  now: number,
  booted = bootedAt,
): JobState {
  if (everyMs === undefined) return 'off';
  const grace = Math.max(3 * everyMs, 15 * MIN);
  const started = beat?.started_at.getTime() ?? 0;
  if (beat && !beat.finished_at && started >= booted)
    return now - started > Math.max(grace, LONGEST_RUN) ? 'late' : 'running';
  const heard = Math.max(started, beat?.finished_at?.getTime() ?? 0, booted);
  if (now - heard > grace) return 'late';
  // no run yet, or one that died with the old process
  if (!beat?.finished_at) return 'waiting';
  return beat.error ? 'failing' : 'ok';
}

/** Every background job with its last run, problems first. */
export async function jobsStatus(
  prisma: PrismaService,
  now = Date.now(),
  only = scheduled as ReadonlyMap<JobKey, number>,
) {
  const rows = await prisma.jobHeartbeat.findMany();
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const rank: JobState[] = [
    'failing',
    'late',
    'running',
    'ok',
    'waiting',
    'off',
  ];
  return (Object.entries(JOBS) as [JobKey, Info][])
    .map(([key, info]) => {
      const beat = byKey.get(key) ?? null;
      const everyMs = only.get(key);
      const state = stateOf(beat, everyMs, now);
      return {
        key,
        label: info.label,
        what: info.what,
        state,
        everySec: everyMs === undefined ? null : everyMs / 1000,
        lastRunAt: beat?.finished_at ?? beat?.started_at ?? null,
        lastOkAt: beat?.ok_at ?? null,
        tookSec: beat?.finished_at
          ? (beat.finished_at.getTime() - beat.started_at.getTime()) / 1000
          : null,
        fails: beat?.fails ?? 0,
        note: state === 'off' ? info.off : (beat?.error ?? null),
      };
    })
    .sort((a, b) => rank.indexOf(a.state) - rank.indexOf(b.state));
}
export type JobStatus = Awaited<ReturnType<typeof jobsStatus>>[number];
