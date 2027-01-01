import { costSettings } from '../costs/cost-settings';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { join } from 'path';
import { gunzipSync, gzipSync } from 'zlib';
import {
  IngestRun,
  IngestRunKind as Kind,
  IngestRunStatus as Status,
  JobSource,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SemanticService } from '../semantic/semantic.service';
import { recordUsage } from '../usage/usage';
import {
  FantasticError,
  activeJobs,
  countJobs,
  expiredIds,
  modifiedJobs,
  type Feed,
  type Usage,
} from './fantastic.client';
import { mapFantasticJob } from './fantastic.mapper';
import type { FantasticJob } from './fantastic.types';
import {
  DAY,
  HOUR,
  apiDate,
  budgetLeft,
  cycleEnd,
  cycleStart,
  expiredFrameFor,
  leftoverAllowance,
  leftoverBackfillAllowance,
  nightsLeft,
  parseUtc,
  shareOf,
  timeFrameFor,
  windowEnd,
} from './ingest-budget';
import {
  PULLS,
  UAE_NIGHT_MARGIN,
  isUaeNight,
  monthlyJobCap,
  requestParams,
  takesAllItCan,
  uaeNightPulls,
  type Pull,
} from './ingest-scope';
import { postedDay } from '../discovery/posted-day';
import { job, jobFailed } from '../health/jobs';

// The job-ingestion engine: pulls Fantastic Jobs into our own `jobs` table.
// Every row Fantastic returns is billed, every time, so the rules here are about
// money first: never past the budget, never the same job twice, nothing by accident.

export type IngestMode = 'off' | 'manual' | 'on';
/** off (default) = nothing runs; manual = admin triggers only; on = triggers and the nightly timer. */
export const ingestMode = (): IngestMode => {
  const v = process.env.FANTASTIC_INGEST;
  return v === 'on' || v === 'manual' ? v : 'off';
};
// Every page we pay for is also written here, outside the database, before it is stored,
// so a database reset never loses paid jobs (restoreFromBackup reads it back, free).
const backupDir = () =>
  process.env.INGEST_BACKUP_DIR?.trim() || join(process.cwd(), 'ingest-backup');
// Jobs always left unspent, for what the headers have not caught up with yet.
const safetyMargin = () => {
  if (isUaeNight(new Date())) return UAE_NIGHT_MARGIN;
  const n = Number(process.env.FANTASTIC_SAFETY_MARGIN ?? '');
  return process.env.FANTASTIC_SAFETY_MARGIN && n >= 0 ? n : 3000;
};

export interface BackfillOptions {
  pull?: string;
  feed?: Feed;
  maxJobs?: number; // stop after this many rows in all (stays resumable)
  force?: boolean; // run a backfill that is already DONE again, from the first job (pays again)
}
/** How a call ended: done, or why it did not run. */
export type IngestOutcome = 'done' | 'off' | 'busy' | 'locked' | 'failed';

const PAGE = 1000; // their most per request
const JOB_USD = 0.0025; // $250 / 100,000 jobs
const LOCK_KEY = 'ingest';
const LEASE_MS = 10 * 60_000;
const TICK_MS = 10 * 60_000;
const NIGHTLY_AFTER_MIN = 90; // 01:30 UTC: the expired '1d' list is rebuilt at 01:00
const MODIFIED_MAX_REQUESTS = 30; // a night, over all ATS pulls
const EXPIRED_CHUNK = 5000;
const SAVE_AT_ONCE = 25;
const PAID: Kind[] = [Kind.BACKFILL, Kind.NIGHTLY]; // the kinds whose `fetched` is billed
// Mongo: `null` alone misses fields never written.
const OPEN = { OR: [{ expired_at: null }, { expired_at: { isSet: false } }] };
const EXPIRED = {
  expired_at: { not: null },
  NOT: { expired_at: { isSet: false } },
};

const sourceOf = (feed: Feed) =>
  feed === 'JB' ? JobSource.LINKEDIN : JobSource.FANTASTIC_JOBS;
const stateKey = (p: Pull) => `${p.key}:${p.feed}`;
const guaranteedPulls = () => PULLS.filter((p) => p.enabled && !p.leftover);
const utcDay = (d: Date) => d.toISOString().slice(0, 10);
const later = (a: Date, b: Date | null) => (b && b > a ? b : a);

// One line of a backup file: the row exactly as Fantastic sent it.
interface BackupLine {
  kind: 'active' | 'modified';
  pull: string;
  feed: Feed;
  fetched_at: string;
  job: Record<string, unknown>;
}

// Ends the whole run, not only one pull: a quota is used up (403) or the lock was lost.
class Stop extends Error {}

type End = 'done' | 'cap' | 'budget' | 'failed';
interface Counters {
  requests: number;
  fetched: number;
  created: number;
  updated: number;
  skipped: number;
  expired: number;
  cursor: string | null;
}
type StoredUsage = Usage & { at: string };

