import { JobSource } from '@prisma/client';
import { DiscoveryQuery, NormalizedJob } from './adapters/types';
import { excludesCountry } from '../apply/eligibility';
import { countryName, resolveCountry } from './countries';
import { workModeOf } from './work-mode';
import { jobTypesOf, type JobTypeKey } from './match-facets';
import { jobMonthlyUsd } from './salary-sanity';

export type RunStage =
  'crawling' | 'merging' | 'filtering' | 'ranking' | 'done' | 'failed';

// Every source's progress key is its JobSource, lower-cased.
export type SourceKey =
  | 'index'
  | 'linkedin'
  | 'workable'
  | 'lever'
  | 'greenhouse'
  | 'ashby'
  | 'career_site'
  | 'fantastic_jobs'
  | Lowercase<BoardSource>
  | Lowercase<FeedSource>;

// ATS sources and the JobSource each card counts.
export const ATS_SOURCES = [
  ['workable', JobSource.WORKABLE],
  ['lever', JobSource.LEVER],
  ['greenhouse', JobSource.GREENHOUSE],
  ['ashby', JobSource.ASHBY],
  ['career_site', JobSource.CAREER_SITE],
] as const;

// Apify job boards; each gets its own card, but only the ones searched
// for this seeker's country appear in a run's progress.
export const BOARD_SOURCES = [
  JobSource.INDEED,
  JobSource.GOOGLE_JOBS,
  JobSource.ZIPRECRUITER,
  JobSource.GLASSDOOR,
  JobSource.TALENT,
  JobSource.JOBBANK,
  JobSource.JOBILLICO,
  JobSource.DICE,
  JobSource.HANDSHAKE,
  JobSource.BUILTIN,
  JobSource.WUZZUF,
  JobSource.BAYT,
  JobSource.NAUKRIGULF,
  JobSource.GULFTALENT,
  JobSource.WEWORKREMOTELY,
  JobSource.WORKINGNOMADS,
  JobSource.WELLFOUND,
  JobSource.ARC,
  JobSource.DYNAMITEJOBS,
  JobSource.JOBGETHER,
  JobSource.NODESK,
] as const;
export type BoardSource = (typeof BOARD_SOURCES)[number];

// Free official feeds and APIs (no Apify cost); a card appears only for the
// ones that ran for this search (Jooble and Adzuna need a key).
export const FEED_SOURCES = [
  JobSource.REMOTIVE,
  JobSource.JOBICY,
  JobSource.REMOTEOK,
  JobSource.HIMALAYAS,
  JobSource.JOOBLE,
  JobSource.ADZUNA,
] as const;
export type FeedSource = (typeof FEED_SOURCES)[number];
export const sourceKey = (s: JobSource) => s.toLowerCase() as SourceKey;

export interface SourceProgress {
  // SKIPPED: a paid source the seeker's tokens did not cover (error says so)
  status: 'RUNNING' | 'DONE' | 'FAILED' | 'SKIPPED';
  fetched: number;
  error?: string;
}

// Everything the "searching" view animates. Persisted on the run row so a
// refresh (or a late SSE subscriber) starts from the current picture.
export interface RunProgress {
  stage: RunStage;
  sources: Record<SourceKey, SourceProgress>;
  merged: number | null;
  filtered: number | null;
  ranked: number | null;
  error?: string;
}

// Fantastic.jobs mode: the run has one source card, Fantastic itself.
export function fantasticProgress(): RunProgress {
  return {
    stage: 'crawling',
    sources: {
      fantastic_jobs: { status: 'RUNNING', fetched: 0 },
    } as Record<SourceKey, SourceProgress>,
    merged: null,
    filtered: null,
    ranked: null,
  };
}

