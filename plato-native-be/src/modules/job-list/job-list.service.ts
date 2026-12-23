import { Injectable, Optional } from '@nestjs/common';
import {
  DiscoveryService,
  type MatchFilters,
} from '../discovery/discovery.service';
import { Prisma } from '@prisma/client';
import { companySpellings } from '../discovery/company-spellings';
import { INDEX_FEEDS } from '../discovery/adapters/local-index.adapter';
import { JobFreshnessService } from '../discovery/job-freshness.service';
import { textWhere } from '../discovery/match-text';
import { CADENCE_DAYS } from '../insights/alert-rules';
import { occupationWhere, wantedWork } from '../insights/seeker-work';
import { OccupationService } from '../occupation/occupation.service';
import { PrismaService } from '../prisma/prisma.service';
import { SERVED_COUNTRIES } from '../discovery/countries';
import { MatchingService } from '../discovery/matching.service';
import { buildJobSeekerSnapshot } from '../discovery/job-seeker-snapshot';
import { JobSeekerPreferenceService } from '../user/job-seeker-preference.service';
import { boardWhere, type ListFilters } from './job-list.filters';

export type ListQuery = Omit<
  MatchFilters,
  'runIds' | 'tab' | 'jobWhere' | 'discoveredSince'
> & {
  skip?: number;
  take?: number;
  threadId?: string;
  tab?: 'discover' | 'saved' | 'following';
  // Following tab only: one follow (a card's "N new jobs →" on the Following page) and where its "new" starts.
  alertId?: string;
  since?: Date;
} & ListFilters;

