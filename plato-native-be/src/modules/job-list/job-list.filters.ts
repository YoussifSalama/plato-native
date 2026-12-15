import { Prisma } from '@prisma/client';
import { cityOf, resolveCountry } from '../discovery/countries';

// The Jobs page filters (design board 2b): every group can hold several values (OR inside a group, AND across
// groups). boardWhere turns them into database conditions, so the list pages over every match with no row cap;
// the *Of helpers below say the same thing about one job (tests, and anything that labels a row).

export const BOARD_STYLES = ['REMOTE', 'HYBRID', 'ONSITE'] as const;
export const BOARD_LEVELS = [
  'entry',
  'mid',
  'senior',
  'lead',
  'director',
] as const;
export const BOARD_JOB_TYPES = [
  'full',
  'part',
  'contract',
  'freelance',
  'intern',
] as const;
export type BoardStyle = (typeof BOARD_STYLES)[number];
export type BoardLevel = (typeof BOARD_LEVELS)[number];
export type BoardJobType = (typeof BOARD_JOB_TYPES)[number];

export interface ListFilters {
  places?: string[];
  styles?: BoardStyle[];
  levels?: BoardLevel[];
  jobTypes?: BoardJobType[];
  easyApply?: boolean;
}

// The fields read here. Job-index rows also carry cities, country_codes, experience_level (years band) and
// employment_types; other rows only have the posting text.
export interface ListJob {
  title: string;
  job_type: string | null;
  location: string | null;
  remote_type: string;
  easy_apply?: boolean | null;
  cities?: string[] | null;
  country_codes?: string[] | null;
  experience_level?: string | null;
  employment_types?: string[] | null;
}

// --- level -------------------------------------------------------------------------------------------------------
// The title's own words decide first (director > lead > entry > senior); a title that says nothing takes the
// index's years band (0-2 entry, 2-5 mid, 5-10 and 10+ senior), and with no band it is mid.
const DIRECTOR = [
  'director',
  'vice president',
  'chief',
  'head of',
  'c-level',
  'cxo',
];
const LEAD = ['lead', 'manager', 'principal', 'supervisor'];
const ENTRY = ['junior', 'entry', 'internship', 'graduate', 'trainee'];
const SENIOR = ['senior', 'sr.', 'sr ', 'staff', 'architect'];
const BAND_LEVEL: Record<string, BoardLevel> = {
  '0-2': 'entry',
  '2-5': 'mid',
  '5-10': 'senior',
  '10+': 'senior',
};

const lower = (s: string | null | undefined) => (s ?? '').toLowerCase();
const hasAny = (text: string, words: string[]) =>
  words.some((w) => text.includes(w));
// "VP", "VP of Sales", "Sales VP", "SVP" but not "VPN Engineer".
const vp = (t: string) => t === 'vp' || t.includes('vp ') || t.endsWith(' vp');
// "Intern", "Marketing Intern", "Intern - Finance", "Internship" but not "Internal Auditor".
const INTERN_RX = /\bintern(ship)?s?\b/i;

export function boardLevelOf(
  job: Pick<ListJob, 'title' | 'experience_level'>,
): BoardLevel {
  const t = lower(job.title);
  if (vp(t) || hasAny(t, DIRECTOR)) return 'director';
  if (hasAny(t, LEAD)) return 'lead';
  if (hasAny(t, ENTRY) || INTERN_RX.test(t)) return 'entry';
  if (hasAny(t, SENIOR)) return 'senior';
  return BAND_LEVEL[job.experience_level ?? ''] ?? 'mid';
}

export function boardStyleOf(
  job: Pick<ListJob, 'remote_type'>,
): BoardStyle | null {
  return (BOARD_STYLES as readonly string[]).includes(job.remote_type)
    ? (job.remote_type as BoardStyle)
    : null;
}

// --- job type ----------------------------------------------------------------------------------------------------
const TYPE_TEXT: Record<Exclude<BoardJobType, 'intern'>, [string, string?]> = {
  full: ['full', 'FULL_TIME'],
  part: ['part', 'PART_TIME'],
  contract: ['contract', 'CONTRACTOR'],
  freelance: ['freelanc'],
};

const isIntern = (
  job: Pick<ListJob, 'title' | 'job_type' | 'employment_types'>,
) =>
  lower(job.job_type).includes('intern') ||
  (job.employment_types ?? []).includes('INTERN') ||
  INTERN_RX.test(job.title);

export function boardJobTypesOf(
  job: Pick<ListJob, 'title' | 'job_type' | 'employment_types'>,
): BoardJobType[] {
  const out: BoardJobType[] = [];
  const text = lower(job.job_type);
  const kinds = job.employment_types ?? [];
  if (text.includes('freelanc')) out.push('freelance');
  if (isIntern(job)) return [...out, 'intern'];
  for (const k of ['full', 'part', 'contract'] as const) {
    const [word, kind] = TYPE_TEXT[k];
    if (
      text.includes(word) ||
      kinds.some((x) => x.toLowerCase().includes(word)) ||
      (kind && kinds.includes(kind))
    )
      out.push(k);
  }
  return out;
}

// --- place -------------------------------------------------------------------------------------------------------
const titleCase = (s: string) =>
  s
    .toLowerCase()
    .replace(
      /(^|[\s-])([a-z])/g,
      (_, a: string, b: string) => a + b.toUpperCase(),
    );