export function initialProgress(
  boards: readonly BoardSource[] = [],
  feeds: readonly JobSource[] = [],
): RunProgress {
  const running: SourceProgress = { status: 'RUNNING', fetched: 0 };
  const sources = {
    index: { ...running },
    linkedin: { ...running },
    workable: { ...running },
    lever: { ...running },
    greenhouse: { ...running },
    ashby: { ...running },
    career_site: { ...running },
  } as Record<SourceKey, SourceProgress>;
  for (const b of boards) sources[sourceKey(b)] = { ...running };
  for (const f of feeds) sources[sourceKey(f)] = { ...running };
  return {
    stage: 'crawling',
    sources,
    merged: null,
    filtered: null,
    ranked: null,
  };
}

function errorMessage(reason: unknown) {
  return reason instanceof Error ? reason.message : 'Unknown adapter error';
}

// ATS jobs come from two places (public board endpoints + the Apify actor),
// settled together; one result fans out into a card per ATS.
export function applyAtsResult(
  p: RunProgress,
  result: PromiseSettledResult<NormalizedJob[]>,
): RunProgress {
  const sources = { ...p.sources };
  for (const [key, source] of ATS_SOURCES)
    sources[key] =
      result.status === 'rejected'
        ? { status: 'FAILED', fetched: 0, error: errorMessage(result.reason) }
        : {
            status: 'DONE',
            fetched: result.value.filter((j) => j.source === source).length,
          };
  return { ...p, sources };
}

export function applyIndexResult(
  p: RunProgress,
  result: PromiseSettledResult<NormalizedJob[]>,
): RunProgress {
  const index: SourceProgress =
    result.status === 'fulfilled'
      ? { status: 'DONE', fetched: result.value.length }
      : { status: 'FAILED', fetched: 0, error: errorMessage(result.reason) };
  return { ...p, sources: { ...p.sources, index } };
}

export function applyLinkedInResult(
  p: RunProgress,
  result: PromiseSettledResult<NormalizedJob[]>,
): RunProgress {
  const linkedin: SourceProgress =
    result.status === 'fulfilled'
      ? { status: 'DONE', fetched: result.value.length }
      : { status: 'FAILED', fetched: 0, error: errorMessage(result.reason) };
  return { ...p, sources: { ...p.sources, linkedin } };
}

// What the boards adapter reports: jobs, plus boards whose every run failed.
export interface BoardsOutcome {
  jobs: NormalizedJob[];
  failed: Partial<Record<JobSource, string>>;
}

// Only boards searched for this run (present in p.sources) are touched.
export function applyBoardsResult(
  p: RunProgress,
  result: PromiseSettledResult<BoardsOutcome>,
): RunProgress {
  const sources = { ...p.sources };
  for (const board of BOARD_SOURCES) {
    const key = sourceKey(board);
    if (!sources[key]) continue;
    const error =
      result.status === 'rejected'
        ? errorMessage(result.reason)
        : result.value.failed[board];
    sources[key] =
      error !== undefined
        ? { status: 'FAILED', fetched: 0, error }
        : {
            status: 'DONE',
            fetched: (
              result as PromiseFulfilledResult<BoardsOutcome>
            ).value.jobs.filter((j) => j.source === board).length,
          };
  }
  return { ...p, sources };
}

// What the feeds adapter reports: jobs, plus feeds that failed.
export interface FeedsOutcome {
  jobs: NormalizedJob[];
  failed: Partial<Record<JobSource, string>>;
}

// Only feeds that ran for this search (present in p.sources) are touched.
export function applyFeedsResult(
  p: RunProgress,
  result: PromiseSettledResult<FeedsOutcome>,
): RunProgress {
  const sources = { ...p.sources };
  for (const feed of FEED_SOURCES) {
    const key = sourceKey(feed);
    if (!sources[key]) continue;
    const error =
      result.status === 'rejected'
        ? errorMessage(result.reason)
        : result.value.failed[feed];
    sources[key] =
      error !== undefined
        ? { status: 'FAILED', fetched: 0, error }
        : {
            status: 'DONE',
            fetched: (
              result as PromiseFulfilledResult<FeedsOutcome>
            ).value.jobs.filter((j) => j.source === feed).length,
          };
  }
  return { ...p, sources };
}

