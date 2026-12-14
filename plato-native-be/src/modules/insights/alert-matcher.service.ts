import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { SemanticService } from '../semantic/semantic.service';
import { JobAlert, Prisma } from '@prisma/client';
import { shownJobsWhere } from '../discovery/adapters/local-index.adapter';
import { PrismaService } from '../prisma/prisma.service';
import { JobLike, matchesAlert, withinLimits } from './alert-rules';
import { companySpellings } from '../discovery/company-spellings';
import { titleWhere } from '../discovery/match-text';

const CURSOR = 'alert-matcher';
const EVERY_MS = 15 * 60_000;
const BATCH = 500;
// A new alert starts with what the index found in the last few days, so the
// first digest isn't empty.
const SEED_DAYS = 3;
// Rows newer than this are left for the next scan: a row is stamped before it is written, so one stamped a
// moment ago may still be on its way, and the cursor must not pass it.
const SETTLE_MS = 60_000;

// The jobs alerts may send: the ones a search shows (shownJobsWhere).
const sharedJobs = shownJobsWhere;
const OPEN: Prisma.JobWhereInput = {
  OR: [{ expired_at: null }, { expired_at: { isSet: false } }],
};

const JOB_FIELDS = {
  id: true,
  source: true,
  title: true,
  company: true,
  location: true,
  remote_type: true,
  posted_at: true,
  created_at: true,
  expired_at: true,
  checked_at: true,
  feed: true,
  country_codes: true,
  cities: true,
  remote_locations: true,
  location_requirements: true,
} as const;

