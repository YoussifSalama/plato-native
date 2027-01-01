import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { JobAlert, Prisma } from '@prisma/client';
import { shownJobsWhere } from '../discovery/adapters/local-index.adapter';
import { companySpellings } from '../discovery/company-spellings';
import { DiscoveryService } from '../discovery/discovery.service';
import { FIT_JOB_SELECT, fitOf, seekerFitFacts } from '../discovery/fit-facts';
import { OccupationService } from '../occupation/occupation.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  JobLike,
  Place,
  matchesAlert,
  placeOk,
  withinLimits,
} from './alert-rules';
import { Work, sameOccupation, wantedWork } from './seeker-work';
import { SERVED_COUNTRIES } from '../discovery/countries';
import { job } from '../health/jobs';

const EVERY_MS = 15 * 60_000;
// Each scan looks at the jobs the index got in the last few days at the followed companies, so a job whose
// occupation was linked after it arrived (OccupationService, every 10 minutes) is still taken; a job held once
// is never held again. A new follow starts with the same days, so its first digest isn't empty.
export const RECENT_DAYS = 3;
const DAY = 86_400_000;
const OPEN: Prisma.JobWhereInput = {
  OR: [{ expired_at: null }, { expired_at: { isSet: false } }],
};
const JOB_FIELDS = {
  ...FIT_JOB_SELECT,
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
  occupation: true,
} as const;

/** What one seeker's alerts send: their occupations, their place, and their match % for a job. */
export interface SeekerWork extends Work {
  place: Place | null;
  fit: (job: JobLike) => number | null;
}

// Followed companies send the seeker's own work (owner, 22 Dec): of the company's new jobs, those of the
// occupation they look for, in their place, with their match %. Matches are held for the digest; nothing is
// sent from here. Seekers never see whose search found a job: a match only records the job.
@Injectable()
export class AlertMatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlertMatcherService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly discovery?: DiscoveryService,
    @Optional() private readonly occupations?: OccupationService,
  ) {}

  onModuleInit() {
    if (process.env.INSIGHTS_JOBS === 'off') return;
    const run = job('alert-matcher', EVERY_MS, () => this.scan());
    const first = setTimeout(run, 60_000);
    const loop = setInterval(run, EVERY_MS);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  onModuleDestroy() {
    this.timers.forEach(clearTimeout);
  }

  /** Every followed company's recent jobs, against every follow. Returns how many matches were held. */
  async scan(now = new Date()) {
    if (this.running) return 0;
    this.running = true;
    try {
      const held = await this.hold(await this.activeAlerts(), now);
      if (held) this.logger.log(`Job alerts: held ${held} new match(es)`);
      return held;
    } finally {
      this.running = false;
    }
  }

  /** A new follow: its company's last few days. */
  seed(alert: JobAlert, now = new Date()) {
    return this.hold([alert], now);
  }

  /**
   * One seeker's work: the occupations of what they look for (seeker-work.ts), the places and work style they
   * asked for (none, or willing to move: anywhere) and the match % (module 2). Null: no title to go on.
   */
  protected async workOf(jobSeekerId: string): Promise<SeekerWork | null> {
    if (!this.discovery || !this.occupations) return null;
    const snapshot = await this.discovery.snapshotFor(jobSeekerId);
    const work = await wantedWork(this.occupations, snapshot);
    if (!work.codes.length) return null;
    const past = await this.occupations.knownCodes(
      snapshot.experiences.map((e) => e.title).filter(Boolean),
    );
    const seeker = await seekerFitFacts(
      this.prisma,
      jobSeekerId,
      snapshot,
      [],
      {
        searched: work.codes,
        past,
      },
    );
    const remoteOnly =
      snapshot.workSetup.length > 0 &&
      snapshot.workSetup.every((w) => w === 'remote');
    const location =
      snapshot.preferredLocations.join(', ') || snapshot.residenceCountry;
    const place =
      snapshot.willingToRelocate || (!remoteOnly && !location)
        ? null
        : { location: remoteOnly ? null : location, remote_only: remoteOnly };
    return {
      ...work,
      place,
      fit: (job) =>
        fitOf(seeker, job as unknown as Parameters<typeof fitOf>[1]).score,
    };
  }

  // Follows that count: companies, not paused, within the seeker's plan after a downgrade.
  private async activeAlerts(): Promise<JobAlert[]> {
    const alerts = await this.prisma.jobAlert.findMany({
      where: { paused: false, kind: 'COMPANY' },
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

  private async hold(alerts: JobAlert[], now: Date) {
    const names = [
      ...new Set(
        alerts
          .filter((a) => a.kind === 'COMPANY' && !a.paused && a.company)
          .map((a) => a.company!),
      ),
    ];
    if (!names.length) return 0;
    // Narrowed in the database to the companies' spellings and to jobs whose occupation is known; matchesAlert
    // applies the exact company rule.
    const jobs = (await this.prisma.job.findMany({
      where: {
        AND: [
          { created_at: { gte: new Date(now.getTime() - RECENT_DAYS * DAY) } },
          { company: { in: await companySpellings(this.prisma, names) } },
          { occupation: { gt: '' } },
          { country_codes: { hasSome: SERVED_COUNTRIES } },
          OPEN,
          shownJobsWhere(),
        ],
      },
      orderBy: { created_at: 'desc' },
      take: 20_000,
      select: JOB_FIELDS,
    })) as unknown as JobLike[];
    if (!jobs.length) return 0;
    const seekers = [...new Set(alerts.map((a) => a.job_seeker_id))];
    // Held before (sent, dropped or waiting): left as it is, never twice.
    const before = await this.prisma.alertMatch.findMany({
      where: {
        job_seeker_id: { in: seekers },
        job_id: { in: jobs.map((j) => j.id) },
      },
      select: { job_seeker_id: true, job_id: true },
    });
    const taken = new Set(before.map((m) => `${m.job_seeker_id}|${m.job_id}`));
    const works = new Map<string, Promise<SeekerWork | null>>();
    const workOf = (id: string) => {
      if (!works.has(id))
        works.set(
          id,
          this.workOf(id).catch((err) => {
            this.logger.warn(`Alert work for ${id}: ${String(err)}`);
            return null;
          }),
        );
      return works.get(id)!;
    };
    let held = 0;
    for (const alert of alerts) {
      const mine = jobs.filter(
        (j) =>
          !taken.has(`${alert.job_seeker_id}|${j.id}`) &&
          matchesAlert(alert, j),
      );
      if (!mine.length) continue;
      const work = await workOf(alert.job_seeker_id);
      if (!work) continue;
      for (const job of mine) {
        if (!sameOccupation(work, job)) continue;
        if (!placeOk(work.place, job)) continue;
        // One match per seeker per job, even when two of their follows fit.
        taken.add(`${alert.job_seeker_id}|${job.id}`);
        try {
          await this.prisma.alertMatch.create({
            data: {
              job_seeker_id: alert.job_seeker_id,
              alert_id: alert.id,
              job_id: job.id,
              fit_score: work.fit(job),
              digest_id: null,
              sent_at: null,
              dropped: null,
            },
          });
          held++;
        } catch (err) {
          // Another scan held it a moment ago (unique per seeker and job).
          this.logger.warn(`Alert match ${alert.id}/${job.id}: ${String(err)}`);
        }
      }
    }
    return held;
  }
}