// The Jobs page list (board 2b): the discovered-jobs list plus the board's multi-value filters and the
// Following tab (matches at companies the seeker follows). Every filter is a database condition
// (job-list.filters.ts boardWhere), so getMatches pages over all of the seeker's matches.
@Injectable()
export class JobListService {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly prisma: PrismaService,
    private readonly freshness: JobFreshnessService,
    @Optional() private readonly occupations?: OccupationService,
    @Optional() private readonly matching?: MatchingService,
    @Optional() private readonly preferences?: JobSeekerPreferenceService,
  ) {}

  /** "Why this match" for one of the seeker's jobs (MatchingService.explainFit); null when it is not theirs. */
  async why(jobSeekerId: string, jobId: string) {
    if (!this.matching || !this.preferences) return null;
    const snapshot = await buildJobSeekerSnapshot(
      this.prisma,
      this.preferences,
      jobSeekerId,
    );
    return this.matching.explainFit(jobSeekerId, snapshot, jobId);
  }

  /** Which of the jobs on screen have closed (job-freshness.service.ts checkSeen). */
  check(jobSeekerId: string, ids: string[]) {
    return this.freshness.checkSeen(jobSeekerId, ids);
  }

  /** The list page, each job marked when it is old and nobody has checked it ("may be closed"). */
  async list(jobSeekerId: string, query: ListQuery) {
    const page = await this.page(jobSeekerId, query);
    const old = await this.freshness.mayBeClosed(page.items.map((m) => m.job));
    return {
      ...page,
      items: page.items.map((m) => ({
        ...m,
        job: { ...m.job, maybe_closed: old.has(m.job.id) },
      })),
    };
  }

  private async page(jobSeekerId: string, query: ListQuery) {
    const {
      skip = 0,
      take = 20,
      threadId,
      tab = 'discover',
      places,
      styles,
      levels,
      jobTypes,
      easyApply,
      alertId,
      since,
      ...base
    } = query;
    const board = boardWhere({ places, styles, levels, jobTypes, easyApply });
    // Following: the seeker's own work at the companies they follow (what their alerts send),
    // ranked by a search of theirs or not. It spans every search, like Saved.
    if (tab === 'following') {
      const where = await this.followingWhere(jobSeekerId, alertId, since);
      if (!where) return { total: 0, items: [] };
      return this.discovery.listJobsAsMatches(
        jobSeekerId,
        {
          AND: [
            where,
            ...board,
            ...textWhere(base.q),
            ...(base.postedWithinDays
              ? [
                  {
                    posted_at: {
                      gte: new Date(Date.now() - base.postedWithinDays * 864e5),
                    },
                  },
                ]
              : []),
          ],
        },
        { skip, take, acceptsCountry: base.acceptsCountry },
      );
    }
    const runIds = threadId
      ? await this.discovery.runIdsForThread(jobSeekerId, threadId)
      : undefined;
    // A search that is not the seeker's (or deleted, or never run) has no jobs; an empty run list must not
    // fall through to "every search" (matchWhere reads an empty list as no search picked).
    if (runIds && !runIds.length) return { total: 0, items: [] };
    const filters: MatchFilters = {
      ...base,
      tab,
      runIds,
      jobWhere: board,
      withClosed: !!runIds || tab === 'saved',
    };
    return this.discovery.getMatches(jobSeekerId, { skip, take, filters });
  }

  // The Following tab's count, and how many of those are new since the last alert went out ("Following · 4 new"):
  // the same "new" as the Following page's cards.
  async followingCounts(jobSeekerId: string) {
    const where = await this.followingWhere(jobSeekerId);
    if (!where) return { total: 0, new: 0 };
    const settings = await this.prisma.alertSettings.findUnique({
      where: { job_seeker_id: jobSeekerId },
      select: { cadence: true, last_digest_at: true },
    });
    const since =
      settings?.last_digest_at ??
      new Date(
        Date.now() - CADENCE_DAYS[settings?.cadence ?? 'EVERY_3_DAYS'] * 864e5,
      );
    const [total, fresh] = await Promise.all([
      this.prisma.job.count({ where }),
      this.prisma.job.count({
        where: { AND: [where, { created_at: { gte: since } }] },
      }),
    ]);
    return { total, new: fresh };
  }

  /**
   * Home's "Companies you follow are hiring" (board 2a): the newest open roles of the seeker's own work at the
   * companies they follow, with the same rules as the Following tab.
   * `companies` = how many companies they follow, so Home can tell "follow some" from "none hiring right now".
   */
  async followedCompanyJobs(jobSeekerId: string, take = 3) {
    const [where, companies] = await Promise.all([
      this.followingWhere(jobSeekerId),
      this.prisma.jobAlert.count({
        where: { job_seeker_id: jobSeekerId, kind: 'COMPANY' },
      }),
    ]);
    if (!where) return { companies, total: 0, items: [] };
    const page = await this.discovery.listJobsAsMatches(jobSeekerId, where, {
      take,
    });
    return { companies, ...page };
  }

  /**
   * Open index jobs from the companies the seeker follows (or from one follow), every spelling of each, and only
   * their own work (seeker-work.ts): what their alerts send. The Following page counts with the same rules.
   */
  private async followingWhere(
    jobSeekerId: string,
    alertId?: string,
    since?: Date,
  ): Promise<Prisma.JobWhereInput | null> {
    const alerts = await this.prisma.jobAlert.findMany({
      where: {
        job_seeker_id: jobSeekerId,
        kind: 'COMPANY',
        ...(alertId && { id: alertId }),
      },
    });
    const names = alerts.filter((a) => a.company).map((a) => a.company!);
    if (!names.length) return null;
    const [spellings, work] = await Promise.all([
      companySpellings(this.prisma, names),
      wantedWork(
        this.occupations,
        await this.discovery.snapshotFor(jobSeekerId),
      ).catch(() => ({ codes: [] as string[], names: [] as string[] })),
    ]);
    if (!spellings.length || !work.codes.length) return null;
    return {
      AND: [
        { feed: { in: INDEX_FEEDS } },
        { OR: [{ expired_at: null }, { expired_at: { isSet: false } }] },
        { company: { in: spellings } },
        { country_codes: { hasSome: SERVED_COUNTRIES } },
        occupationWhere(work),
        ...(since ? [{ created_at: { gte: since } }] : []),
      ],
    };
  }
}