// Walks jobs as they enter the job index (the ingest engine; outside sites only with
// SEARCH_OUTSIDE_SOURCES=on). Every job is matched once against every alert.
// Matches are held for the digest; nothing is sent from here.
// Seekers never see whose search found a job: a match only records the job.
@Injectable()
export class AlertMatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlertMatcherService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly semantic?: SemanticService,
  ) {}

  /**
   * Role alerts whose words miss a job that is the same work ("Frontend Engineer" vs "React
   * Developer"): alert id → the jobs it fits by meaning. Empty with the vector store off.
   * Plan: docs/rag/04-alerts.md.
   */
  private async byMeaning(alerts: JobAlert[], jobs: JobLike[]) {
    const out = new Map<string, Set<string>>();
    const roles = alerts.filter((a) => a.kind === 'FIELD' && a.title?.trim());
    if (!this.semantic?.enabled || !roles.length || !jobs.length) return out;
    const ids = jobs.map((j) => j.id);
    // Jobs a search did not embed yet (the company crawler's): embedded from their full text.
    await this.semantic.ensureJobs(
      await this.prisma.job.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true, company: true, description: true },
      }),
    );
    const min = Number(process.env.ALERT_MIN_SIM ?? 0.45);
    const byTitle = new Map<string, Set<string>>();
    for (const a of roles) {
      const t = a.title!.trim().toLowerCase();
      if (!byTitle.has(t)) {
        const sims = await this.semantic.similarity(t, ids);
        byTitle.set(
          t,
          new Set([...sims].filter(([, s]) => s >= min).map(([id]) => id)),
        );
      }
      out.set(a.id, byTitle.get(t)!);
    }
    return out;
  }

  onModuleInit() {
    if (process.env.INSIGHTS_JOBS === 'off') return;
    const first = setTimeout(() => void this.scan(), 60_000);
    const loop = setInterval(() => void this.scan(), EVERY_MS);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  onModuleDestroy() {
    this.timers.forEach(clearTimeout);
  }

  /**
   * Match every job added since the last scan. Returns how many matches were held.
   * The ingest stores thousands of rows a minute and many share one created_at, so the walk is by
   * (created_at, id): a page that ends inside a run of equal timestamps carries on from the last id, and no
   * row is skipped. Holding a match twice is harmless (the upsert leaves an existing match as it is).
   */
  async scan(now = new Date()) {
    if (this.running) return 0;
    this.running = true;
    try {
      const cursor = await this.prisma.insightsCursor.findUnique({
        where: { key: CURSOR },
      });
      // First run ever: start from yesterday, not the whole history.
      let since = cursor?.at ?? new Date(now.getTime() - 86_400_000);
      // The last id done at `since` (null = every row at `since` is done).
      let lastId: string | null = cursor?.last_id ?? null;
      const until = new Date(now.getTime() - SETTLE_MS);
      const alerts = await this.activeAlerts();
      let held = 0;
      for (;;) {
        const jobs = await this.prisma.job.findMany({
          where: {
            AND: [
              {
                OR: [
                  { created_at: { gt: since, lte: until } },
                  ...(lastId
                    ? [{ created_at: since, id: { gt: lastId } }]
                    : []),
                ],
              },
              OPEN,
              sharedJobs(),
            ],
          },
          orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
          take: BATCH,
          select: JOB_FIELDS,
        });
        if (!jobs.length) break;
        if (alerts.length) held += await this.hold(alerts, jobs);
        const last = jobs[jobs.length - 1];
        since = last.created_at;
        lastId = last.id;
        await this.prisma.insightsCursor.upsert({
          where: { key: CURSOR },
          create: { key: CURSOR, at: since, last_id: lastId },
          update: { at: since, last_id: lastId },
        });
        if (jobs.length < BATCH) break;
      }
      if (held) this.logger.log(`Job alerts: held ${held} new match(es)`);
      return held;
    } finally {
      this.running = false;
    }
  }

  /** A new alert: look back over the last few days of the index. */
  async seed(alert: JobAlert, now = new Date()) {
    const recent: Prisma.JobWhereInput[] = [
      { created_at: { gte: new Date(now.getTime() - SEED_DAYS * 86_400_000) } },
      OPEN,
      sharedJobs(),
    ];
    const read = (narrow: Prisma.JobWhereInput[], take: number) =>
      this.prisma.job.findMany({
        where: { AND: [...recent, ...narrow] },
        orderBy: { created_at: 'desc' },
        take,
        select: JOB_FIELDS,
      });
    // Narrowed in the database to the company's spellings or the role's title words, so a busy index (the
    // ingest adds thousands of jobs a day) still seeds in full; matchesAlert applies the exact rules.
    if (alert.kind === 'COMPANY')
      return this.hold(
        [alert],
        alert.company
          ? await read(
              [
                {
                  company: {
                    in: await companySpellings(this.prisma, [alert.company]),
                  },
                },
              ],
              5000,
            )
          : [],
      );
    // A role: its title words, plus the newest jobs for the ones that match by meaning only.
    const [byWords, newest] = await Promise.all([
      read(titleWhere(alert.title ?? undefined), 5000),
      read([], 1000),
    ]);
    const seen = new Set(byWords.map((j) => j.id));
    return this.hold(
      [alert],
      [...byWords, ...newest.filter((j) => !seen.has(j.id))],
    );
  }

  // Alerts that count: not paused, and within the seeker's plan after a downgrade.
  private async activeAlerts(): Promise<JobAlert[]> {
    const alerts = await this.prisma.jobAlert.findMany({
      where: { paused: false },
    });
    if (!alerts.length) return [];
    const seekers = [...new Set(alerts.map((a) => a.job_seeker_id))];
    const people = await this.prisma.jobSeeker.findMany({
      where: { id: { in: seekers } },
      select: { id: true, user_id: true },
    });
    const accounts = await this.prisma.creditAccount.findMany({
      where: { user_id: { in: people.map((p) => p.user_id) } },
      select: { user_id: true, plan: true },
    });
    const planOf = new Map(
      people.map((p) => [
        p.id,
        accounts.find((a) => a.user_id === p.user_id)?.plan ?? 'free',
      ]),
    );
    return seekers.flatMap((s) =>
      withinLimits(
        alerts.filter((a) => a.job_seeker_id === s),
        planOf.get(s) ?? 'free',
      ),
    );
  }

  private async hold(alerts: JobAlert[], jobs: JobLike[]) {
    let held = 0;
    const meaning = await this.byMeaning(alerts, jobs).catch(
      () => new Map<string, Set<string>>(),
    );
    for (const job of jobs) {
      // One match per seeker per job, even when two of their alerts fit.
      const taken = new Set<string>();
      for (const alert of alerts) {
        if (
          taken.has(alert.job_seeker_id) ||
          !(
            matchesAlert(alert, job) ||
            (!!meaning.get(alert.id)?.has(job.id) &&
              matchesAlert(alert, job, true))
          )
        )
          continue;
        taken.add(alert.job_seeker_id);
        try {
          // Already held or sent before: leave it as it is, never twice.
          await this.prisma.alertMatch.upsert({
            where: {
              job_seeker_id_job_id: {
                job_seeker_id: alert.job_seeker_id,
                job_id: job.id,
              },
            },
            create: {
              job_seeker_id: alert.job_seeker_id,
              alert_id: alert.id,
              job_id: job.id,
              digest_id: null,
              sent_at: null,
              dropped: null,
            },
            update: {},
          });
          held++;
        } catch (err) {
          this.logger.warn(`Alert match ${alert.id}/${job.id}: ${String(err)}`);
        }
      }
    }
    return held;
  }
}
