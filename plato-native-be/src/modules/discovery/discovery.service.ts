import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  ChatRole,
  DiscoveryRun,
  JobRemoteType,
  Prisma,
  JobApplicationStatus,
  JobSource,
} from '@prisma/client';
import { effectiveApplySource } from '../apply/ats-detect';
import {
  matchReasons,
  seekerReferenceScore,
  seekerTerms,
} from './match-reasons';
import { PrismaService } from '../prisma/prisma.service';
import { JobSeekerPreferenceService } from '../user/job-seeker-preference.service';
import { AtsAggregatorAdapter } from './adapters/ats-aggregator.adapter';
import { LinkedInAdapter } from './adapters/linkedin.adapter';
import { BoardsAdapter } from './adapters/boards.adapter';
import { OpenFeedsAdapter } from './adapters/open-feeds.adapter';
import { DiscoveryQuery, NormalizedJob } from './adapters/types';
import { workModeOf } from './work-mode';
import {
  allSourcesFailed,
  applyAtsResult,
  applyBoardsResult,
  applyFeedsResult,
  applyIndexResult,
  applyLinkedInResult,
  fantasticProgress,
  fitsSearch,
  searchMiss,
  initialProgress,
  markTokenSkips,
  matchLabel,
  postedCutoff,
  remainingBudget,
  RUN_TARGET,
  RunProgress,
  sourceKey,
  SourceKey,
  toMatchPercent,
} from './discovery-run.helpers';
import { searchRun, SearchRunContext } from './apify.service';
import { BOARDS } from './adapters/boards.adapter';
import { indexFilter, LocalIndexAdapter } from './adapters/local-index.adapter';
import { PublicBoardsAdapter } from './adapters/public-boards.adapter';
import {
  buildJobSeekerSnapshot,
  withCv,
  residenceOf,
  type JobSeekerSnapshot,
} from './job-seeker-snapshot';
import { MatchingService, seekerText } from './matching.service';
import { fantasticEnabled, loadFantastic } from './adapters/fantastic-jobs';
import { textWhere, titleHas, titleWhere } from './match-text';
import { rerankRun } from './rerank';
import { dedupeRun } from './dedupe-semantic';
import { SemanticService } from '../semantic/semantic.service';
import { applyHistory } from '../extension/apply-history';
import { buildDiscoveryQuery } from './query-builder';
import { DiscoveryQueryOverrides, mergeDiscoveryQuery } from './query-merge';
import { RunProgressBus } from './run-progress.bus';
import { NotificationsBus } from '../notifications/notifications.bus';
import { resolvePlaces } from './country-resolver';
import {
  countryName,
  countryNamesOf,
  marketScale,
  resolveCountry,
} from './countries';
import { excludesCountry } from '../apply/eligibility';
import { companyDomain, companyMark, normalizeCompany } from './company';
import { jobEligibility } from './job-eligibility';
import { previewSearch, type PreviewInput } from './search-preview';
import { checkSearchFit, type SearchDraft } from './search-fit';
import { reviewSearch } from './search-review';
import type { CvAnalysis } from '../profile-extraction/cv-analysis.service';
import { parseSearchSentence } from './search-sentence';
import { recordUsage, withDiscoveryRun } from '../usage/usage';
import { CreditsService } from '../credits/credits.service';
import { affordableResults } from '../credits/credit-prices';
import { employmentOf, isBlueCollar, professionOf } from './classify';
import { dedupeJobs, dedupeKey } from './dedupe';
import { mergeTitles, planTitles } from './title-planner';
import { roleKey } from '../apply/eligibility';
import { runNotification } from '../notifications/notification-factory';
import {
  crossFacets,
  jobTypeWhere,
  levelOf,
  levelWhere,
  locationFacetValues,
  locationLabel,
  locationWhere,
  type JobTypeKey,
  type LevelKey,
} from './match-facets';

// hidden: jobs the seeker marked "not interested" (the Jobs page's Hidden tab).
export type MatchTab =
  'discover' | 'saved' | 'applied' | 'recommended' | 'hidden';
export type MatchSort = 'best' | 'newest' | 'salary' | 'company';
export type MatchLevel = LevelKey;

export interface MatchFilters {
  runId?: string;
  runIds?: string[];
  tab?: MatchTab;
  sort?: MatchSort;
  q?: string;
  // One of the search's titles: only the jobs that title found (the stacked title buttons).
  title?: string;
  remoteType?: JobRemoteType;
  jobType?: JobTypeKey;
  source?: JobSource;
  location?: string;
  level?: MatchLevel;
  salaryMin?: number;
  hasSalary?: boolean;
  // Country (code or name) the seeker lives in: hide postings that only take applicants from elsewhere.
  acceptsCountry?: string;
  // Pay currency, e.g. "USD,EUR": jobs that pay in foreign currency for a seeker in Egypt.
  salaryCurrency?: string;
  // Filled in by getMatches from acceptsCountry; never set by callers.
  excludeJobIds?: string[];
  // Only postings newer than N days (the seeker's choice). Without it, any still-open posting shows.
  postedWithinDays?: number;
}

export function sortOrder(
  sort: MatchSort = 'best',
): Prisma.JobSeekerJobMatchOrderByWithRelationInput[] {
  switch (sort) {
    case 'newest':
      return [{ job: { posted_at: 'desc' } }, { match_score: 'desc' }];
    case 'salary':
      return [{ job: { salary_max: 'desc' } }, { match_score: 'desc' }];
    case 'company':
      return [{ job: { company: 'asc' } }, { match_score: 'desc' }];
    default:
      // Re-ranked jobs first, by the model's fit; the rest by keyword + meaning score.
      return [
        { ai_fit: 'desc' },
        { match_score: 'desc' },
        { discovered_at: 'desc' },
      ];
  }
}

// The source card an Apify actor fills (the ATS actor shares its cards with free endpoints: never skipped).
const LINKEDIN_ACTOR = 'curious_coder~linkedin-jobs-scraper';
const actorSources = (actor: string): SourceKey[] =>
  actor === LINKEDIN_ACTOR
    ? ['linkedin']
    : BOARDS.filter((b) => b.actorId === actor).map((b) => sourceKey(b.source));

@Injectable()
export class DiscoveryService implements OnModuleInit {
  private readonly logger = new Logger(DiscoveryService.name);

  // Runs execute in-process, so a restart orphans anything RUNNING. Fail
  // them on boot rather than leaving threads stuck in "searching".
  async onModuleInit() {
    await this.backfillMatchFields();
    const { count } = await this.prisma.discoveryRun.updateMany({
      where: { status: 'RUNNING' },
      data: {
        status: 'FAILED',
        error: 'Interrupted by a server restart — start a new search.',
        finished_at: new Date(),
      },
    });
    if (count) this.logger.warn(`Marked ${count} orphaned run(s) as FAILED`);
  }

  // Mongo documents written before a field was added simply lack the key, and
  // Prisma filters like `hidden: false` don't match a missing key. Fill the
  // defaults in once so every filter sees the same shape. Idempotent.
  private async backfillMatchFields() {
    const set = (field: string, value: boolean | null) =>
      this.prisma.$runCommandRaw({
        update: 'job_seeker_job_matches',
        updates: [
          {
            q: { [field]: { $exists: false } },
            u: { $set: { [field]: value } },
            multi: true,
          },
        ],
      }) as Promise<{ nModified?: number }>;
    const results = await Promise.all([
      set('hidden', false),
      set('saved', false),
      set('saved_at', null),
      this.prisma.$runCommandRaw({
        update: 'job_seeker_job_matches',
        updates: [
          {
            q: { discovery_run_ids: { $exists: false } },
            u: [
              {
                $set: {
                  discovery_run_ids: {
                    $cond: [
                      { $ifNull: ['$discovery_run_id', false] },
                      ['$discovery_run_id'],
                      [],
                    ],
                  },
                },
              },
            ],
            multi: true,
          },
        ],
      }) as Promise<{ nModified?: number }>,
    ]);
    const modified = results.reduce((n, r) => n + (r.nModified ?? 0), 0);
    if (modified) this.logger.log(`Backfilled ${modified} match field(s)`);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly preferenceService: JobSeekerPreferenceService,
    private readonly atsAdapter: AtsAggregatorAdapter,
    private readonly linkedinAdapter: LinkedInAdapter,
    private readonly boardsAdapter: BoardsAdapter,
    private readonly feedsAdapter: OpenFeedsAdapter,
    private readonly matchingService: MatchingService,
    private readonly bus: RunProgressBus,
    private readonly localIndex: LocalIndexAdapter,
    private readonly publicBoards: PublicBoardsAdapter,
    private readonly notifications: NotificationsBus,
    private readonly credits: CreditsService,
    @Optional() private readonly semantic?: SemanticService,
  ) {}

