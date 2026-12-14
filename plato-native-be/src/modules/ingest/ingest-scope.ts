import type { Feed, Params } from './fantastic.client';

// What the engine pulls from Fantastic Jobs. Owner's rule: Egypt = every job;
// the other 12 named countries = remote jobs only. Each pull runs on both feeds:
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

// Full English names, as Fantastic matches them ("UAE" or "EG" return nothing).
// Each returned a non-zero count on 14 Dec 2026.
export const ARAB_COUNTRIES = [
  'Saudi Arabia',
  'United Arab Emirates',
  'Qatar',
  'Kuwait',
  'Oman',
  'Bahrain',
];
// The owner's order; it is the order they are pulled in.
export const FOREIGN_COUNTRIES = [
  'Germany',
  'Netherlands',
  'United Kingdom',
  'Ireland',
  'Canada',
  'United States',
];
// Remote jobs a month per foreign country (14 Dec 2026): [ATS, JB]. About 594,000 in all.
const FOREIGN_MONTHLY: Record<string, [number, number]> = {
  Germany: [8_397, 38_725],
  Netherlands: [1_650, 5_359],
  'United Kingdom': [6_338, 28_747],
  Ireland: [1_409, 5_027],
  Canada: [7_557, 41_787],
  'United States': [122_536, 326_765],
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

const REMOTE = 'Remote Solely,Remote OK';
// monthly / 30, x2 for daily swings.
const cap = (monthly: number) => Math.ceil((monthly / 30) * 2);

// The array order is the priority: the engine runs the pulls top to bottom and
// stops when the monthly cap is reached, so earlier pulls always get their jobs first.
// No job is paid for twice, by construction: pull 2 takes only jobs with no location
// (has_no_location never works with location), and every pull from 3 on excludes
// Egypt and every country of the pulls before it. The spec asserts this.
// The negated form with quoted names was checked on the count endpoint on 14 Dec 2026;
// "X & !(…)" is the documented syntax but not yet checked live. The free count preview
// (GET admin/ingest/preview) is run by hand before the first paid run to confirm it;
// nothing in the engine waits for it.
// Pulls 1-3 are guaranteed (about 45,350 a month): everything new is fetched each night.
export const PULLS: Pull[] = [
  // 1. Egypt, every job.
  {
    key: 'egypt',
    feed: 'JB',
    enabled: true,
    params: { location: anyOf(['Egypt']) },
    monthly: 19_065,
    nightlyCap: 1300,
  },
  {
    key: 'egypt',
    feed: 'ATS',
    enabled: true,
    params: { location: anyOf(['Egypt']) },
    monthly: 4_134,
    nightlyCap: 300,
  },

  // 2. Remote jobs not tied to any country.
  {
    key: 'remote-anywhere',
    feed: 'JB',
    enabled: true,
    params: { has_no_location: 'true', ai_work_arrangement: REMOTE },
    monthly: 1_042,
    nightlyCap: 100,
  },
  {
    key: 'remote-anywhere',
    feed: 'ATS',
    enabled: true,
    params: { has_no_location: 'true', ai_work_arrangement: REMOTE },
    monthly: 9_623,
    nightlyCap: 650,
    backfillDays: 31, // its 6m backlog is large and mostly stale: the last month only
  },

  // 3. Remote jobs in the six Arab countries.
  {
    key: 'arab-remote',
    feed: 'JB',
    enabled: true,
    params: {
      location_advanced: onlyIn(ARAB_COUNTRIES, ['Egypt']),
      ai_work_arrangement: REMOTE,
    },
    monthly: 10_499,
    nightlyCap: 700,
  },
  {
    key: 'arab-remote',
    feed: 'ATS',
    enabled: true,
    params: {
      location_advanced: onlyIn(ARAB_COUNTRIES, ['Egypt']),
      ai_work_arrangement: REMOTE,
    },
    monthly: 987,
    nightlyCap: 100,
  },

  // 4. Remote jobs in the six foreign countries, one pull per country. Six times the
  // plan, so these take a capped subset: the engine shares out what the plan has
  // left after pulls 1-3, and nightlyCap is only a ceiling.
  ...FOREIGN_COUNTRIES.flatMap((country, i) => {
    const [ats, jb] = FOREIGN_MONTHLY[country];
    const params = {
      location_advanced: onlyIn(
        [country],
        ['Egypt', ...ARAB_COUNTRIES, ...FOREIGN_COUNTRIES.slice(0, i)],
      ),
      ai_work_arrangement: REMOTE,
    };
    const pull = (feed: Feed, monthly: number): Pull => ({
      key: `foreign-remote:${country.toLowerCase().replace(/ /g, '-')}`,
      feed,
      enabled: true,
      params,
      monthly,
      nightlyCap: Math.min(1000, cap(monthly)),
      leftover: true,
    });
    return [pull('JB', jb), pull('ATS', ats)];
  }),
];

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