export const TOKENS_SKIPPED = 'Skipped: not enough Plato tokens';

// Paid sources the seeker's tokens did not cover read "skipped", not "0 found".
// A source that ran and found something keeps its count.
export function markTokenSkips(p: RunProgress, keys: SourceKey[]): RunProgress {
  const sources = { ...p.sources };
  for (const k of keys)
    if (sources[k]?.status === 'DONE' && sources[k].fetched === 0)
      sources[k] = { status: 'SKIPPED', fetched: 0, error: TOKENS_SKIPPED };
  return { ...p, sources };
}

// The local index never counts as a "source failure" for the run.
export function allSourcesFailed(p: RunProgress) {
  const keys: SourceKey[] = [
    'linkedin',
    ...ATS_SOURCES.map(([k]) => k),
    ...BOARD_SOURCES.map(sourceKey).filter((k) => p.sources[k]),
    ...FEED_SOURCES.map(sourceKey).filter((k) => p.sources[k]),
  ];
  return keys.every((k) => p.sources[k].status === 'FAILED');
}

// Target pool size per run; what the index already covers is subtracted
// from what we ask Apify for.
export const RUN_TARGET = 300;

export function remainingBudget(indexHits: number, target = RUN_TARGET) {
  return Math.max(0, target - indexHits);
}

// BM25 scores are unbounded; express each match relative to the seeker's
// best score so the UI can show "95% match".
export function toMatchPercent(
  score: number | null | undefined,
  maxScore: number | null | undefined,
): number {
  if (!score || !maxScore || maxScore <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((score / maxScore) * 100)));
}

export function matchLabel(
  percent: number,
): 'Excellent match' | 'Strong match' | 'Match' {
  if (percent >= 90) return 'Excellent match';
  if (percent >= 75) return 'Strong match';
  return 'Match';
}

// How far back sources are asked to search, and how recently a source must have seen a job for the
// list to treat it as still open. Not a cap on post age: an old posting still listed shows. Env override.
export const MAX_POSTING_AGE_DAYS = Math.max(
  1,
  Number(process.env.MAX_POSTING_AGE_DAYS) || 30,
);

// Many calls for one source: keep what succeeded, fail only when every call failed, so one bad
// Apify run (429, memory limit) never empties a whole source (it did with Promise.all).
export async function settledFlat<T>(calls: Promise<T[]>[]): Promise<T[]> {
  const out = await Promise.allSettled(calls);
  const ok = out.filter(
    (r): r is PromiseFulfilledResult<T[]> => r.status === 'fulfilled',
  );
  if (!ok.length && out.length) throw (out[0] as PromiseRejectedResult).reason;
  return ok.flatMap((r) => r.value);
}

export function postedCutoff(days = MAX_POSTING_AGE_DAYS, now = new Date()) {
  return new Date(now.getTime() - days * 86_400_000);
}

// Unknown dates are treated as stale: a posting we can't date can't be
// promised as "recent".
export function isFresh(
  job: { posted_at?: Date | null },
  days = MAX_POSTING_AGE_DAYS,
  now = new Date(),
) {
  return !!job.posted_at && job.posted_at >= postedCutoff(days, now);
}

// Location text that places a remote job nowhere in particular.
const ANYWHERE =
  /^\s*$|\b(remote|worldwide|anywhere|global|international|emea|mena|middle east|gcc|gulf|distributed|work from home|home[\s-]based|wfh)\b/i;

