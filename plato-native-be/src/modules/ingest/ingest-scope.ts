import type { Feed, Params } from './fantastic.client';

// What the engine pulls from Fantastic Jobs. Owner's rule (23 Dec 2026): Plato serves three countries,
// every kind of job in each: Egypt, Saudi Arabia, United Arab Emirates. Each pull runs on both feeds:
// JB (LinkedIn, the core source, minus what ATS already has) and ATS (company career sites).
export interface Pull {
  key: string;
  feed: Feed;
  enabled: boolean;
  params: Params; // the filters only; requestParams adds the rest
  nightlyCap: number; // hard ceiling of jobs in one night
  monthly: number; // measured jobs a month on 14 Dec 2026
  leftover?: boolean; // true = takes only what is left of the plan after the guaranteed pulls
  backfillDays?: number; // backfill only the jobs created in the last n days (default: all of 6m)
}

// Full English names, as Fantastic matches them ("UAE" or "EG" return nothing), in pull order.
export const COUNTRIES = ['Egypt', 'Saudi Arabia', 'United Arab Emirates'];
// New jobs a month per country, every kind (count endpoint, 23 Dec 2026): [ATS, JB]. About 91,100 in all.
const MONTHLY: Record<string, [number, number]> = {
  Egypt: [4_384, 18_953],
  'Saudi Arabia': [5_929, 12_290],
  'United Arab Emirates': [14_438, 35_111],
};

/** ['Egypt', 'Qatar'] → '"Egypt" OR "Qatar"' (Fantastic's location search). */
export const anyOf = (names: string[]) =>
  names.map((n) => `"${n}"`).join(' OR ');

// location_advanced (Boolean syntax): a name with a space goes in single quotes.
const group = (names: string[]) => {
  const terms = names.map((n) => (n.includes(' ') ? `'${n}'` : n));
  return terms.length > 1 ? `(${terms.join(' | ')})` : terms[0];
};
/** In any of `include` and in none of `exclude`: "Germany & !(Egypt | 'Saudi Arabia')". */
export const onlyIn = (include: string[], exclude: string[]) =>
  `${group(include)} & !${group(exclude)}`;

// monthly / 30, x2 for daily swings.
const cap = (monthly: number) => Math.ceil((monthly / 30) * 2);

// The array order is the priority: the engine runs the pulls top to bottom and stops when the
// monthly cap is reached, so earlier pulls always get their jobs first.
// No job is paid for twice, by construction: each country's pull excludes the countries before it
// (a job posted in Cairo and Dubai comes once, with Egypt). The spec asserts this.
// 1. Egypt is guaranteed: everything new is fetched each night (its backfill is done).
// 2. Saudi Arabia, then the UAE, share what the plan has left after Egypt's reserve, newest first, each
//    night (ingest-budget.ts leftoverAllowance). On 23 Dec 2026 that was about 1,200 a night for the rest of
//    the cycle (40,073 left); from a fresh cycle (100,000) it covers all their new jobs (about 2,260 a night).
//    Smallest first, so what one leaves passes down to the UAE's LinkedIn feed, the largest.
// Their one-time backfill (backfillLeftovers) runs only when the owner starts a backfill by hand.
// Dropped on 23 Dec 2026: remote jobs with no country, in five other Arab countries and in six
// foreign ones. Jobs already stored from them stay; nothing is deleted.
const egypt = (feed: Feed): Pull => ({
  key: 'egypt',
  feed,
  enabled: true,
  params: { location: anyOf(['Egypt']) },
  monthly: MONTHLY.Egypt[feed === 'ATS' ? 0 : 1],
  nightlyCap: feed === 'ATS' ? 300 : 1300,
});
const gulf = (country: string, feed: Feed): Pull => {
  const monthly = MONTHLY[country][feed === 'ATS' ? 0 : 1];
  return {
    key: country.toLowerCase().replace(/ /g, '-'),
    feed,
    enabled: true,
    params: {
      location_advanced: onlyIn(
        [country],
        COUNTRIES.slice(0, COUNTRIES.indexOf(country)),
      ),
    },
    monthly,
    nightlyCap: cap(monthly),
    leftover: true,
  };
};
export const PULLS: Pull[] = [
  egypt('JB'),
  egypt('ATS'),
  gulf('Saudi Arabia', 'ATS'),
  gulf('Saudi Arabia', 'JB'),
  gulf('United Arab Emirates', 'ATS'),
  gulf('United Arab Emirates', 'JB'),
];

// One night only (owner, 1 Jan 2027): on the nightly of 2 Jan 2027 (UTC) Saudi Arabia rests, the UAE takes
// all that is left after Egypt, its remote and hybrid jobs before its on-site ones, and the safety margin is
// 1,000. Every other night is untouched. Saudi Arabia's watermark does not move, so the next night's slice
// starts where its last one ended. Safe to delete after that date.
export const isUaeNight = (now: Date) =>
  now.toISOString().startsWith('2027-01-02');
export const UAE_NIGHT_MARGIN = 1000;
const UAE_FIRST = 'Remote Solely,Remote OK,Hybrid';
export const takesAllItCan = (p: Pull) =>
  p.params.ai_work_arrangement === UAE_FIRST;
export const uaeNightPulls = (): Pull[] =>
  [UAE_FIRST, 'On-site'].flatMap((ai_work_arrangement) =>
    PULLS.filter((p) => p.key === 'united-arab-emirates').map((p) => ({
      ...p,
      params: { ...p.params, ai_work_arrangement },
    })),
  );

// Above the plan's 100,000 Fantastic keeps serving and bills each extra job, so the stop is ours.
// Unset or not a number = 100,000; "0" means 0 (nothing is bought).
export const monthlyJobCap = () => {
  const v = process.env.FANTASTIC_MONTHLY_JOB_CAP?.trim();
  const n = Number(v);
  return v && isFinite(n) && n >= 0 ? n : 100_000;
};

/** The full query for one page of a pull: its filters plus what every list request shares. */
export function requestParams(
  pull: Pull,
  opts: { timeFrame: string; cursor?: string },
): Params {
  return {
    ...pull.params,
    time_frame: opts.timeFrame,
    limit: '1000', // fewest requests
    description_format: 'html', // without it there is no description at all
    ...(opts.cursor ? { cursor: opts.cursor } : {}),
    ...(pull.feed === 'ATS'
      ? { include_basic_organization_details: 'true' }
      : { source: 'linkedin', exclude_ats_duplicate: 'true' }),
  };
}