@Injectable()
export class IngestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IngestService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private holder = '';
  private quota: Usage | null = null; // the last response's quota headers
  private nightlyDay = ''; // the UTC day the last nightly of this process started

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly semantic?: SemanticService,
  ) {}

  onModuleInit() {
    // The timer exists only when the flag is "on". It never starts a backfill.
    if (ingestMode() !== 'on') return;
    this.timer = setInterval(
      job('ingest', TICK_MS, () => this.tick()),
      TICK_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** One nightly a UTC day, once the clock is past 01:30 UTC. */
  async tick(now = new Date()) {
    try {
      if (ingestMode() !== 'on' || this.running) return;
      if (now.getUTCHours() * 60 + now.getUTCMinutes() < NIGHTLY_AFTER_MIN)
        return;
      if (this.nightlyDay === utcDay(now)) return;
      const today = await this.prisma.ingestRun.findFirst({
        where: {
          kind: { in: [Kind.EXPIRED, Kind.MODIFIED, Kind.NIGHTLY] },
          started_at: { gte: new Date(`${utcDay(now)}T00:00:00Z`) },
        },
        select: { id: true },
      });
      if (today) this.nightlyDay = utcDay(now);
      else await this.runNightly();
    } catch (e) {
      jobFailed(e);
      this.logger.error(`nightly timer: ${(e as Error).message}`);
    }
  }

  /** A run is going, here or on another server. */
  async busy() {
    if (this.running) return true;
    const lock = await this.prisma.ingestLock.findUnique({
      where: { key: LOCK_KEY },
    });
    return !!lock && lock.expires_at > new Date();
  }

  // ---------------------------------------------------------------- backfill

  /**
   * The first full read of the guaranteed pulls (time_frame=6m, by cursor), then, once
   * every one of them is DONE, a one-time read of the leftover pulls. Only ever started by
   * the admin trigger. Each pull + feed is read once: a DONE one is skipped (unless
   * `force`), an unfinished one continues from its saved cursor.
   */
  runBackfill(opts: BackfillOptions = {}): Promise<IngestOutcome> {
    return this.guarded('backfill', async () => {
      let left = opts.maxJobs ?? Infinity;
      for (const p of guaranteedPulls()) {
        if (opts.pull && p.key !== opts.pull) continue;
        if (opts.feed && p.feed !== opts.feed) continue;
        if (left <= 0) break;
        const last = await this.lastRun(Kind.BACKFILL, p);
        if (last?.status === Status.DONE && !opts.force) {
          // DONE but the watermark write was lost (a crash in between): put it back.
          if (last.window_to) await this.raiseWatermark(p, last.window_to);
          continue;
        }
        const resume = last && last.status !== Status.DONE ? last : null;
        // The backfill reads date_created < `to`, fixed when it first starts and kept
        // across resumes; the nightly then starts at exactly `to`. So jobs that enter
        // the feed while a long (or stopped) backfill is going are read once, by the nightly.
        const to = resume?.window_to ?? windowEnd(new Date());
        const r = await this.pull(p, {
          kind: Kind.BACKFILL,
          timeFrame: '6m',
          // backfillDays: only the last n days; derived from `to`, so a resume asks the same.
          from: p.backfillDays
            ? new Date(to.getTime() - p.backfillDays * DAY)
            : null,
          to,
          cursor: resume?.cursor ?? '1',
          room: left,
        });
        left -= r.fetched;
        if (r.end === 'done') await this.raiseWatermark(p, to);
        if (r.end === 'budget') return;
      }
      await this.backfillLeftovers(opts, left);
    });
  }

  // The leftover pulls' one backfill, so foreign jobs show from the first run instead of
  // waiting for the reserve to be released late in the month. It takes, all at once, what
  // the plan can spare after the reserve the guaranteed pulls still need this cycle, shared
  // in array order. Each pull reads newest first (offset paging) and reads once: whether
  // DONE or CAPPED, its watermark moves to its `to` and the nightly carries on from there.
  private async backfillLeftovers(opts: BackfillOptions, room: number) {
    const pulls = PULLS.filter(
      (p) =>
        p.enabled &&
        p.leftover &&
        (!opts.pull || p.key === opts.pull) &&
        (!opts.feed || p.feed === opts.feed),
    );
    if (!pulls.length || room <= 0) return;
    for (const p of guaranteedPulls())
      if ((await this.lastRun(Kind.BACKFILL, p))?.status !== Status.DONE) {
        this.logger.log('leftover backfill waits for the guaranteed backfills');
        return;
      }
    const now = new Date();
    const to = windowEnd(now);
    const budget = await this.budget(now);
    const nights = nightsLeft(
      now,
      cycleEnd(parseUtc(this.quota?.nextBillingDate), now),
    );
    let allowance = Math.min(
      room,
      leftoverBackfillAllowance({
        budget,
        guaranteedMonthly: guaranteedPulls().reduce((s, p) => s + p.monthly, 0),
        nights,
      }),
    );
    this.logger.log(
      `leftover backfill: ${allowance} jobs (budget left ${budget}, ${nights} nights left)`,
    );
    for (const [i, p] of pulls.entries()) {
      const last = await this.lastRun(Kind.BACKFILL, p);
      if (
        !opts.force &&
        last &&
        (last.status === Status.DONE ||
          (last.status === Status.CAPPED && last.fetched > 0))
      ) {
        if (last.window_to) await this.raiseWatermark(p, last.window_to);
        continue;
      }
      // The nightly already started this pull: a backfill now would re-read its slices.
      if (!opts.force && (await this.watermark(p))) continue;
      const share = shareOf(allowance, pulls.length - i);
      if (share <= 0) continue;
      const r = await this.pull(p, {
        kind: Kind.BACKFILL,
        timeFrame: '6m',
        from: null,
        to,
        cursor: null, // default order: date_posted, newest first
        room: share,
      });
      allowance -= r.fetched;
      if (r.end !== 'failed' && (r.fetched > 0 || r.end === 'done'))
        await this.raiseWatermark(p, to);
      if (r.end === 'budget') return;
    }
  }

  // ----------------------------------------------------------------- nightly

  /** Expired (free), modified (free), then the new jobs (billed). */
  runNightly(): Promise<IngestOutcome> {
    if (ingestMode() !== 'off') this.nightlyDay = utcDay(new Date());
    return this.guarded('nightly', async () => {
      await this.markExpired();
      await this.applyModified();
      await this.pullNew();
    });
  }

  // Closed jobs: Fantastic lists their ids, we stamp expired_at. Never deletes a row.
  private async markExpired() {
    for (const feed of ['ATS', 'JB'] as const) {
      const last = await this.prisma.ingestRun.findFirst({
        where: { kind: Kind.EXPIRED, feed, status: Status.DONE },
        orderBy: { started_at: 'desc' },
      });
      const now = new Date();
      const frame = expiredFrameFor(last?.started_at ?? null, now);
      await this.withRun(
        { kind: Kind.EXPIRED, pull: 'expired', feed, time_frame: frame },
        async (c, save) => {
          const { data, usage } = await expiredIds(feed, frame);
          c.requests++;
          c.fetched = data.length;
          await this.note(usage);
          for (let i = 0; i < data.length; i += EXPIRED_CHUNK) {
            const ids = data.slice(i, i + EXPIRED_CHUNK).map(String);
            const res = await this.prisma.job.updateMany({
              // `feed` keeps this to rows the engine wrote (LINKEDIN also holds other rows).
              where: {
                source: sourceOf(feed),
                feed,
                external_id: { in: ids },
                ...OPEN,
              },
              data: { expired_at: now, checked_at: now },
            });
            c.expired += res.count;
            if ((i / EXPIRED_CHUNK) % 10 === 9) await save();
          }
          return 'done';
        },
      );
    }
  }

  // Changed jobs (ATS only; there is no JB version). The endpoint returns every job in
  // their index that changed in the last 24h (100,000+ a day), full rows, free of job
  // credits but one request a page. So each ATS pull asks with its own filters, and only
  // rows we already hold are updated; nothing is created from here.
  private async applyModified() {
    let requests = 0;
    for (const p of PULLS) {
      if (!p.enabled || p.feed !== 'ATS') continue;
      if (requests >= MODIFIED_MAX_REQUESTS) break;
      const r = await this.withRun(
        { kind: Kind.MODIFIED, pull: p.key, feed: p.feed },
        async (c, save) => {
          // The window is fixed (last 24h): this endpoint takes no time_frame.
          const params = requestParams(p, { timeFrame: '' });
          delete params.time_frame;
          for (
            let offset = 0;
            requests < MODIFIED_MAX_REQUESTS;
            offset += PAGE
          ) {
            const { data, usage } = await modifiedJobs({
              ...params,
              limit: String(PAGE),
              ...(offset ? { offset: String(offset) } : {}),
            });
            requests++;
            c.requests++;
            c.fetched += data.length;
            await this.note(usage, usage.jobsThisRequest ?? 0);
            if (usage.jobsThisRequest)
              throw new Stop(
                `modified-ats billed ${usage.jobsThisRequest} jobs; it is documented as free`,
              );
            await this.backup('modified', p, data);
            await this.saveModified(data as unknown as FantasticJob[], c);
            await save();
            if (data.length < PAGE) return 'done';
          }
          return 'cap';
        },
      );
      if (r.end === 'failed') break; // the same call would fail for the next pull too
    }
  }

  private async saveModified(rows: FantasticJob[], c: Counters) {
    const source = JobSource.FANTASTIC_JOBS;
    const ids = rows.filter((r) => r?.id != null).map((r) => String(r.id));
    const held = new Set(
      (
        await this.prisma.job.findMany({
          where: { source, external_id: { in: ids } },
          select: { external_id: true },
        })
      ).map((j) => j.external_id),
    );
    const saved: Embeddable[] = [];
    for (const row of rows) {
      if (row?.id == null || !held.has(String(row.id))) continue;
      const data = this.map(row, 'ATS');
      if (!data) {
        c.skipped++;
        continue;
      }
      try {
        saved.push(
          await this.prisma.job.update({
            where: {
              source_external_id: { source, external_id: data.external_id },
            },
            data,
            select: EMBED_FIELDS,
          }),
        );
        c.updated++;
      } catch (e) {
        c.skipped++;
        this.logger.warn(`job ${data.external_id}: ${(e as Error).message}`);
      }
    }
    await this.embed(saved);
  }

  // The new jobs. Each pull + feed has a watermark W: everything with date_created < W
  // has been read. Tonight's request is the half-open slice
  //   date_created_gte = W  and  date_created_lt = U,
  // with U = the start of this hour minus two hours (Fantastic shows a job about an hour
  // after its date_created, so anything younger may not be visible yet). When the slice is
  // read to its end, W becomes U. Slices never overlap, so no job is requested twice, and
  // they leave no gap, so none is missed. A night that did not run just makes the next
  // slice longer (this is Fantastic's own outage recipe); time_frame is only picked wide
  // enough to hold the slice.
  private async pullNew() {
    const now = new Date();
    const to = windowEnd(now);
    const frame = (from: Date) =>
      timeFrameFor(now.getTime() - from.getTime() + HOUR);
    let backfillsDone = true;

    // Guaranteed pulls: everything new, by cursor, up to the pull's ceiling for one night.
    for (const p of guaranteedPulls()) {
      let room = p.nightlyCap;
      // Pass 1 finishes the slice an earlier night left open (same slice, saved cursor);
      // only then does pass 2 take the newer one.
      for (let pass = 0; pass < 2 && room > 0; pass++) {
        const mark = await this.nightlyMark(p);
        if (!mark) {
          // No watermark = its backfill is not done. Reading "new" jobs now would make
          // the backfill pay for them again.
          backfillsDone = false;
          this.logger.log(
            `${stateKey(p)}: no nightly before its backfill is done`,
          );
          break;
        }
        const last = await this.lastRun(Kind.NIGHTLY, p);
        let resume =
          last &&
          last.status !== Status.DONE &&
          last.window_from &&
          last.window_to
            ? last
            : null;
        // A later read (a forced backfill) already covered the open slice: drop it.
        if (resume?.window_to && resume.window_to <= mark) resume = null;
        const from = resume?.window_from
          ? later(resume.window_from, mark)
          : mark;
        // Clamped to the watermark: the slice changed, so its saved cursor is not reused.
        const clamped = !!resume?.window_from && from > resume.window_from;
        const end = resume?.window_to ?? to;
        if (end <= from) break;
        const r = await this.pull(p, {
          kind: Kind.NIGHTLY,
          timeFrame: frame(from),
          from,
          to: end,
          cursor: (!clamped && resume?.cursor) || '1',
          room,
        });
        room -= r.fetched;
        if (r.end === 'budget') return;
        if (r.end !== 'done') break; // stays open; next night continues from its cursor
        await this.raiseWatermark(p, end);
        if (!resume) break;
      }
    }

    // Leftover pulls share what the plan can spare tonight, newest first.
    const leftover = (isUaeNight(now) ? uaeNightPulls() : PULLS).filter(
      (p) => p.enabled && p.leftover,
    );
    // Read before the first pull: on the UAE night two pulls share one watermark.
    const marks = new Map<string, Date | null>();
    for (const p of leftover) marks.set(stateKey(p), await this.nightlyMark(p));
    const failed = new Set<string>();
    const budget = await this.budget(now);
    const nights = nightsLeft(
      now,
      cycleEnd(parseUtc(this.quota?.nextBillingDate), now),
    );
    let allowance = leftoverAllowance({
      budget,
      guaranteedMonthly: guaranteedPulls().reduce((s, p) => s + p.monthly, 0),
      nights,
      backfillsDone,
    });
    this.logger.log(
      `leftover pulls: ${allowance} jobs tonight (budget left ${budget}, ${nights} nights left)`,
    );
    for (const [i, p] of leftover.entries()) {
      const share = Math.min(
        takesAllItCan(p) ? allowance : shareOf(allowance, leftover.length - i),
        p.nightlyCap,
      );
      // failed: its slice is read again tomorrow, so nothing may move its watermark tonight
      if (share <= 0 || failed.has(stateKey(p))) continue;
      // First night of a leftover pull: the last day only.
      const from = marks.get(stateKey(p)) ?? new Date(to.getTime() - DAY);
      if (to <= from) continue;
      const r = await this.pull(p, {
        kind: Kind.NIGHTLY,
        timeFrame: frame(from),
        from,
        to,
        cursor: null, // default order: date_posted, newest first
        room: share,
      });
      allowance -= r.fetched;
      // The rest of the slice is given up on purpose: the watermark moves even after a
      // partial read (CAPPED), so the rows already paid for are never asked for again.
      // A FAILED read leaves it, so the slice is read again.
      if (r.end !== 'failed' && (r.fetched > 0 || r.end === 'done'))
        await this.raiseWatermark(p, to);
      if (r.end === 'failed') failed.add(stateKey(p));
      if (r.end === 'budget') return;
    }
  }

  // ------------------------------------------------------------ one paid pull

  /**
   * Reads one slice of one pull, page by page, and writes one IngestRun.
   * `cursor` set = id order, resumable; null = newest first (offset paging).
   * `room` = the most rows this execution may take.
   */
  private pull(
    p: Pull,
    o: {
      kind: Kind;
      timeFrame: string;
      from: Date | null;
      to: Date;
      cursor: string | null;
      room: number;
    },
  ) {
    return this.withRun(
      {
        kind: o.kind,
        pull: p.key,
        feed: p.feed,
        time_frame: o.timeFrame,
        cursor: o.cursor,
        window_from: o.from,
        window_to: o.to,
      },
      async (c, save) => {
        const byCursor = o.cursor !== null;
        let firstId: unknown;
        for (let offset = 0; ;) {
          const budget = await this.budget();
          // Never ask for more than this pull may take or the budget can pay for.
          const limit = Math.min(PAGE, o.room - c.fetched, budget);
          if (limit <= 0) return budget <= 0 ? 'budget' : 'cap';
          await this.renewLock(); // no paid request without the lock
          const { data, usage } = await activeJobs(p.feed, {
            ...requestParams(p, {
              timeFrame: o.timeFrame,
              cursor: c.cursor ?? undefined,
            }),
            limit: String(limit),
            ...(o.from ? { date_created_gte: apiDate(o.from) } : {}),
            date_created_lt: apiDate(o.to),
            ...(!byCursor && offset ? { offset: String(offset) } : {}),
          });
          // The spend is counted at once (in memory and in the quota record); a failure
          // from here on still writes it with the run's last state.
          const billed = Math.max(data.length, usage.jobsThisRequest ?? 0);
          c.requests++;
          c.fetched += billed;
          await this.note(usage, billed);
          await this.backup('active', p, data);

          await this.savePage(data as unknown as FantasticJob[], p.feed, c);
          // A page that does not move forward would be paid for again and again.
          if (byCursor && data.length) {
            const ids = data.map((r) => Number(r?.id)).filter(isFinite);
            const max = ids.length ? Math.max(...ids) : -Infinity;
            if (!(max > Number(c.cursor)))
              throw new Error(`the cursor did not move past ${c.cursor}`);
            // The cursor moves only once the page is stored, so a crash loses no job.
            c.cursor = String(max);
          }
          if (!byCursor && data.length) {
            if (offset && data[0]?.id === firstId)
              throw new Error(`offset ${offset} returned the same page again`);
            firstId = data[0]?.id;
          }
          offset += data.length;
          await save(); // the spend and the cursor in one write, once the rows are stored
          if (data.length < limit) return 'done';
        }
      },
    );
  }

  // One row that cannot be mapped (or is not there) is skipped, never the page.
  private map(row: FantasticJob, feed: Feed) {
    if (!row) return null;
    try {
      return mapFantasticJob(row, feed);
    } catch (e) {
      this.logger.warn(`job ${String(row.id)}: ${(e as Error).message}`);
      return null;
    }
  }

  // `restore` = from the backup: the row may be older than what we hold, so an expiry
  // stamped since then is kept.
  private async savePage(
    rows: FantasticJob[],
    feed: Feed,
    c: Counters,
    restore = false,
  ) {
    const mapped = rows
      .map((r) => this.map(r, feed))
      .filter((m): m is Prisma.JobUncheckedCreateInput => !!m);
    c.skipped += rows.length - mapped.length;
    const source = sourceOf(feed);
    const held = new Set(
      (
        await this.prisma.job.findMany({
          where: {
            source,
            external_id: { in: mapped.map((m) => m.external_id) },
          },
          select: { external_id: true },
        })
      ).map((j) => j.external_id),
    );
    const now = new Date();
    const saved: Embeddable[] = [];
    for (let i = 0; i < mapped.length; i += SAVE_AT_ONCE)
      await Promise.all(
        mapped.slice(i, i + SAVE_AT_ONCE).map(async (data) => {
          try {
            const row = await this.prisma.job.upsert({
              where: {
                source_external_id: { source, external_id: data.external_id },
              },
              create: { ...data, posted_day: data.posted_day ?? postedDay() },
              // Fantastic lists it as active, so it is open: clear an old expiry.
              update: restore
                ? data
                : { ...data, expired_at: null, checked_at: now },
              select: EMBED_FIELDS,
            });
            saved.push(row);
            if (held.has(data.external_id)) c.updated++;
            else c.created++;
          } catch (e) {
            c.skipped++;
            this.logger.warn(
              `job ${data.external_id}: ${(e as Error).message}`,
            );
          }
        }),
      );
    await this.embed(saved);
  }

  // ------------------------------------------------------------------ backup

  // Appends one page, as received, to <dir>/<UTC day>_<pull>_<feed>.ndjson.gz (each append
  // is its own gzip member; gunzip reads them as one file). A page that cannot be backed up
  // stops the whole run before it is stored or another page is bought.
  private async backup(
    kind: BackupLine['kind'],
    p: Pull,
    rows: Record<string, unknown>[],
  ) {
    if (!rows.length) return;
    const now = new Date();
    const dir = backupDir();
    const file = `${utcDay(now)}_${p.key.replace(/[^a-z0-9-]/gi, '-')}_${p.feed}.ndjson.gz`;
    const lines = rows.map((job): BackupLine => ({
      kind,
      pull: p.key,
      feed: p.feed,
      fetched_at: now.toISOString(),
      job,
    }));
    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.appendFile(
        join(dir, file),
        gzipSync(lines.map((l) => JSON.stringify(l)).join('\n') + '\n'),
      );
    } catch (e) {
      throw new Stop(`backup to ${dir} failed: ${(e as Error).message}`);
    }
  }

  /**
   * Puts the backed-up jobs back into the database, through the same mapping and upsert
   * as a live run. No request to Fantastic, so it is free. Files are read in name order
   * (day first), so a job seen twice ends as its latest copy; modified rows only update
   * jobs already held, as they do live.
   */
  async restoreFromBackup(dir = backupDir()) {
    if (this.running) return null;
    this.running = true;
    try {
      const files = (await fs.readdir(dir))
        .filter((f) => f.endsWith('.ndjson.gz'))
        .sort();
      const c: Counters = {
        requests: 0,
        fetched: 0,
        created: 0,
        updated: 0,
        skipped: 0,
        expired: 0,
        cursor: null,
      };
      for (const f of files) {
        const lines = gunzipSync(await fs.readFile(join(dir, f)))
          .toString('utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l) as BackupLine);
        // Same kind and feed, a page at a time.
        for (let i = 0; i < lines.length;) {
          const { kind, feed } = lines[i];
          let j = i;
          while (
            j < lines.length &&
            j - i < PAGE &&
            lines[j].kind === kind &&
            lines[j].feed === feed
          )
            j++;
          const rows = lines.slice(i, j).map((l) => l.job) as FantasticJob[];
          c.fetched += rows.length;
          if (kind === 'modified') await this.saveModified(rows, c);
          else await this.savePage(rows, feed, c, true);
          i = j;
        }
      }
      const out = {
        files: files.length,
        rows: c.fetched,
        created: c.created,
        updated: c.updated,
        skipped: c.skipped,
      };
      this.logger.log(`restore from ${dir}: ${JSON.stringify(out)}`);
      return out;
    } catch (e) {
      this.logger.error(`restore from ${dir} stopped: ${(e as Error).message}`);
      throw e;
    } finally {
      this.running = false;
    }
  }

  // An embedding failure never fails the run.
  private async embed(jobs: Embeddable[]) {
    if (!this.semantic?.enabled || !jobs.length) return;
    await this.semantic.ensureJobs(jobs).catch(() => 0);
  }

  // ------------------------------------------------------------------ budget

  /** Jobs we may still buy this cycle (0 = stop). */
  private async budget(now = new Date()) {
    const since = cycleStart(parseUtc(this.quota?.nextBillingDate), now);
    const sum = await this.prisma.ingestRun.aggregate({
      _sum: { fetched: true },
      where: { kind: { in: PAID }, started_at: { gte: since } },
    });
    return budgetLeft({
      cap: monthlyJobCap(),
      margin: safetyMargin(),
      fetchedThisCycle: sum._sum.fetched ?? 0,
      quota: this.quota,
      now,
    });
  }

  // Keeps the quota headers of every response, in memory and in the database.
  // Their "remaining" lags a few seconds behind, so within a run it is never allowed to
  // sit above what we know we just spent. `fresh` = take the headers as they are.
  private async note(u: Usage, spent = 0, fresh = false) {
    const prev = this.quota;
    const billing = u.nextBillingDate ?? prev?.nextBillingDate ?? null;
    const ours =
      !fresh && prev?.jobsRemaining != null && billing === prev.nextBillingDate
        ? prev.jobsRemaining - spent
        : null;
    const jobsRemaining =
      u.jobsRemaining === null
        ? ours
        : ours === null
          ? u.jobsRemaining
          : Math.min(u.jobsRemaining, ours);
    this.quota = {
      jobsThisRequest: u.jobsThisRequest,
      jobsRemaining,
      jobsLimit: u.jobsLimit ?? prev?.jobsLimit ?? null,
      requestsRemaining: u.requestsRemaining ?? prev?.requestsRemaining ?? null,
      requestsLimit: u.requestsLimit ?? prev?.requestsLimit ?? null,
      nextBillingDate: billing,
    };
    const usage = { ...this.quota, at: new Date().toISOString() };
    await this.prisma.ingestState.upsert({
      where: { key: 'usage' },
      create: { key: 'usage', usage },
      update: { usage },
    });
  }

  private async storedUsage(): Promise<StoredUsage | null> {
    const row = await this.prisma.ingestState.findUnique({
      where: { key: 'usage' },
    });
    return (row?.usage as StoredUsage | null) ?? null;
  }

  // -------------------------------------------------------- state and the lock

  private lastRun(kind: Kind, p: Pull, status?: Status) {
    return this.prisma.ingestRun.findFirst({
      where: { kind, pull: p.key, feed: p.feed, ...(status ? { status } : {}) },
      orderBy: { started_at: 'desc' },
    });
  }

  // Where the nightly starts: the watermark, or the end of the last DONE nightly slice when
  // a crash lost that slice's watermark write (so the slice is not paid for again).
  private async nightlyMark(p: Pull) {
    const mark = await this.watermark(p);
    if (!mark) return null;
    const done = await this.lastRun(Kind.NIGHTLY, p, Status.DONE);
    const to = later(mark, done?.window_to ?? null);
    if (to > mark) await this.raiseWatermark(p, to);
    return to;
  }

  private async watermark(p: Pull) {
    const row = await this.prisma.ingestState.findUnique({
      where: { key: stateKey(p) },
    });
    return row?.watermark ?? null;
  }

  // A watermark only ever moves forward.
  private async raiseWatermark(p: Pull, to: Date) {
    const now = await this.watermark(p);
    if (now && now >= to) return;
    await this.prisma.ingestState.upsert({
      where: { key: stateKey(p) },
      create: { key: stateKey(p), watermark: to },
      update: { watermark: to },
    });
  }

  // The lease: one row, taken when free or past its time. The unique key makes the
  // create fail when another server got there first.
  private async takeLock() {
    const now = new Date();
    const data = {
      holder: (this.holder = randomUUID()),
      expires_at: new Date(now.getTime() + LEASE_MS),
    };
    const taken = await this.prisma.ingestLock.updateMany({
      where: { key: LOCK_KEY, expires_at: { lt: now } },
      data,
    });
    if (taken.count) return true;
    try {
      await this.prisma.ingestLock.create({ data: { key: LOCK_KEY, ...data } });
      return true;
    } catch {
      return false;
    }
  }

  private async renewLock() {
    const res = await this.prisma.ingestLock.updateMany({
      where: { key: LOCK_KEY, holder: this.holder },
      data: { expires_at: new Date(Date.now() + LEASE_MS) },
    });
    if (!res.count) throw new Stop('the ingest lock was taken by another run');
  }

  // Everything a run needs around it: the flag, one run at a time, fresh quota numbers.
  private async guarded(
    what: string,
    work: () => Promise<void>,
  ): Promise<IngestOutcome> {
    if (ingestMode() === 'off') {
      this.logger.warn(`${what} refused: FANTASTIC_INGEST is off`);
      return 'off';
    }
    if (this.running) return 'busy';
    this.running = true;
    try {
      if (!(await this.takeLock())) return 'locked'; // another server is working
      try {
        // We hold the lock, so a run still marked RUNNING died with its process.
        await this.prisma.ingestRun.updateMany({
          where: { status: Status.RUNNING },
          data: {
            status: Status.FAILED,
            error: 'interrupted',
            finished_at: new Date(),
          },
        });
        // One free request before any paid one: how much of the plan is really left
        // (other code and other machines use the same key). If it fails, nothing is spent.
        const { usage } = await expiredIds('ATS', '1h');
        this.quota = await this.storedUsage();
        await this.note(usage, 0, true);
        await work();
        this.logger.log(`${what} finished`);
        return 'done';
      } finally {
        await this.prisma.ingestLock
          .deleteMany({ where: { key: LOCK_KEY, holder: this.holder } })
          .catch(() => undefined);
      }
    } catch (e) {
      this.logger.error(`${what} stopped: ${(e as Error).message}`);
      return 'failed';
    } finally {
      this.running = false;
    }
  }

  // One IngestRun row around one piece of work, kept current page by page (`save`),
  // closed as DONE, CAPPED or FAILED whatever happens.
  private async withRun(
    data: Prisma.IngestRunUncheckedCreateInput,
    work: (c: Counters, save: () => Promise<void>) => Promise<End>,
  ): Promise<Counters & { end: End }> {
    const run = await this.prisma.ingestRun.create({ data });
    const c: Counters = {
      requests: 0,
      fetched: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      expired: 0,
      cursor: data.cursor ?? null,
    };
    const write = (more: Prisma.IngestRunUpdateInput = {}) =>
      this.prisma.ingestRun.update({
        where: { id: run.id },
        data: { ...c, ...more },
      });
    let end: End = 'failed';
    let error: string | null = null;
    let stop: Error | null = null;
    try {
      end = await work(c, async () => {
        await write();
        await this.renewLock();
      });
      if (end === 'budget') error = 'the monthly budget is used up';
      if (end === 'cap') error = 'reached its ceiling for this run';
    } catch (e) {
      error = (e as Error).message;
      if (
        e instanceof Stop ||
        (e instanceof FantasticError && e.quotaExhausted)
      )
        stop = e;
    }
    const paid = PAID.includes(run.kind);
    if (end !== 'done')
      this.logger.warn(
        `${run.kind} ${run.pull}:${run.feed} ${end}: ${error} (fetched ${c.fetched})`,
      );
    await write({
      status:
        end === 'done'
          ? Status.DONE
          : end === 'failed'
            ? Status.FAILED
            : Status.CAPPED,
      error,
      finished_at: new Date(),
    });
    if (paid && c.fetched > 0)
      recordUsage({
        feature: 'discovery.ingest',
        cost_usd: c.fetched * JOB_USD,
        meta: { pull: run.pull, feed: run.feed, kind: run.kind },
      });
    if (stop) throw stop;
    return { ...c, end };
  }

  // -------------------------------------------------------- preview and status

  /**
   * What each enabled pull would cost, from the count endpoints: no job credits, two
   * requests a pull. `open` = open now (the backfill size), `monthly` = entered in the last
   * 31 days (the monthly intake).
   */
  async preview() {
    const pulls = PULLS.filter((p) => p.enabled);
    const count = async (p: Pull, time_frame: string) => {
      try {
        const { data, usage } = await countJobs(p.feed, {
          ...p.params,
          time_frame,
          ...(p.feed === 'JB'
            ? { source: 'linkedin', exclude_ats_duplicate: 'true' }
            : {}),
        });
        await this.note(usage, 0, true);
        return data;
      } catch (e) {
        return (e as Error).message;
      }
    };
    const rows: {
      pull: string;
      feed: Feed;
      leftover: boolean;
      open: number | string;
      monthly: number | string;
    }[] = [];
    // The count endpoint is slow; a few at a time.
    for (let i = 0; i < pulls.length; i += 4)
      rows.push(
        ...(await Promise.all(
          pulls.slice(i, i + 4).map(async (p) => ({
            pull: p.key,
            feed: p.feed,
            leftover: !!p.leftover,
            open: await count(p, '6m'),
            monthly: await count(p, '1m'),
          })),
        )),
      );
    const sum = (leftover: boolean, k: 'open' | 'monthly') =>
      rows
        .filter((r) => r.leftover === leftover)
        .reduce((s, r) => s + (typeof r[k] === 'number' ? r[k] : 0), 0);
    return {
      rows,
      totals: {
        guaranteed: {
          open: sum(false, 'open'),
          monthly: sum(false, 'monthly'),
        },
        leftover: { open: sum(true, 'open'), monthly: sum(true, 'monthly') },
        errors: rows.filter(
          (r) => typeof r.open !== 'number' || typeof r.monthly !== 'number',
        ).length,
      },
      monthlyCap: monthlyJobCap(),
      usage: this.quota,
    };
  }

  /** Where the engine stands. Reads our database only. */
  async status() {
    const now = new Date();
    const usage = await this.storedUsage();
    const billing = parseUtc(usage?.nextBillingDate);
    const since = cycleStart(billing, now);
    const weekAgo = new Date(now.getTime() - 7 * DAY);
    const [sum, week, lock, runs, states, counts] = await Promise.all([
      this.prisma.ingestRun.aggregate({
        _sum: { fetched: true },
        where: { kind: { in: PAID }, started_at: { gte: since } },
      }),
      this.prisma.ingestRun.aggregate({
        _sum: { fetched: true },
        where: { kind: Kind.NIGHTLY, started_at: { gte: weekAgo } },
      }),
      this.prisma.ingestLock.findUnique({ where: { key: LOCK_KEY } }),
      this.prisma.ingestRun.findMany({
        orderBy: { started_at: 'desc' },
        take: 30,
      }),
      this.prisma.ingestState.findMany(),
      Promise.all(
        (['ATS', 'JB'] as const).map(async (feed) => ({
          feed,
          open: await this.prisma.job.count({ where: { feed, ...OPEN } }),
          expired: await this.prisma.job.count({ where: { feed, ...EXPIRED } }),
        })),
      ),
    ]);
    const fetchedThisCycle = sum._sum.fetched ?? 0;
    const backfills = await Promise.all(
      guaranteedPulls().map(async (p) => {
        const last: IngestRun | null = await this.lastRun(Kind.BACKFILL, p);
        return {
          pull: p.key,
          feed: p.feed,
          state: last?.status ?? 'NOT_STARTED',
          cursor: last?.cursor ?? null,
          lastRunAt: last?.started_at ?? null,
          watermark:
            states.find((s) => s.key === stateKey(p))?.watermark ?? null,
        };
      }),
    );
    const settings = await costSettings(this.prisma);
    return {
      mode: ingestMode(),
      running: this.running,
      locked: !!lock && lock.expires_at > now,
      // the plan's fixed monthly price (System cost page setting, default $250): the real cost,
      // counted once; jobUsd x fetched is the value of what was pulled, inside that price
      subscriptionUsd: settings.fantasticSubscriptionUsd,
      subscriptionIsDefault: settings.defaults.includes(
        'fantasticSubscriptionUsd',
      ),
      jobUsd: JOB_USD,
      usage,
      budget: {
        left: budgetLeft({
          cap: monthlyJobCap(),
          margin: safetyMargin(),
          fetchedThisCycle,
          quota: usage,
          now,
        }),
        monthlyCap: monthlyJobCap(),
        safetyMargin: safetyMargin(),
        fetchedThisCycle,
        perNight: Math.round((week._sum.fetched ?? 0) / 7),
      },
      cycle: { start: since, end: cycleEnd(billing, now) },
      backfills,
      jobs: counts,
      runs,
    };
  }
}

const EMBED_FIELDS = {
  id: true,
  title: true,
  company: true,
  description: true,
} as const;
type Embeddable = {
  id: string;
  title: string;
  company: string;
  description: string | null;
};