// A posting that says it will not sponsor a visa.
// The negation and "sponsor" in one clause ("No agencies please, we sponsor visas" is no refusal).
export const NO_SPONSOR =
  /\b(no|not|unable to|cannot|can't|won't|will not|do not|don't)\b[^.,;!?]{0,40}\b(visa )?sponsor(ship)?\b(?!\s+(is\s+)?(available|provided|offered))|\bwithout (visa )?sponsorship\b|\bmust (already )?(have|hold|possess) (the )?(right|authori[sz]ation) to work\b/i;

// New search's employment values -> what a posting says (match-facets jobTypeOf).
const EMPLOYMENT: Record<string, JobTypeKey[]> = {
  full_time: ['full'],
  part_time: ['part'],
  contract: ['contract', 'temporary'],
  freelance: ['contract'],
  internship: ['intern'],
  temporary: ['temporary'],
};
// The level a title states (levelOf), and the levels each choice rules out. An unlabelled title is kept.
// Recall first (owner 2026-12-04): a word only counts when it states the level. "Staff Accountant" is entry,
// "Account/Product/Sales Manager" can be, "Lead Generation" is a field, "Art Director" is mid.
const LEVEL_OUT: Record<NonNullable<DiscoveryQuery['level']>, RegExp> = {
  entry:
    /\b(senior|sr\.?|principal|director|vp|chief|head of)\b|\bstaff\s+(software|engineer|scientist|data|product|designer|developer)|\b(team|tech|technical)\s+lead\b|\blead\s+(engineer|developer|designer|architect|consultant|analyst|scientist|auditor|accountant)\b|\b(engineering|general|senior|regional|country|department)\s+manager\b/i,
  mid: /\b(intern(ship)?|trainee|graduate|principal|vp|chief|head of|director of|(managing|executive)\s+director)\b/i,
  senior: /\b(junior|jr\.?|intern(ship)?|trainee|graduate|entry[ -]level)\b/i,
};
const has = (text: string, word: string) =>
  new RegExp(
    `(^|[^a-z0-9])${word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`,
    'i',
  ).test(text);

export type SearchMiss =
  | 'place' // work mode or country
  | 'level'
  | 'employment'
  | 'pay'
  | 'visa'
  | 'posted'
  | 'keywords'
  | 'company'
  | 'salary';

type GateJob = Pick<
  NormalizedJob,
  'title' | 'location' | 'remote_type' | 'description'
> &
  Partial<
    Pick<
      NormalizedJob,
      'company' | 'job_type' | 'salary_max' | 'salary_currency' | 'posted_at'
    >
  >;
type GateQuery = Pick<DiscoveryQuery, 'remoteTypes' | 'countries'> &
  Partial<
    Pick<
      DiscoveryQuery,
      | 'jobTypes'
      | 'visaSponsorshipRequired'
      | 'level'
      | 'minMonthlyUsd'
      | 'residenceCountry'
      | 'postedWithinDays'
      | 'includeKeywords'
      | 'excludeKeywords'
      | 'excludeCompanies'
      | 'salaryShownOnly'
      | 'remoteAnywhere'
    >
  >;

// The search's own rules, applied to every job whatever source it came from: adapters search loosely (titles
// across all of Ashby, remote feeds from everywhere), so this is where every New search detail is enforced.
// Returns the first rule the job breaks, or null when it fits.
export function searchMiss(
  job: GateJob,
  query: GateQuery,
  now = Date.now(),
): SearchMiss | null {
  if (!fitsPlace(job, query)) return 'place';
  if (query.level && LEVEL_OUT[query.level].test(job.title)) return 'level';
  const wanted = (query.jobTypes ?? []).flatMap((t) => EMPLOYMENT[t] ?? []);
  // Every kind asked for (or none) is no rule; a posting that does not say its kind is kept.
  if (wanted.length && new Set(wanted).size < 5) {
    // A posting that states several kinds fits when any of them was asked for.
    const kinds = jobTypesOf({
      job_type: job.job_type ?? null,
      title: job.title,
    });
    if (kinds.length && !kinds.some((k) => wanted.includes(k)))
      return 'employment';
  }
  const pay = jobMonthlyUsd(job);
  if (query.salaryShownOnly && pay === null) return 'salary';
  if (query.minMonthlyUsd && pay !== null && pay < query.minMonthlyUsd)
    return 'pay';
  if (query.visaSponsorshipRequired && NO_SPONSOR.test(job.description ?? ''))
    return 'visa';
  // ponytail: an undated posting is kept (many boards give no date; the freshness cap already applies).
  if (
    query.postedWithinDays &&
    job.posted_at &&
    now - new Date(job.posted_at).getTime() >
      query.postedWithinDays * 86_400_000
  )
    return 'posted';
  const text = `${job.title}\n${job.description ?? ''}`;
  if (
    query.includeKeywords?.length &&
    !query.includeKeywords.some((k) => has(text, k))
  )
    return 'keywords';
  if (query.excludeKeywords?.some((k) => has(job.title, k))) return 'keywords';
  if (
    // Whole words: excluding "EY" must not drop Disney, nor "Meta" drop Metalworks.
    query.excludeCompanies?.some(
      (c) => !!c.trim() && has(job.company ?? '', c.trim()),
    )
  )
    return 'company';
  return null;
}

export const fitsSearch = (job: GateJob, query: GateQuery, now?: number) =>
  searchMiss(job, query, now) === null;

function fitsPlace(job: GateJob, query: GateQuery): boolean {
  // The description fills in a work mode the source's fields left out (work-mode.ts).
  const remoteType = workModeOf(job);
  const modes = query.remoteTypes;
  if (modes.length && !modes.includes('any')) {
    const mode = { REMOTE: 'remote', HYBRID: 'hybrid', ONSITE: 'onsite' }[
      remoteType as string
    ] as 'remote' | 'hybrid' | 'onsite' | undefined;
    // Unstated work mode is kept whatever was asked: the list shows it as "Work setup unclear".
    // Dropping it emptied remote-only searches (2026-12-04: most of 429 dropped postings never said).
    if (mode && !modes.includes(mode)) return false;
  }
  const where = job.location?.trim() ?? '';
  // A remote job that only takes people from elsewhere is out for someone who lives here.
  if (
    remoteType === 'REMOTE' &&
    query.residenceCountry &&
    excludesCountry(
      { title: job.title, description: `${where}. ${job.description ?? ''}` },
      [countryName(query.residenceCountry).toLowerCase()],
    )
  )
    return false;
  // Remote abroad: a company anywhere that hires from where the seeker lives. Region-limited ones that leave the
  // seeker out are already gone above (residence); without a residence, the target countries stand in for it.
  if (remoteType === 'REMOTE' && query.remoteAnywhere) {
    if (query.residenceCountry) return true;
    if (query.countries.length)
      return !excludesCountry(
        { title: job.title, description: `${where}. ${job.description ?? ''}` },
        query.countries.map((c) => countryName(c).toLowerCase()),
      );
  }
  if (!query.countries.length) return true;
  // "New York, NY; London, UK" / "Dubai | Riyadh": in when any of its places is a target country.
  const placed = where
    .split(/;|\s\|\s|\s\/\s/)
    .map((w) => (w.trim() ? resolveCountry(w) : null))
    .filter((c): c is string => !!c);
  if (placed.length) return placed.some((c) => query.countries.includes(c));
  // ponytail: an unplaced on-site location (a city we don't list) is kept; the country search put it there.
  if (remoteType !== 'REMOTE') return true;
  // Remote and placed in a city we don't know ("Buenos Aires"): likely that region only, dropped. The city
  // table (countries.ts) covers the Gulf/MENA and big hubs, so "Jeddah" or "Doha" now resolve instead.
  // Remote and placed nowhere ("Remote", "MENA", "Work from home"): kept unless the text limits it.
  if (!ANYWHERE.test(where)) return false;
  return !excludesCountry(
    { title: job.title, description: `${where}. ${job.description ?? ''}` },
    query.countries.map((c) => countryName(c).toLowerCase()),
  );
}