  // ponytail: read straight from env — DiscoveryService has no ConfigService today.
  private readonly titlePlannerModel =
    process.env.TITLE_PLANNER_MODEL ?? 'gpt-4.1-mini';

  async buildQuery(
    jobSeekerId: string,
    overrides?: DiscoveryQueryOverrides,
  ): Promise<DiscoveryQuery> {
    const snapshot = await this.snapshotFor(jobSeekerId, overrides?.cvId);
    return this.queryFromSnapshot(snapshot, overrides);
  }

  /** The seeker's search profile; with a CV picked for this search, that CV's facts in place of the profile's. */
  async snapshotFor(jobSeekerId: string, cvId?: string | null) {
    const snapshot = await buildJobSeekerSnapshot(
      this.prisma,
      this.preferenceService,
      jobSeekerId,
    );
    if (!cvId) return snapshot;
    const cv = await this.prisma.searchCv.findFirst({
      where: { id: cvId, job_seeker_id: jobSeekerId },
      select: { analysis: true },
    });
    if (!cv)
      throw new NotFoundException(
        'That CV is no longer available. Upload it again.',
      );
    return withCv(snapshot, (cv.analysis as unknown as CvAnalysis).extraction);
  }

  /** buildQuery for a profile that is not on an account yet (the public search's guest). */
  async queryFromSnapshot(
    snapshot: JobSeekerSnapshot,
    overrides?: DiscoveryQueryOverrides,
  ): Promise<DiscoveryQuery> {
    let query = mergeDiscoveryQuery(buildDiscoveryQuery(snapshot), overrides);
    if (overrides?.sentence) query = { ...query, sentence: overrides.sentence };
    // Checked after the merge: titles asked for in chat count, not only saved roles.
    if (!query.titles.length)
      throw new BadRequestException(
        'Set at least one desired job title before discovering jobs',
      );
    // Places the rules can't place ("Kitchener", "Lyon") go to the model, so
    // country detection covers the world, not just the names we listed.
    // An explicit country list from chat is never second-guessed.
    const unplaced = query.locations.filter((l) => !resolveCountry(l));
    if (unplaced.length && !overrides?.countries?.length) {
      const found = await resolvePlaces(unplaced, this.titlePlannerModel);
      const extra = [...new Set(found.values())].filter(
        (c) => !query.countries.includes(c),
      );
      if (extra.length)
        query = { ...query, countries: [...query.countries, ...extra] };
    }
    // What was asked names the search; what gets searched is planned from
    // the seeker's whole background, even when they named a single title.
    const requestedTitles = query.titles;
    if (overrides?.strictTitles)
      return {
        ...query,
        titles: mergeTitles(requestedTitles),
        requestedTitles,
      };
    const titlePlan = await planTitles(this.titlePlannerModel, {
      requested: requestedTitles,
      preferenceRoles: snapshot.roles,
      skills: snapshot.skills,
      seniority: snapshot.seniority,
      yearsExperience: snapshot.yearsExperience,
      experiences: snapshot.experiences,
    });
    this.logger.log(
      `Search titles for [${requestedTitles.join(', ')}]: ${titlePlan.map((t) => t.title).join(' | ')}`,
    );
    return {
      ...query,
      titles: titlePlan.map((t) => t.title),
      requestedTitles,
      titlePlan,
    };
  }

  // A thread's running search is reused; startRun allows one per seeker. The lock
  // (thread and seeker ids) covers the window between the RUNNING check and the row insert.
  // ponytail: in-memory lock — fine for one API instance; the DB check holds across instances.
  private readonly starting = new Set<string>();

  async startRunForThread(
    jobSeekerId: string,
    overrides: DiscoveryQueryOverrides | undefined,
    threadId: string,
  ): Promise<{ run: DiscoveryRun; reused: boolean }> {
    if (this.starting.has(threadId)) {
      await new Promise((r) => setTimeout(r, 300));
    }
    const inFlight = await this.latestRunForThread(threadId);
    if (inFlight?.status === 'RUNNING') return { run: inFlight, reused: true };
    this.starting.add(threadId);
    try {
      const run = await this.startRun(jobSeekerId, overrides, threadId);
      return { run, reused: false };
    } finally {
      this.starting.delete(threadId);
    }
  }

  // Creates the run row and returns immediately; adapters execute in the
  // background and the client polls getRun().
  // ponytail: in-process fire-and-forget — move to BullMQ if we ever run >1 instance.
  async startRun(
    jobSeekerId: string,
    overrides?: DiscoveryQueryOverrides,
    threadId?: string,
  ) {
    // One search at a time per seeker: two at once would plan against the same tokens.
    // The DB check covers every instance; the lock covers this one's window until the row exists.
    const running =
      this.starting.has(jobSeekerId) ||
      (await this.prisma.discoveryRun.findFirst({
        where: { job_seeker_id: jobSeekerId, status: 'RUNNING' },
        select: { id: true, thread_id: true },
      }));
    if (running)
      throw new ConflictException({
        statusCode: 409,
        code: 'search_running',
        message:
          'A search is already running. Wait for it to finish, then start the next one.',
        ...(typeof running === 'object' && {
          runId: running.id,
          threadId: running.thread_id,
        }),
      });
    this.starting.add(jobSeekerId);
    try {
      return await this.createRun(jobSeekerId, overrides, threadId);
    } finally {
      this.starting.delete(jobSeekerId);
    }
  }

  private async createRun(
    jobSeekerId: string,
    overrides?: DiscoveryQueryOverrides,
    threadId?: string,
  ) {
    const query = await this.buildQuery(jobSeekerId, overrides);
    // The search is named by what was asked, so the sidebar and token history tell searches apart.
    if (threadId)
      await this.prisma.chatThread.update({
        where: { id: threadId },
        data: {
          title:
            `${(query.requestedTitles ?? query.titles).slice(0, 2).join(', ')} search`.slice(
              0,
              60,
            ),
        },
      });
    const run = await this.prisma.discoveryRun.create({
      data: {
        job_seeker_id: jobSeekerId,
        thread_id: threadId ?? null,
        query: query as unknown as Prisma.InputJsonValue,
        progress: this.progressFor(
          query,
          fantasticEnabled(),
        ) as unknown as Prisma.InputJsonValue,
      },
    });
    // Every cost this run causes is tagged with it (admin panel: price per search).
    void withDiscoveryRun(run.id, () =>
      this.executeRun(run.id, jobSeekerId, query, threadId),
    ).catch((err) => this.logger.error(`Run ${run.id} crashed`, err));
    return run;
  }

  // The source cards a run starts with: Fantastic alone in its trial mode.
  private progressFor(query: DiscoveryQuery, fantastic: boolean) {
    return fantastic
      ? fantasticProgress()
      : initialProgress(
          this.boardsAdapter.sourcesFor(query),
          this.feedsAdapter.sourcesFor(query),
        );
  }

  // The chat and the visual journey are one system: the run's conclusion
  // lands in the thread as Plato speaking, not just as a status flag.
  private async narrate(threadId: string | undefined, content: string) {
    if (!threadId) return;
    await this.prisma.chatMessage.create({
      data: { thread_id: threadId, role: ChatRole.ASSISTANT, content },
    });
  }