// A country name ("Egypt", "UAE") also matches every job in that country, wherever its first place is.
const countryOfPlace = (p: string) => (cityOf(p) ? null : resolveCountry(p));

export function placeMatches(
  job: Pick<ListJob, 'location' | 'cities' | 'country_codes'>,
  place: string,
) {
  const p = place.trim().toLowerCase();
  if (!p) return true;
  if (lower(job.location).includes(p)) return true;
  if ((job.cities ?? []).some((c) => c.toLowerCase() === p)) return true;
  const code = countryOfPlace(place.trim());
  return !!code && (job.country_codes ?? []).includes(code);
}

export function keepJob(job: ListJob, f: ListFilters): boolean {
  if (f.easyApply && !job.easy_apply) return false;
  if (f.places?.length && !f.places.some((p) => placeMatches(job, p)))
    return false;
  if (f.styles?.length) {
    const s = boardStyleOf(job);
    if (!s || !f.styles.includes(s)) return false;
  }
  if (f.levels?.length && !f.levels.includes(boardLevelOf(job))) return false;
  if (f.jobTypes?.length) {
    const types = boardJobTypesOf(job);
    if (!types.some((t) => f.jobTypes!.includes(t))) return false;
  }
  return true;
}

// --- the same rules as database conditions -----------------------------------------------------------------------
type W = Prisma.JobWhereInput;
// Prisma on Mongo sends an insensitive `contains` as a regex without escaping it: "intern)" was an invalid regex and
// every Entry / Mid / Senior filter failed with a 500 (15 Dec). Escape the words so they match as plain text.
const escapeRx = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const titleHas = (w: string): W => ({
  title: { contains: escapeRx(w), mode: 'insensitive' },
});
const anyTitle = (words: string[]): W => ({ OR: words.map(titleHas) });
const VP: W = {
  OR: [
    { title: { equals: 'vp', mode: 'insensitive' } },
    titleHas('vp '),
    { title: { endsWith: ' vp', mode: 'insensitive' } },
  ],
};
const INTERN_TITLE: W = {
  OR: [
    ...[
      'internship',
      'intern ',
      'interns ',
      'intern,',
      'intern)',
      'intern-',
      'intern/',
    ].map(titleHas),
    { title: { endsWith: 'intern', mode: 'insensitive' } },
    { title: { endsWith: 'interns', mode: 'insensitive' } },
  ],
};
const D: W = { OR: [VP, anyTitle(DIRECTOR)] };
const L: W = anyTitle(LEAD);
const E: W = { OR: [anyTitle(ENTRY), INTERN_TITLE] };
const S: W = anyTitle(SENIOR);
const plain: W = { AND: [{ NOT: D }, { NOT: L }, { NOT: E }, { NOT: S }] };
const band = (values: string[]): W => ({ experience_level: { in: values } });
const NO_BAND: W = {
  OR: [{ experience_level: null }, { experience_level: { isSet: false } }],
};

export function levelWhere(level: BoardLevel): W {
  switch (level) {
    case 'director':
      return D;
    case 'lead':
      return { AND: [{ NOT: D }, L] };
    case 'entry':
      return {
        AND: [
          { NOT: D },
          { NOT: L },
          { OR: [E, { AND: [plain, band(['0-2'])] }] },
        ],
      };
    case 'senior':
      return {
        OR: [
          { AND: [{ NOT: D }, { NOT: L }, { NOT: E }, S] },
          { AND: [plain, band(['5-10', '10+'])] },
        ],
      };
    default:
      return {
        AND: [
          plain,
          {
            OR: [
              band(['2-5']),
              NO_BAND,
              { experience_level: { notIn: Object.keys(BAND_LEVEL) } },
            ],
          },
        ],
      };
  }
}

const INTERN: W = {
  OR: [
    { job_type: { contains: 'intern', mode: 'insensitive' } },
    { employment_types: { has: 'INTERN' } },
    INTERN_TITLE,
  ],
};

export function jobTypeWhere(type: BoardJobType): W {
  if (type === 'intern') return INTERN;
  const [word, kind] = TYPE_TEXT[type];
  const hit: W = {
    OR: [
      { job_type: { contains: word, mode: 'insensitive' } },
      ...(kind ? [{ employment_types: { has: kind } }] : []),
    ],
  };
  return type === 'freelance' ? hit : { AND: [{ NOT: INTERN }, hit] };
}

export function placeWhere(place: string): W {
  const p = place.trim();
  const code = countryOfPlace(p);
  return {
    OR: [
      { location: { contains: escapeRx(p), mode: 'insensitive' } },
      { cities: { has: p } },
      { cities: { has: titleCase(p) } },
      ...(code ? [{ country_codes: { has: code } }] : []),
    ],
  };
}

/** The board's filters as job conditions for DiscoveryService.getMatches (MatchFilters.jobWhere). */
export function boardWhere(f: ListFilters): W[] {
  const out: W[] = [];
  if (f.easyApply) out.push({ easy_apply: true });
  if (f.styles?.length) out.push({ remote_type: { in: f.styles } });
  if (f.places?.length) out.push({ OR: f.places.map(placeWhere) });
  if (f.levels?.length) out.push({ OR: f.levels.map(levelWhere) });
  if (f.jobTypes?.length) out.push({ OR: f.jobTypes.map(jobTypeWhere) });
  return out;
}