  // Paid boards only as far as the seeker's Plato tokens go (free sources always run).
  private async affordableBudget(
    jobSeekerId: string,
    wanted: number,
    threadId?: string,
  ) {
    if (wanted === 0) return 0;
    const acc = await this.prisma.jobSeeker
      .findUnique({ where: { id: jobSeekerId }, select: { user_id: true } })
      .then((seeker) => (seeker ? this.credits.account(seeker.user_id) : null))
      .catch((e: unknown) => {
        // metering must not break the search: on a credits error the run keeps its budget
        this.logger.warn(`credits unavailable: ${String(e)}`);
        return null;
      });
    if (!acc) return wanted;
    const budget = affordableResults(acc.balance, wanted);
    if (budget < wanted) {
      this.logger.log(
        `run budget ${wanted} -> ${budget} (balance ${acc.balance} tokens)`,
      );
      await this.narrate(
        threadId,
        budget === 0
          ? 'Your Plato tokens are too low for the paid job boards, so I searched the free sources only. The paid boards come back when your tokens refill or you top up.'
          : 'Your remaining Plato tokens cover part of a full job-board search, so I searched fewer paid boards this time.',
      );
    }
    return budget;
  }

  private async executeRun(
    runId: string,
    jobSeekerId: string,
    query: DiscoveryQuery,
    threadId?: string,
  ) {
    const fantastic = fantasticEnabled();
    let progress = this.progressFor(query, fantastic);
    const publish = async (next: Partial<RunProgress>) => {
      progress = { ...progress, ...next };
      await this.prisma.discoveryRun.update({
        where: { id: runId },
        data: { progress: progress as unknown as Prisma.InputJsonValue },
      });
      this.bus.publish(runId, progress);
    };

    try {
      let jobs: NormalizedJob[];
      if (fantastic) {
        // Fantastic.jobs mode: it alone, so its results compare cleanly.
        jobs = await loadFantastic(query).then(
          async (v) => {
            await publish({
              sources: {
                fantastic_jobs: { status: 'DONE', fetched: v.length },
              } as RunProgress['sources'],
            });
            return v;
          },
          async (reason: unknown) => {
            await publish({
              sources: {
                fantastic_jobs: {
                  status: 'FAILED',
                  fetched: 0,
                  error:
                    reason instanceof Error ? reason.message : String(reason),
                },
              } as RunProgress['sources'],
            });
            throw reason;
          },
        );
      } else {
        // Phase 0: our own index (jobs crawled in the last 7 days). Instant, and
        // whatever it covers is subtracted from the Apify budget.
        // Only index jobs that fit the search count: the index matches by title worldwide (plus every remote job),
        // and before 2026-11-13 its 300 hits used the whole budget, so LinkedIn and the country boards never ran.
        const indexResult = await this.localIndex.discover(query).then(
          (v) =>
            ({
              status: 'fulfilled',
              value: v.filter((j) => fitsSearch(j, query)),
            }) as const,
          (reason: unknown) => ({ status: 'rejected', reason }) as const,
        );
        await publish(applyIndexResult(progress, indexResult));
        const indexJobs =
          indexResult.status === 'fulfilled' ? indexResult.value : [];
        // Jobs the seeker already applied to or hid never show, so they don't count toward the target.
        const gone = indexJobs.length
          ? await this.prisma.job.count({
              where: {
                url: { in: indexJobs.map((j) => j.url) },
                OR: [
                  {
                    matches: {
                      some: { job_seeker_id: jobSeekerId, hidden: true },
                    },
                  },
                  {
                    applications: {
                      some: {
                        job_seeker_id: jobSeekerId,
                        status: { not: 'FAILED' },
                      },
                    },
                  },
                ],
              },
            })
          : 0;
        const wanted = remainingBudget(
          indexJobs.length - gone,
          Math.round(RUN_TARGET * marketScale(query)),
        );
        const budget = await this.affordableBudget(
          jobSeekerId,
          wanted,
          threadId,
        );
        const remoteQuery: DiscoveryQuery = { ...query, budget };
        // Every paid run reserves its cost first (ApifyService); this names them and collects the ones skipped.
        const paid: SearchRunContext = {
          runId,
          label: `${(query.requestedTitles ?? query.titles).slice(0, 2).join(', ')} search`,
          ran: new Set(),
          skipped: new Set(),
        };

        const [ats, linkedin, boards, feeds] = await searchRun.run(paid, () =>
          Promise.allSettled([
            // ATS jobs: free public endpoints + the Apify actor, as one phase.
            Promise.allSettled([
              this.publicBoards.discover(remoteQuery),
              this.atsAdapter.discover(remoteQuery),
            ])
              .then((parts) => {
                if (parts.every((r) => r.status === 'rejected'))
                  throw (parts[0] as PromiseRejectedResult).reason;
                for (const r of parts)
                  if (r.status === 'rejected')
                    this.logger.warn(`ATS source failed: ${String(r.reason)}`);
                return parts.flatMap((r) =>
                  r.status === 'fulfilled' ? r.value : [],
                );
              })
              .then(
                async (v) => {
                  await publish(
                    applyAtsResult(progress, { status: 'fulfilled', value: v }),
                  );
                  return v;
                },
                async (reason: unknown) => {
                  await publish(
                    applyAtsResult(progress, { status: 'rejected', reason }),
                  );
                  throw reason;
                },
              ),
            this.linkedinAdapter.discover(remoteQuery).then(
              async (v) => {
                await publish(
                  applyLinkedInResult(progress, {
                    status: 'fulfilled',
                    value: v,
                  }),
                );
                return v;
              },
              async (reason: unknown) => {
                await publish(
                  applyLinkedInResult(progress, { status: 'rejected', reason }),
                );
                throw reason;
              },
            ),
            this.boardsAdapter.discoverDetailed(remoteQuery).then(
              async (v) => {
                await publish(
                  applyBoardsResult(progress, {
                    status: 'fulfilled',
                    value: v,
                  }),
                );
                return v.jobs;
              },
              async (reason: unknown) => {
                await publish(
                  applyBoardsResult(progress, { status: 'rejected', reason }),
                );
                throw reason;
              },
            ),
            // Free official feeds (Remotive, Jobicy, Remote OK, Himalayas, Jooble, Adzuna).
            this.feedsAdapter.discoverDetailed(remoteQuery).then(
              async (v) => {
                await publish(
                  applyFeedsResult(progress, { status: 'fulfilled', value: v }),
                );
                return v.jobs;
              },
              async (reason: unknown) => {
                await publish(
                  applyFeedsResult(progress, { status: 'rejected', reason }),
                );
                throw reason;
              },
            ),
          ]),
        );
        // Paid sources the tokens did not cover: all of them when the budget was cut to 0, else the
        // actors whose every run was skipped.
        const unpaid =
          budget === 0 && wanted > 0
            ? [LINKEDIN_ACTOR, ...BOARDS.map((b) => b.actorId)]
            : [...paid.skipped].filter((a) => !paid.ran.has(a));
        if (unpaid.length)
          await publish(markTokenSkips(progress, unpaid.flatMap(actorSources)));
        jobs = [
          ...indexJobs,
          ...[ats, linkedin, boards, feeds].flatMap((r) =>
            r.status === 'fulfilled' ? r.value : [],
          ),
        ];

        // Per-source health for every run: how many each source gave and whether it
        // failed. (What Apify charged is recorded separately, per actor run.)
        for (const [key, s] of Object.entries(progress.sources))
          recordUsage({
            feature: 'discovery.source',
            model: key,
            cost_usd: 0,
            meta: {
              runId,
              status: s.status,
              fetched: s.fetched,
              error: s.error ?? null,
            },
          });

        if (allSourcesFailed(progress)) {
          throw new Error('All job sources failed');
        }
      }

      await publish({ stage: 'merging' });
      // A board that returns its location as a list or an object must not crash the whole
      // search (1 Dec 2026: "job.location?.trim is not a function"): it is read as text.
      for (const j of jobs) {
        const loc: unknown = j.location;
        if (loc == null || typeof loc === 'string') continue;
        this.logger.warn(
          `Run ${runId}: ${j.source} sent a location that is not text`,
        );
        const parts = Array.isArray(loc) ? loc : Object.values(loc as object);
        j.location =
          parts
            .map((p) => (typeof p === 'string' ? p : ''))
            .filter(Boolean)
            .join(', ') || null;
      }
      // Work mode from the description where the source's fields left it unknown: kept on the
      // job, so the gate below, the stored row and the list all agree.
      for (const j of jobs) j.remote_type = workModeOf(j);
      // No age cap (owner, 2026-12-04): a posting a source lists now is open now, however old or
      // undated. Only the seeker's own "posted within" (searchMiss) and expired_at hide a job.
      const fresh = jobs;
      // Work mode and countries are hard rules of the search, whatever the source returned.
      // Counted per rule, so a log says which one emptied a search. place:<mode> splits work mode
      // (UNKNOWN = the posting never said) from country (REMOTE = remote but not open to these countries).
      const misses: Record<string, number> = {};
      const fitting = fresh.filter((j) => {
        const miss = searchMiss(j, query);
        if (miss) {
          const k = miss === 'place' ? `place:${j.remote_type}` : miss;
          misses[k] = (misses[k] ?? 0) + 1;
        }
        return !miss;
      });
      if (fitting.length !== fresh.length)
        this.logger.log(
          `Run ${runId}: dropped ${fresh.length - fitting.length} posting(s) by search rules [${query.remoteTypes.join(',')}] in [${query.countries.join(',')}]: ${Object.entries(
            misses,
          )
            .sort((a, b) => b[1] - a[1])
            .map(([k, n]) => `${k}=${n}`)
            .join(' ')}`,
        );
      const matched = await this.persistJobs(jobSeekerId, runId, fitting);
      await publish({ stage: 'filtering', merged: matched });

      const snapshot = await this.snapshotFor(jobSeekerId, query.cvId);
      await this.matchingService.rankMatches(
        jobSeekerId,
        snapshot,
        undefined,
        await this.rankScope(jobSeekerId, runId, query.cvId),
        query.requestedTitles ?? query.titles.slice(0, 3),
      );
      const filtered = await this.prisma.jobSeekerJobMatch.count({
        where: { discovery_run_ids: { has: runId }, shortlisted: true },
      });
      await publish({ stage: 'ranking', filtered });
      // The same job from several boards shows once (docs/rag/02-dedupe.md), before the re-rank reads the top.
      await dedupeRun(this.prisma, this.semantic, jobSeekerId, runId);
      // Re-rank RAG: a small model orders the run's top jobs and says why each fits (docs/rag/01-rerank.md).
      await rerankRun(this.prisma, jobSeekerId, runId, seekerText(snapshot));
      await this.prisma.discoveryRun.update({
        where: { id: runId },
        data: {
          status: 'DONE',
          fetched: jobs.length,
          matched,
          finished_at: new Date(),
        },
      });
      await this.narrate(
        threadId,
        filtered
          ? `Done — I found ${filtered} jobs that match your profile across ${jobs.length} postings. Pick the ones you like and I'll handle the applications.`
          : `The search finished but nothing matched closely enough. Want me to broaden the titles or locations and try again?`,
      );
      await publish({ stage: 'done', ranked: filtered });
      await this.notifyRun(jobSeekerId, runId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      await this.prisma.discoveryRun.update({
        where: { id: runId },
        data: { status: 'FAILED', error: message, finished_at: new Date() },
      });
      await this.narrate(
        threadId,
        `The search hit a problem (${message}). Say "try again" and I'll rerun it.`,
      );
      await publish({ stage: 'failed', error: message });
      await this.notifyRun(jobSeekerId, runId);
      throw err;
    }
  }

  /**
   * "New search": the titles a search for these roles will cover, planned from the seeker's background (the same
   * planner the search runs). Shown before Start so the seeker sees, and can trim, what gets searched.
   */
  async planSearchTitles(
    jobSeekerId: string,
    roles: string[],
    cvId?: string | null,
  ) {
    const snapshot = await this.snapshotFor(jobSeekerId, cvId);
    return planTitles(this.titlePlannerModel, {
      requested: roles,
      preferenceRoles: snapshot.roles,
      skills: snapshot.skills,
      seniority: snapshot.seniority,
      yearsExperience: snapshot.yearsExperience,
      experiences: snapshot.experiences,
    });
  }

  /** "Polish with AI": the sentence made complete from the seeker's CV (level, skills, nearby roles). */
  async polishSentence(jobSeekerId: string, text: string) {
    const s = await buildJobSeekerSnapshot(
      this.prisma,
      this.preferenceService,
      jobSeekerId,
    );
    return parseSearchSentence(this.titlePlannerModel, text, 15_000, {
      roles: s.roles.slice(0, 6),
      seniority: s.seniority,
      yearsExperience: s.yearsExperience,
      skills: s.skills.slice(0, 25),
    });
  }

  /**
   * Which matches a run re-scores. A search with its own CV scores only its own jobs, against that CV; a profile
   * search scores the rest, leaving jobs last found by a different-CV search scored as that search scored them.
   */
  private async rankScope(
    jobSeekerId: string,
    runId: string,
    cvId?: string,
  ): Promise<Prisma.JobSeekerJobMatchWhereInput | undefined> {
    if (cvId) return { discovery_run_ids: { has: runId } };
    // ponytail: reads every run's query (Mongo JSON can't be filtered by path in Prisma); a run column if runs pile up.
    const runs = await this.prisma.discoveryRun.findMany({
      where: { job_seeker_id: jobSeekerId },
      select: { id: true, query: true },
    });
    const other = runs
      .filter((r) => (r.query as { cvId?: string } | null)?.cvId)
      .map((r) => r.id);
    return other.length
      ? {
          OR: [
            { discovery_run_id: { notIn: other } },
            { discovery_run_id: null },
            { discovery_run_id: { isSet: false } },
          ],
        }
      : undefined;
  }

  /** "New search", on Start: does this search fit the seeker's profile? If not, the closest one that does. */
  async checkSearch(
    jobSeekerId: string,
    draft: SearchDraft,
    cvId?: string | null,
  ) {
    const snapshot = await this.snapshotFor(jobSeekerId, cvId);
    // Rules first (free, the same answer every time), then the AI's one judgement: a role from another field.
    const questions = reviewSearch(
      { ...snapshot, workAuthorization: snapshot.workAuthorization ?? [] },
      draft,
    );
    const fit = await checkSearchFit(this.titlePlannerModel, snapshot, draft);
    return { ...fit, questions };
  }

  /** "New search" live preview over Plato's own index (fresh, open postings): no AI, no tokens. */
  async previewSearch(input: PreviewInput) {
    if (!input.titles.length) return previewSearch([], input);
    const filter = indexFilter({
      titles: input.titles,
      locations: [],
      remoteTypes: ['any'],
      willingToRelocate: true,
    });
    const raw = (await this.prisma.job.findRaw({
      filter: filter as Prisma.InputJsonValue,
      options: {
        projection: { _id: 1 },
        sort: { updated_at: -1 },
        limit: 2000,
      },
    })) as unknown as { _id: { $oid: string } }[];
    const rows = await this.prisma.job.findMany({
      where: { id: { in: raw.map((r) => r._id.$oid) } },
      select: {
        id: true,
        title: true,
        company: true,
        location: true,
        remote_type: true,
        job_type: true,
        salary_max: true,
        salary_currency: true,
        description: true,
        posted_at: true,
      },
    });
    return previewSearch(rows, input);
  }

  // Seeker-wide signal (bell, toasts) that a search settled.
  private async notifyRun(jobSeekerId: string, runId: string) {
    const run = await this.prisma.discoveryRun.findUnique({
      where: { id: runId },
    });
    if (run) this.notifications.publish(jobSeekerId, runNotification(run));
  }

  progressStream(runId: string) {
    return this.bus.stream(runId);
  }

  /**
   * Put new jobs in the shared index without tying them to a seeker (the job-alert
   * backfill). Same filters as a search: professional work, one row per posting.
   */
  async indexJobs(jobs: NormalizedJob[]): Promise<number> {
    return (await this.indexJobIds(jobs)).length;
  }

  /** indexJobs, returning the stored rows' ids in the order given (the guest search keeps them). */
  async indexJobIds(jobs: NormalizedJob[]): Promise<string[]> {
    const ids: string[] = [];
    for (const raw of dedupeJobs(jobs.filter((j) => !isBlueCollar(j.title)))) {
      try {
        const { id } = await this.indexJob(raw);
        if (!ids.includes(id)) ids.push(id);
      } catch (err) {
        this.logger.warn(
          `Skipped ${raw.source} job ${raw.url}: ${String(err)}`,
        );
      }
    }
    return ids;
  }

  // One posting, one row, whichever board it came from. One company, one spelling.
  private async indexJob(raw: NormalizedJob) {
    const job = {
      ...raw,
      company: normalizeCompany(raw.company).name || raw.company,
      profession: professionOf(raw.title),
      employment: employmentOf(raw.title, raw.job_type),
      dedupe_key: dedupeKey(raw),
    };
    // One posting, one row: the same job can arrive from two adapters with
    // different ids (Apify's id vs the ATS's own), but the URL is the same.
    const sameUrl = await this.prisma.job.findFirst({
      where: { source: job.source, url: job.url },
      select: { id: true },
    });
    // Already stored from another board (same company, title and place,
    // posted within two weeks)? Use that row instead of a second copy.
    const twin = sameUrl
      ? null
      : await this.prisma.job.findFirst({
          where: {
            dedupe_key: job.dedupe_key,
            // Mongo: `null` alone misses fields never written.
            AND: [
              { OR: [{ expired_at: null }, { expired_at: { isSet: false } }] },
            ],
            OR: [
              { posted_at: null },
              { posted_at: { isSet: false } },
              {
                posted_at: {
                  gte: new Date(
                    (job.posted_at?.getTime() ?? Date.now()) - 14 * 86_400_000,
                  ),
                  lte: new Date(
                    (job.posted_at?.getTime() ?? Date.now()) + 14 * 86_400_000,
                  ),
                },
              },
            ],
          },
          select: { id: true },
        });
    const row = twin
      ? // seen again on another board: still open, and the list's "seen recently" rule counts it
        await this.prisma.job.update({
          where: { id: twin.id },
          data: { updated_at: new Date() },
          select: { id: true },
        })
      : sameUrl
        ? await this.prisma.job.update({
            where: { id: sameUrl.id },
            data: { ...job, external_id: undefined, expired_at: null },
          })
        : await this.prisma.job.upsert({
            where: {
              source_external_id: {
                source: job.source,
                external_id: job.external_id,
              },
            },
            create: job,
            // Listed again by a source: open, whatever an earlier check said.
            update: { ...job, expired_at: null },
          });
    return row;
  }

  private async persistJobs(
    jobSeekerId: string,
    runId: string,
    jobs: NormalizedJob[],
  ) {
    let matched = 0;
    const seen = new Set<string>();
    // Professional work only, and one posting once even when several boards carry it.
    const professional = jobs.filter((j) => !isBlueCollar(j.title));
    if (professional.length !== jobs.length)
      this.logger.log(
        `Run ${runId}: dropped ${jobs.length - professional.length} manual-labour posting(s)`,
      );
    const unique = dedupeJobs(professional);
    if (unique.length !== professional.length)
      this.logger.log(
        `Run ${runId}: merged ${professional.length - unique.length} duplicate posting(s) across boards`,
      );
    for (const raw of unique) {
      const key = `${raw.source}|${raw.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // One malformed posting must not sink the whole run: skip it, keep going.
      try {
        const row = await this.indexJob(raw);
        await this.prisma.jobSeekerJobMatch.upsert({
          where: {
            job_seeker_id_job_id: {
              job_seeker_id: jobSeekerId,
              job_id: row.id,
            },
          },
          create: {
            job_seeker_id: jobSeekerId,
            job_id: row.id,
            discovery_run_id: runId,
            discovery_run_ids: [runId],
          },
          update: {
            discovery_run_id: runId,
            discovery_run_ids: { push: runId },
          },
        });
        matched++;
      } catch (err) {
        this.logger.warn(
          `Skipped ${raw.source} job ${raw.url}: ${err instanceof Error ? err.message.split('\n').slice(-2).join(' ') : String(err)}`,
        );
      }
    }
    return matched;
  }

  /**
   * A job link the seeker pasted: one Job row (source MANUAL, keyed by the URL) plus a shortlisted
   * match on the latest search, so the web list and the extension's search picker both show it.
   * ponytail: title/company come from the page <title> only; no scraping, no AI.
   */
  async addJobByUrl(jobSeekerId: string, rawUrl: string) {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:')
      throw new BadRequestException('Only https links');
    let title = url.pathname.split('/').filter(Boolean).pop() ?? url.hostname;
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: { accept: 'text/html' },
      });
      const t = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(
        await res.text(),
      )?.[1];
      if (t) title = t.replace(/\s+/g, ' ').trim();
    } catch {
      /* page unreachable: keep the slug */
    }
    const company = url.hostname.split('.')[0];
    const job = await this.prisma.job.upsert({
      where: {
        source_external_id: { source: 'MANUAL', external_id: url.href },
      },
      create: {
        source: 'MANUAL',
        external_id: url.href,
        title,
        company,
        url: url.href,
        apply_url: url.href,
      },
      update: {},
    });
    const run = await this.prisma.discoveryRun.findFirst({
      where: { job_seeker_id: jobSeekerId },
      orderBy: { started_at: 'desc' },
      select: { id: true },
    });
    const existing = await this.prisma.jobSeekerJobMatch.findFirst({
      where: { job_seeker_id: jobSeekerId, job_id: job.id },
      select: { id: true },
    });
    const match = existing
      ? await this.prisma.jobSeekerJobMatch.update({
          where: { id: existing.id },
          data: { shortlisted: true },
        })
      : await this.prisma.jobSeekerJobMatch.create({
          data: {
            job_seeker_id: jobSeekerId,
            job_id: job.id,
            shortlisted: true,
            match_score: 0,
            ...(run && {
              discovery_run_id: run.id,
              discovery_run_ids: [run.id],
            }),
          },
        });
    return { job, match };
  }

  getRun(jobSeekerId: string, runId: string) {
    return this.prisma.discoveryRun.findFirst({
      where: { id: runId, job_seeker_id: jobSeekerId },
    });
  }

  listRuns(jobSeekerId: string, take = 20) {
    return this.prisma.discoveryRun.findMany({
      where: { job_seeker_id: jobSeekerId },
      orderBy: { started_at: 'desc' },
      take,
    });
  }

  /** Mark matches as queued for the extension. Only this seeker's own matches are touched. */
  async tagForExtension(jobSeekerId: string, jobIds: string[]) {
    const r = await this.prisma.jobSeekerJobMatch.updateMany({
      where: { job_seeker_id: jobSeekerId, job_id: { in: jobIds } },
      data: { extension_queued: true },
    });
    return { queued: r.count, jobIds }; // the web then puts them in the extension's queue (POST /extension/apply-batches)
  }

  latestRunForThread(threadId: string) {
    return this.prisma.discoveryRun.findFirst({
      where: { thread_id: threadId },
      orderBy: { started_at: 'desc' },
    });
  }

  // Dashboard: everything the seeker's home page shows, in one round trip.
  async statsForSeeker(jobSeekerId: string) {
    const since = new Date(Date.now() - 14 * 86_400_000);
    const [threads, runsByStatus, appsByStatus, reference, matches, runs] =
      await Promise.all([
        this.prisma.chatThread.count({ where: { job_seeker_id: jobSeekerId } }),
        this.prisma.discoveryRun.groupBy({
          by: ['status'],
          where: { job_seeker_id: jobSeekerId },
          _count: { _all: true },
        }),
        this.prisma.jobApplication.groupBy({
          by: ['status'],
          where: { job_seeker_id: jobSeekerId },
          _count: { _all: true },
        }),
        this.referenceScore(jobSeekerId),
        this.prisma.jobSeekerJobMatch.findMany({
          where: { job_seeker_id: jobSeekerId, shortlisted: true },
          select: {
            match_score: true,
            saved: true,
            hidden: true,
            discovered_at: true,
            job: {
              select: {
                title: true,
                company: true,
                location: true,
                source: true,
                remote_type: true,
                salary_max: true,
                salary_currency: true,
              },
            },
          },
          take: 5000,
        }),
        this.prisma.discoveryRun.findMany({
          where: { job_seeker_id: jobSeekerId },
          select: {
            id: true,
            thread_id: true,
            status: true,
            query: true,
            fetched: true,
            matched: true,
            progress: true,
            started_at: true,
            finished_at: true,
          },
          orderBy: { started_at: 'desc' },
          take: 100,
        }),
      ]);

    const count = <K>(keys: K[]) => {
      const m = new Map<K, number>();
      for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
      return m;
    };
    const top = <K>(m: Map<K, number>, n: number) =>
      [...m.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, n)
        .map(([key, value]) => ({ key, count: value }));
    const byStatus = <T extends { status: string; _count: { _all: number } }>(
      rows: T[],
      status: string,
    ) => rows.find((r) => r.status === status)?._count._all ?? 0;

    const pct = (score: number | null) => toMatchPercent(score, reference);
    const quality = { excellent: 0, strong: 0, other: 0 };
    for (const m of matches) {
      const p = pct(m.match_score);
      if (p >= 90) quality.excellent++;
      else if (p >= 75) quality.strong++;
      else quality.other++;
    }

    const usd = matches
      .map((m) => m.job)
      .filter((j) => j.salary_currency === 'USD' && j.salary_max)
      .map((j) => j.salary_max as number)
      .sort((a, b) => a - b);
    const median = usd.length ? usd[Math.floor(usd.length / 2)] : null;

    const days = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(since.getTime() + (i + 1) * 86_400_000);
      return d.toISOString().slice(0, 10);
    });
    const activity = days.map((date) => ({ date, runs: 0, jobs: 0 }));
    for (const r of runs) {
      const date = r.started_at.toISOString().slice(0, 10);
      const day = activity.find((a) => a.date === date);
      if (day) {
        day.runs++;
        day.jobs += r.fetched;
      }
    }

    const titles = count(
      runs.flatMap(
        (r) => (r.query as { titles?: string[] } | null)?.titles ?? [],
      ),
    );

    return {
      threads,
      runs: {
        running: byStatus(runsByStatus, 'RUNNING'),
        done: byStatus(runsByStatus, 'DONE'),
        failed: byStatus(runsByStatus, 'FAILED'),
      },
      applications: {
        queued: byStatus(appsByStatus, 'QUEUED'),
        inProgress: byStatus(appsByStatus, 'IN_PROGRESS'),
        submitted: byStatus(appsByStatus, 'SUBMITTED'),
        failed: byStatus(appsByStatus, 'FAILED'),
        needsInput: byStatus(appsByStatus, 'NEEDS_INPUT'),
        expired: byStatus(appsByStatus, 'EXPIRED'),
        skipped: byStatus(appsByStatus, 'SKIPPED'),
      },
      shortlisted: matches.length,
      // Home's "New matches": found in the last 7 days, not hidden.
      newThisWeek: matches.filter(
        (m) =>
          !m.hidden && m.discovered_at.getTime() > Date.now() - 7 * 86_400_000,
      ).length,
      saved: matches.filter((m) => m.saved).length,
      hidden: matches.filter((m) => m.hidden).length,
      analyzed: runs.reduce((n, r) => n + r.fetched, 0),
      quality,
      bySource: Object.fromEntries(count(matches.map((m) => m.job.source))),
      byRemoteType: Object.fromEntries(
        count(matches.map((m) => m.job.remote_type)),
      ),
      levels: Object.fromEntries(
        count(matches.map((m) => levelOf(m.job.title))),
      ),
      topLocations: top(
        count(matches.flatMap((m) => locationFacetValues(m.job.location))),
        6,
      ).map((t) => ({ label: locationLabel(t.key), count: t.count })),
      topCompanies: top(count(matches.map((m) => m.job.company)), 6).map(
        (t) => ({ company: t.key, count: t.count }),
      ),
      topTitles: top(titles, 8).map((t) => ({ title: t.key, runs: t.count })),
      salary: { withSalary: usd.length, medianUsdMax: median },
      activity,
      recentRuns: runs.slice(0, 5).map((r) => ({
        id: r.id,
        thread_id: r.thread_id,
        status: r.status,
        titles: (r.query as { titles?: string[] } | null)?.titles ?? [],
        fetched: r.fetched,
        shortlisted:
          (r.progress as { filtered?: number | null } | null)?.filtered ??
          r.matched,
        started_at: r.started_at,
        seconds: r.finished_at
          ? Math.round(
              (r.finished_at.getTime() - r.started_at.getTime()) / 1000,
            )
          : null,
      })),
    };
  }

  /**
   * Open matches in each search right now: the Discover list's own rules (shortlisted, still open, recent, not
   * applied to, not hidden), with none of the seeker's list filters. The sidebar shows this, so it matches the list.
   */
  async openMatchCounts(jobSeekerId: string, threadIds: string[]) {
    const reference = await this.referenceScore(jobSeekerId);
    const counts = await Promise.all(
      threadIds.map(async (id) => {
        const runIds = await this.runIdsForThread(jobSeekerId, id);
        if (!runIds?.length) return [id, 0] as const;
        const n = await this.prisma.jobSeekerJobMatch.count({
          where: this.matchWhere(
            jobSeekerId,
            { runIds, tab: 'discover' },
            true,
            reference,
          ),
        });
        return [id, n] as const;
      }),
    );
    return new Map<string, number>(counts);
  }

  async runIdsForThread(jobSeekerId: string, threadId: string) {
    const runs = await this.prisma.discoveryRun.findMany({
      where: { thread_id: threadId, job_seeker_id: jobSeekerId },
      select: { id: true },
    });
    return runs.map((r) => r.id);
  }

  runningForSeeker(jobSeekerId: string) {
    return this.prisma.discoveryRun.findMany({
      where: { job_seeker_id: jobSeekerId, status: 'RUNNING' },
      orderBy: { started_at: 'desc' },
      include: { thread: { select: { id: true, title: true } } },
    });
  }

  async getMatches(
    jobSeekerId: string,
    {
      skip = 0,
      take = 20,
      shortlistedOnly = true,
      filters = {},
    }: {
      skip?: number;
      take?: number;
      shortlistedOnly?: boolean;
      filters?: MatchFilters;
    } = {},
  ) {
    // Recommended = strong/excellent fits, relative to the reference score.
    const maxScore = await this.referenceScore(jobSeekerId);
    const where = this.matchWhere(
      jobSeekerId,
      await this.withCountryFilter(
        jobSeekerId,
        filters,
        shortlistedOnly,
        maxScore,
      ),
      shortlistedOnly,
      maxScore,
    );
    const [items, total] = await Promise.all([
      this.prisma.jobSeekerJobMatch.findMany({
        where,
        include: {
          job: {
            include: {
              applications: {
                where: { job_seeker_id: jobSeekerId },
                select: { id: true, status: true, error: true },
              },
            },
          },
        },
        orderBy: sortOrder(filters.sort),
        skip,
        take,
      }),
      this.prisma.jobSeekerJobMatch.count({ where }),
    ]);

    // TEMP DEBUG: why is the list empty? Remove after diagnosing.
    if (total === 0) {
      const c = (label: string, w: Prisma.JobSeekerJobMatchWhereInput) =>
        this.prisma.jobSeekerJobMatch
          .count({ where: w })
          .then((n) => this.logger.warn(`[empty-debug] ${label}: ${n}`));
      const { OR, job, ...rest } = where;
      const pool = { job_seeker_id: jobSeekerId, ...(OR ? { OR } : {}) };
      await Promise.all([
        c('pool (seeker + run ids)', pool),
        c('all', where),
        c('without shortlisted', { ...where, shortlisted: undefined }),
        c('without hidden', { ...where, hidden: undefined }),
        c('without job filters', { ...rest, ...(OR ? { OR } : {}) }),
        c('pool + job.expired_at null', { ...pool, job: { expired_at: null } }),
        c('pool + job.posted_at fresh', {
          ...pool,
          job: { posted_at: (job as Prisma.JobWhereInput).posted_at },
        }),
        c('pool + job.no active application', {
          ...pool,
          job: { applications: (job as Prisma.JobWhereInput).applications },
        }),
      ]);
    }

    // Where the seeker lives or can work, for the eligibility line on each card.
    // Boards a kept job was also found on ("Also on LinkedIn, Bayt"): its merged copies' sources.
    const repeats = await this.prisma.jobSeekerJobMatch.findMany({
      where: {
        job_seeker_id: jobSeekerId,
        duplicate_of: { in: items.map((m) => m.job_id) },
      },
      select: { duplicate_of: true, job: { select: { source: true } } },
    });
    const alsoOn = new Map<string, string[]>();
    for (const r of repeats)
      alsoOn.set(r.duplicate_of!, [
        ...new Set([...(alsoOn.get(r.duplicate_of!) ?? []), r.job.source]),
      ]);
    const [countries, terms, history] = await Promise.all([
      this.seekerCountryNames(jobSeekerId),
      seekerTerms(this.prisma, jobSeekerId),
      applyHistory(
        this.prisma,
        jobSeekerId,
        items.map((m) => m.job_id),
      ),
    ]);
    return {
      total,
      items: items.map((m) => {
        const match_percent = toMatchPercent(m.match_score, maxScore);
        const { applications, ...rawJob } = m.job;
        const co = normalizeCompany(rawJob.company);
        // The source (board) stays on the row for apply routing and debugging;
        // the card shows the employer, its logo domain and eligibility.
        const job = {
          ...rawJob,
          company: co.name || rawJob.company,
          company_key: co.key,
          ...(() => {
            const mark = companyMark(rawJob);
            return { company_domain: mark.domain, company_logo: mark.logo };
          })(),
          eligibility: jobEligibility(rawJob, countries),
        };
        return {
          ...m,
          job,
          match_percent,
          match_label: matchLabel(match_percent),
          // "Matches your SAP, ERP rollouts and presales" on the card.
          reasons: matchReasons(rawJob, terms),
          application_status: applications[0]?.status ?? null,
          // Enough for the row to say what happened and link to the details.
          application_id: applications[0]?.id ?? null,
          application_error: applications[0]?.error ?? null,
          // Same tags as the extension: Applied / Failed / Cancelled, and how many rounds.
          also_on: alsoOn.get(m.job_id) ?? [],
          apply_tries: history.get(m.job_id)?.tries ?? 0,
          apply_outcome: history.get(m.job_id)?.outcome ?? null,
        };
      }),
    };
  }

  private async seekerCountryNames(jobSeekerId: string): Promise<string[]> {
    const [seeker, prefs] = await Promise.all([
      this.prisma.jobSeeker.findUnique({
        where: { id: jobSeekerId },
        select: { location: true },
      }),
      this.preferenceService.get(jobSeekerId),
    ]);
    const home = residenceOf(seeker?.location);
    return countryNamesOf([
      ...(home ? [countryName(home)] : []),
      ...(('work_authorization' in prefs && prefs.work_authorization) || []),
    ]);
  }

  // "Only ones that accept Egypt": posting restrictions live in the text, so
  // read the candidate postings and exclude the ones that rule the country out.
  // ponytail: scans up to 3000 postings per request; precompute at ingest if this gets slow.
  private async withCountryFilter(
    jobSeekerId: string,
    filters: MatchFilters,
    shortlistedOnly: boolean,
    maxScore: number | null,
  ): Promise<MatchFilters> {
    const code =
      filters.acceptsCountry && resolveCountry(filters.acceptsCountry);
    if (!code) return filters;
    const pool = await this.prisma.jobSeekerJobMatch.findMany({
      where: this.matchWhere(
        jobSeekerId,
        { ...filters, acceptsCountry: undefined },
        shortlistedOnly,
        maxScore,
      ),
      select: { job: { select: { id: true, title: true, description: true } } },
      take: 3000,
    });
    const names = [countryName(code).toLowerCase()];
    return {
      ...filters,
      excludeJobIds: [
        ...(filters.excludeJobIds ?? []),
        ...pool
          .filter((m) => excludesCountry(m.job, names))
          .map((m) => m.job.id),
      ],
    };
  }

  // Match % is relative to a reference score. The single best score is a
  // poor reference (one outlier makes everything else look weak), so use the
  // 90th percentile of the seeker's shortlist instead.
  referenceScore(jobSeekerId: string): Promise<number | null> {
    return seekerReferenceScore(this.prisma, jobSeekerId);
  }

  private matchWhere(
    jobSeekerId: string,
    filters: MatchFilters,
    shortlistedOnly: boolean,
    maxScore: number | null = null,
  ): Prisma.JobSeekerJobMatchWhereInput {
    const tab = filters.tab ?? 'discover';
    const job: Prisma.JobWhereInput = {
      ...(filters.remoteType ? { remote_type: filters.remoteType } : {}),
      ...(filters.salaryCurrency
        ? {
            salary_currency: {
              in: filters.salaryCurrency.toUpperCase().split(','),
            },
          }
        : {}),
      ...(filters.source ? { source: filters.source } : {}),
      ...(filters.excludeJobIds?.length
        ? { id: { notIn: filters.excludeJobIds } }
        : {}),

      ...(filters.salaryMin ? { salary_max: { gte: filters.salaryMin } } : {}),
      ...(filters.hasSalary || filters.sort === 'salary'
        ? { salary_max: { not: null } }
        : {}),
      // The seeker's own "posted within" filter only. Still open = not expired and seen by a source
      // (a search, the crawler or the freshness check) within MAX_POSTING_AGE_DAYS, however old the post.
      ...(filters.postedWithinDays
        ? { posted_at: { gte: postedCutoff(filters.postedWithinDays) } }
        : {}),
      ...(tab === 'discover' || tab === 'recommended'
        ? { updated_at: { gte: postedCutoff() } }
        : {}),
      ...(tab === 'applied'
        ? { applications: { some: { job_seeker_id: jobSeekerId } } }
        : {}),
      // A job already with Plato (queued, applying, applied, waiting on the
      // seeker, closed) never comes back as a "new" result. Only a FAILED
      // attempt may resurface, so it can be tried again.
      ...(tab === 'discover' || tab === 'recommended'
        ? {
            applications: {
              none: { job_seeker_id: jobSeekerId, status: { not: 'FAILED' } },
            },
          }
        : {}),
    };
    // Mongo: `expired_at: null` misses rows where the key was never written.
    const and: Prisma.JobWhereInput[] = [
      { OR: [{ expired_at: null }, { expired_at: { isSet: false } }] },
    ];
    if (filters.level) and.push(levelWhere(filters.level));
    if (filters.jobType) and.push(jobTypeWhere(filters.jobType));
    if (filters.location) and.push(locationWhere(filters.location));
    and.push(...textWhere(filters.q));
    and.push(...titleWhere(filters.title));
    if (and.length) job.AND = and;

    // Results belong to the conversation: any of its runs, old or new
    // field. Duplicate or repeated searches all land in the same pool.
    // Saved / applied / recommended tabs span every conversation.
    const pool: Prisma.JobSeekerJobMatchWhereInput =
      tab === 'discover' && filters.runIds?.length
        ? {
            OR: [
              { discovery_run_ids: { hasSome: filters.runIds } },
              { discovery_run_id: { in: filters.runIds } },
            ],
          }
        : tab === 'discover' && filters.runId
          ? {
              OR: [
                { discovery_run_ids: { has: filters.runId } },
                { discovery_run_id: filters.runId },
              ],
            }
          : {};

    return {
      job_seeker_id: jobSeekerId,
      ...(shortlistedOnly &&
      tab !== 'saved' &&
      tab !== 'applied' &&
      tab !== 'hidden'
        ? { shortlisted: true }
        : {}),
      ...(tab === 'saved' ? { saved: true } : {}),
      ...(tab === 'hidden' ? { hidden: true } : {}),
      ...(tab === 'discover' || tab === 'recommended' ? { hidden: false } : {}),
      // "Strong match" threshold (75% of the best score) across all searches.
      ...(tab === 'recommended' && maxScore
        ? { match_score: { gte: maxScore * 0.75 } }
        : {}),
      ...pool,
      job,
    };
  }

  // Filter options with counts, derived from the pool the tab is showing.
  // The pool takes the filters that have no dropdown (text, country, currency);
  // crossFacets applies the dropdown ones, each group skipping its own.
  async facetsForSeeker(
    jobSeekerId: string,
    runIds?: string[],
    tab?: MatchTab,
    filters: Omit<MatchFilters, 'runIds' | 'tab'> = {},
  ) {
    const reference = await this.referenceScore(jobSeekerId);
    const { q, acceptsCountry, salaryCurrency, sort, title, ...dropdowns } =
      filters;
    const base = await this.withCountryFilter(
      jobSeekerId,
      { runIds, tab, q, acceptsCountry, salaryCurrency },
      true,
      reference,
    );
    const rows = await this.prisma.jobSeekerJobMatch.findMany({
      where: this.matchWhere(jobSeekerId, base, true, reference),
      select: {
        job: {
          select: {
            title: true,
            job_type: true,
            location: true,
            remote_type: true,
            salary_max: true,
            posted_at: true,
            source: true,
          },
        },
      },
      take: 3000,
    });
    // The titles this search (or, for All jobs, the latest searches) looked for, each with how many it found.
    const runs = await this.prisma.discoveryRun.findMany({
      where: runIds?.length
        ? { id: { in: runIds }, job_seeker_id: jobSeekerId }
        : { job_seeker_id: jobSeekerId },
      select: { query: true },
      orderBy: { started_at: 'desc' },
      take: 20,
    });
    const searched = new Map<string, string>();
    for (const r of runs) {
      const q = (r.query ?? {}) as {
        requestedTitles?: string[];
        titles?: string[];
      };
      for (const t of q.requestedTitles ?? q.titles ?? []) {
        // "Full Stack" and "Fullstack" are one button; the spaced spelling finds both.
        const key = (t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const seen = searched.get(key);
        if (
          key &&
          (!seen || t.trim().split(/\s+/).length > seen.split(/\s+/).length)
        )
          searched.set(key, t.trim());
      }
    }
    const titles = [...searched.values()]
      .slice(0, 8)
      .map((value) => ({
        value,
        count: rows.filter((r) => titleHas(value, r.job.title)).length,
      }))
      .filter((t) => t.count > 0 || t.value === title);
    return {
      ...crossFacets(
        rows.map((r) => r.job),
        { ...dropdowns, hasSalary: dropdowns.hasSalary || sort === 'salary' },
      ),
      titles,
    };
  }

  private async requireMatch(jobSeekerId: string, jobId: string) {
    const match = await this.prisma.jobSeekerJobMatch.findUnique({
      where: {
        job_seeker_id_job_id: { job_seeker_id: jobSeekerId, job_id: jobId },
      },
    });
    if (!match) throw new NotFoundException('Job is not in your matches');
    return match;
  }

  async setSaved(jobSeekerId: string, jobId: string, saved: boolean) {
    const match = await this.requireMatch(jobSeekerId, jobId);
    return this.prisma.jobSeekerJobMatch.update({
      where: { id: match.id },
      data: { saved, saved_at: saved ? new Date() : null },
      select: { job_id: true, saved: true },
    });
  }

  async setHidden(jobSeekerId: string, jobId: string, hidden: boolean) {
    const match = await this.requireMatch(jobSeekerId, jobId);
    return this.prisma.jobSeekerJobMatch.update({
      where: { id: match.id },
      data: { hidden },
      select: { job_id: true, hidden: true },
    });
  }

  // Queue applications for matched jobs. Already-queued ones are left as is.
  // ponytail: the apply agent that drains the queue is the next feature.
  async queueApplications(
    jobSeekerId: string,
    jobIds: string[],
    threadId?: string,
  ) {
    const matches = await this.prisma.jobSeekerJobMatch.findMany({
      where: { job_seeker_id: jobSeekerId, job_id: { in: jobIds } },
      select: { job_id: true },
    });
    // The same role is often posted once per location: queue it once.
    const jobs = await this.prisma.job.findMany({
      where: { id: { in: matches.map((m) => m.job_id) } },
      select: { id: true, company: true, title: true },
    });
    const taken = new Set(
      (
        await this.prisma.jobApplication.findMany({
          where: {
            job_seeker_id: jobSeekerId,
            status: { notIn: ['FAILED', 'SKIPPED'] },
          },
          select: { job: { select: { company: true, title: true } } },
        })
      ).map((a) => roleKey(a.job.company, a.job.title)),
    );
    const allowed: string[] = [];
    // Keep the caller's order (best match first) when picking the survivor.
    for (const id of jobIds) {
      const job = jobs.find((j) => j.id === id);
      if (!job) continue;
      const key = roleKey(job.company, job.title);
      if (taken.has(key)) continue;
      taken.add(key);
      allowed.push(id);
    }
    for (const job_id of allowed) {
      const existing = await this.prisma.jobApplication.findUnique({
        where: { job_seeker_id_job_id: { job_seeker_id: jobSeekerId, job_id } },
        select: { status: true, engine: true },
      });
      // Queued / in progress / submitted stay as they are; a failed attempt
      // is re-queued for another try. Extension-owned rows never go to the
      // legacy worker.
      if (existing && !['FAILED', 'SKIPPED'].includes(existing.status))
        continue;
      if (existing?.engine === 'EXTENSION') continue;
      await this.prisma.jobApplication.upsert({
        where: { job_seeker_id_job_id: { job_seeker_id: jobSeekerId, job_id } },
        create: { job_seeker_id: jobSeekerId, job_id, thread_id: threadId },
        update: { status: 'QUEUED', error: null, thread_id: threadId },
      });
    }
    return this.listApplications(jobSeekerId);
  }

  async listApplications(
    jobSeekerId: string,
    filters: { threadId?: string; status?: JobApplicationStatus[] } = {},
  ) {
    const rows = await this.prisma.jobApplication.findMany({
      where: {
        job_seeker_id: jobSeekerId,
        ...(filters.threadId ? { thread_id: filters.threadId } : {}),
        ...(filters.status?.length ? { status: { in: filters.status } } : {}),
      },
      include: { job: true },
      orderBy: { created_at: 'desc' },
    });
    // Which ATS is actually handling this job: may differ from job.source
    // (a Dice-discovered Greenhouse job, say).
    // The employer's logo on every row (owner, 30 Nov), as on the match cards.
    return rows.map((row) => {
      const mark = companyMark(row.job);
      return {
        ...row,
        job: {
          ...row.job,
          effective_ats_source: effectiveApplySource(row.job),
          company_domain: mark.domain,
          company_logo: mark.logo,
        },
      };
    });
  }

  // Top jobs for "Apply to top N": best matches not already with Plato
  // (failed attempts are eligible again).
  async topJobIds(jobSeekerId: string, n: number, runIds?: string[]) {
    const base = this.matchWhere(jobSeekerId, { runIds }, true);
    const rows = await this.prisma.jobSeekerJobMatch.findMany({
      where: {
        ...base,
        job: {
          ...(base.job as Prisma.JobWhereInput),
          applications: {
            none: { job_seeker_id: jobSeekerId, status: { not: 'FAILED' } },
          },
        },
      },
      orderBy: sortOrder('best'),
      select: { job_id: true },
      take: n,
    });
    return rows.map((r) => r.job_id);
  }

  // Scoped lookup — only returns the job if it's actually matched to this
  // seeker, so the ranking agent can't be steered into reading arbitrary jobs.
  async getJobForSeeker(jobSeekerId: string, jobId: string) {
    const match = await this.prisma.jobSeekerJobMatch.findUnique({
      where: {
        job_seeker_id_job_id: { job_seeker_id: jobSeekerId, job_id: jobId },
      },
      include: { job: true },
    });
    return match?.job ?? null;
  }
}
