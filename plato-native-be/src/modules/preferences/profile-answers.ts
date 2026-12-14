import { z } from 'zod';
import { onboardingOptions } from '../../common/onboarding-options';
import { webUrl } from './preferences.schema';

// Onboarding step 2, "Your Plato profile" (design board 1b): 5 groups, 25 questions shown (the API still takes all 36 keys; the job wishes moved to Jobs → searches). The screen speaks
// in the design's own labels ("Lead / Manager", "Egypt + Gulf"); this file turns them into the fields
// search, apply and the extension already read (JobSeekerPreference, JobSeeker.apply_facts,
// JobSeekerLanguage), and back. '' is an unanswered question.

type Pairs = readonly (readonly [string, string])[];
const labelOf = (pairs: Pairs, value: string | null | undefined) =>
  pairs.find(([, v]) => v === value)?.[0] ?? '';
const valueOf = (pairs: Pairs, label: string) =>
  pairs.find(([l]) => l === label)?.[1] ?? null;
const labels = (pairs: Pairs) =>
  pairs.map(([l]) => l) as unknown as [string, ...string[]];

export const LEVEL = [
  ['Entry', 'entry'],
  ['Mid', 'mid'],
  ['Senior', 'senior'],
  ['Lead / Manager', 'lead'],
  ['Director+', 'director_plus'],
] as const;
// Older single values, shown as the nearest of the five.
const LEVEL_ALIAS: Record<string, string> = {
  internship: 'entry',
  manager: 'lead',
  executive: 'director_plus',
};
export const JOB_TYPE = [
  ['Full-time', 'full_time'],
  ['Part-time', 'part_time'],
  ['Contract', 'contract'],
  ['Freelance', 'freelance'],
  ['Internship', 'internship'],
] as const;
export const WORK_STYLE = [
  ['Remote', 'remote'],
  ['Hybrid', 'hybrid'],
  ['On-site', 'onsite'],
] as const;
export const WHEN = [
  ['Within 2 weeks', 'within_2_weeks'],
  ['Within a month', 'within_month'],
  ['In 1–3 months', 'in_1_3_months'],
  ['Just exploring', 'exploring'],
] as const;
export const NEGOTIABLE = [
  ['Negotiable', 'Yes'],
  ['Not negotiable', 'No'],
] as const;
export const COMPANY_SIZE = [
  ['Startup', 'startup'],
  ['Mid-size', 'mid_size'],
  ['Large company', 'large'],
  ['Any size', 'any'],
] as const;
export const WORK_LANGUAGE = [
  ['English', 'english'],
  ['Arabic', 'arabic'],
  ['Either', 'either'],
] as const;
// The design's seven, as the industry values search already filters by.
export const INDUSTRY = [
  ['Software & SaaS', 'software'],
  ['Telecommunications', 'telecom'],
  ['Fintech', 'fintech'],
  ['E-commerce', 'ecommerce'],
  ['Consulting', 'consulting'],
  ['Banking', 'finance'],
  ['Logistics', 'logistics'],
] as const;
export const YEARS = [
  ['0–2', '0-2'],
  ['3–5', '3-5'],
  ['6–10', '6-10'],
  ['10+', '10+'],
] as const;
export const NOTICE = [
  ['Now', 'immediately'],
  ['2 weeks', 'two_weeks'],
  ['1 month', 'one_month'],
] as const;
export const MILITARY = [
  ['Completed', 'Completed'],
  ['Exempted', 'Exempted'],
  ['Postponed', 'Postponed'],
  ["Doesn't apply", 'Not applicable'],
] as const;
export const TRAVEL = [
  ['None', 'No travel'],
  ['Up to 25%', 'Up to 25%'],
  ['Up to 50%', 'Up to 50%'],
  ['Any', 'Any'],
] as const;
const same = (...xs: string[]) => xs.map((x) => [x, x] as const);
export const GENDER = same('Male', 'Female');
export const MARITAL = same('Single', 'Married', 'Prefer not to say');
export const DEGREE = same('High school', "Bachelor's", "Master's", 'PhD');
export const YES_NO = same('Yes', 'No');
export const SHIFTS = same('Yes', 'Sometimes', 'No');
export const LANGUAGE_LEVELS = ['Basic', 'Good', 'Fluent', 'Native'] as const;
export const REFERENCES = ['Available on request', 'Add people'] as const;
export const WORK_RIGHTS = ['Egypt', 'Egypt + Gulf', 'Other'] as const;
export const VISA = ['No', 'Outside Egypt', 'Yes'] as const;
export const RELOCATE = [
  'No',
  'Gulf only',
  'Anywhere',
  'Specific places',
] as const;

const GULF = [
  'Saudi Arabia',
  'United Arab Emirates',
  'Qatar',
  'Kuwait',
  'Bahrain',
  'Oman',
];
const GULF_NOTE = 'Gulf countries only';
const OUTSIDE_NOTE = 'Only for jobs outside Egypt';

export interface ProfileAnswers {
  // The job
  titles: string[];
  level: string[];
  type: string[];
  style: string[];
  places: string[];
  when: string;
  // Pay and companies
  pay: string;
  neg: string;
  size: string;
  lang: string;
  inds: string[];
  wish: string[]; // followed companies (JobAlert COMPANY), changed through the alerts API
  avoid: string[];
  // About you
  dob: string;
  gender: string;
  marital: string;
  nationality: string[];
  address: string;
  photo: boolean; // User.avatar_key, uploaded through POST /auth/me/photo
  // Education and languages
  degree: string;
  grad: string;
  langs2: { name: string; level: string }[];
  // Experience and links
  years: string;
  cur: string;
  linkedin: string;
  site: string;
  refs: string;
  // Work rights
  work: string;
  visa: string;
  military: string;
  license: string;
  car: string;
  check: string;
  // Availability
  notice: string;
  relocate: string;
  travel: string;
  shifts: string;
}

// What "Other", "Add people" and "Specific places" open a box for.
export interface OtherAnswers {
  refs: string;
  work: string;
  notice: string;
  relocate: string;
}

const choice = (all: readonly string[]) =>
  z.union([z.literal(''), z.enum(all as [string, ...string[]])]);
const many = (all: readonly string[]) =>
  z.array(z.enum(all as [string, ...string[]])).max(all.length);
const text = (max: number) => z.string().trim().max(max);
const tags = (max: number, each = 120) =>
  z.array(z.string().trim().min(1).max(each)).max(max);

export const profileAnswersSchema = z.object({
  answers: z.object({
    titles: tags(30),
    level: many(labels(LEVEL)),
    type: many(labels(JOB_TYPE)),
    style: many(labels(WORK_STYLE)),
    places: tags(30),
    when: choice(labels(WHEN)),
    pay: text(120),
    neg: choice(labels(NEGOTIABLE)),
    size: choice(labels(COMPANY_SIZE)),
    lang: choice(labels(WORK_LANGUAGE)),
    inds: many(labels(INDUSTRY)),
    avoid: tags(10, 60),
    dob: text(40),
    gender: choice(labels(GENDER)),
    marital: choice(labels(MARITAL)),
    nationality: tags(5, 60),
    address: text(200),
    degree: choice(labels(DEGREE)),
    grad: text(60),
    langs2: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(40),
          level: choice(LANGUAGE_LEVELS),
        }),
      )
      .max(15),
    years: choice(labels(YEARS)),
    cur: text(80),
    linkedin: text(300),
    site: text(300),
    refs: choice(REFERENCES),
    work: choice(WORK_RIGHTS),
    visa: choice(VISA),
    military: choice(labels(MILITARY)),
    license: choice(labels(YES_NO)),
    car: choice(labels(YES_NO)),
    check: choice(labels(YES_NO)),
    notice: choice([...labels(NOTICE), 'Other']),
    relocate: choice(RELOCATE),
    travel: choice(labels(TRAVEL)),
    shifts: choice(labels(SHIFTS)),
  }),
  other: z.object({
    refs: text(300),
    work: text(300),
    notice: text(60),
    relocate: text(120),
  }),
  // Profile's "edit" opens this screen too; the default confirms (what "onboarding done" reads).
  confirm: z.boolean().optional(),
  // Profile → Form answers, "I don't have one": questions answered as none. Absent keeps what is saved.
  skipped: z.array(z.string().trim().max(20)).max(40).optional(),
});
export type ProfileAnswersInput = z.infer<typeof profileAnswersSchema>;

// --- money: "4,500 USD a month", "$60k a year", "30,000 EGP" ---

const CURRENCIES = new Set(onboardingOptions.currencies.map((c) => c.value));
const SYMBOLS: [RegExp, string][] = [
  [/\$/, 'USD'],
  [/€/, 'EUR'],
  [/£/, 'GBP'],
  [/\b(dollars?)\b/i, 'USD'],
  [/\b(euros?)\b/i, 'EUR'],
  [/\b(egyptian pounds?|le|l\.e\.?|pounds? egyptian|جنيه)\b/i, 'EGP'],
  [/\b(riyals?|saudi riyals?)\b/i, 'SAR'],
  [/\b(dirhams?)\b/i, 'AED'],
];
export function parseMoney(raw: string): {
  amount: number | null;
  currency: string | null;
  period: 'MONTHLY' | 'YEARLY';
} {
  const s = raw.trim();
  const m = s
    .replace(/(\d),(?=\d{3})/g, '$1')
    .match(/(\d+(?:\.\d+)?)\s*(k)?\b/i);
  const amount = m
    ? Math.round(Number(m[1]) * (m[2] ? 1000 : 1)) || null
    : null;
  const code = s
    .toUpperCase()
    .match(/\b[A-Z]{3}\b/g)
    ?.find((c) => CURRENCIES.has(c));
  const currency = code ?? SYMBOLS.find(([re]) => re.test(s))?.[1] ?? null;
  const period =
    /\b(year|yearly|annual|annually|annum|yr|p\.?a\.?)\b|\/\s*y(ea)?r?\b/i.test(
      s,
    )
      ? 'YEARLY'
      : 'MONTHLY';
  return { amount, currency, period };
}

// --- date of birth: forms want the exact date; the screen takes "14 March 1999" ---

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
export function dobToFact(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return s;
  const d = new Date(t);
  const y = d.getFullYear();
  if (y < 1900 || y > new Date().getFullYear()) return s;
  return `${y}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function dobFromFact(fact: unknown): string {
  if (typeof fact !== 'string') return '';
  const m = fact.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : fact;
}

// "Bachelor of Science in ..." -> "Bachelor's"; the highest of the CV's degrees.
const DEGREE_RANK: [RegExp, string][] = [
  [/\b(ph\.?\s?d|doctor(ate)?|dphil)\b/i, 'PhD'],
  [/\b(master|m\.?sc|mba|m\.?a\.?|m\.?eng|meng|mphil|llm)\b/i, "Master's"],
  [
    /\b(bachelor|b\.?sc|b\.?a\.?|b\.?eng|beng|b\.?com|llb|licen[cs]e|undergraduate)\b/i,
    "Bachelor's",
  ],
  [/\b(high school|secondary|thanaweya|diploma)\b/i, 'High school'],
];
export function highestDegree(degrees: string[]): string {
  for (const [re, label] of DEGREE_RANK)
    if (degrees.some((d) => re.test(d))) return label;
  return '';
}

// A CV's free-text proficiency ("Professional working") as one of the four levels.
export function languageLevel(p: string | null | undefined): string {
  if (!p) return '';
  if (LANGUAGE_LEVELS.includes(p as (typeof LANGUAGE_LEVELS)[number])) return p;
  if (/native|mother|first language/i.test(p)) return 'Native';
  if (
    /fluent|full professional|bilingual|proficient|advanced|\bc[12]\b/i.test(p)
  )
    return 'Fluent';
  if (
    /good|intermediate|professional|working|conversational|\bb[12]\b/i.test(p)
  )
    return 'Good';
  if (/basic|beginner|elementary|limited|\ba[12]\b/i.test(p)) return 'Basic';
  return '';
}

const yearsLabel = (v: string | null) => {
  if (!v) return '';
  const exact = labelOf(YEARS, v);
  if (exact) return exact;
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return '';
  return n < 3 ? '0–2' : n < 6 ? '3–5' : n < 10 ? '6–10' : '10+';
};

const formatPay = (p: Prefs) =>
  p.salary_text ??
  (p.salary_max
    ? `${p.salary_max.toLocaleString('en-US')}${p.salary_currency ? ` ${p.salary_currency}` : ''} a ${p.salary_period === 'YEARLY' ? 'year' : 'month'}`
    : '');

const sameSet = (a: string[], b: string[]) => {
  const norm = (xs: string[]) =>
    [...new Set(xs.map((x) => x.trim().toLowerCase()))].sort().join('|');
  return norm(a) === norm(b);
};

type Prefs = {
  source: string;
  roles: string[];
  seniority: string | null;
  seniority_levels: string[];
  preferred_job_types: string[];
  work_setup: string[];
  preferred_locations: string[];
  preferred_industries: string[];
  start_timeline: string | null;
  salary_text: string | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string;
  company_size: string | null;
  work_language: string | null;
  avoid_words: string[];
  years_experience: string | null;
  linkedin_url: string | null;
  portfolio_url: string | null;
  work_authorization: string[];
  visa_sponsorship_required: boolean;
  sponsorship_note: string | null;
  availability: string | null;
  willing_to_relocate: boolean;
  relocation_note: string | null;
};
type Facts = Record<string, unknown>;
const fact = (f: Facts, k: string) => (typeof f[k] === 'string' ? f[k] : '');

export function readAnswers(
  p: Prefs,
  facts: Facts,
  ctx: {
    languages: { language: string; proficiency: string | null }[];
    degrees: string[];
    hasPhoto: boolean;
    wish: string[];
  },
): { answers: ProfileAnswers; other: OtherAnswers } {
  const other: OtherAnswers = { refs: '', work: '', notice: '', relocate: '' };
  // The two yes/no flags default to false: "No" only once the seeker has saved this screen.
  const confirmed = p.source === 'USER_CONFIRMED';

  const levels = (
    p.seniority_levels.length
      ? p.seniority_levels
      : p.seniority
        ? [p.seniority]
        : []
  ).map((v) => LEVEL_ALIAS[v] ?? v);
  const style = p.work_setup.includes('any')
    ? WORK_STYLE.map(([, v]) => v)
    : p.work_setup;

  let work = '';
  const auth = p.work_authorization;
  if (auth.length) {
    if (sameSet(auth, ['Egypt']) || sameSet(auth, ['EG'])) work = 'Egypt';
    else if (sameSet(auth, ['Egypt', ...GULF])) work = 'Egypt + Gulf';
    else {
      work = 'Other';
      other.work = auth.join(', ');
    }
  }

  const visa = !p.visa_sponsorship_required
    ? confirmed
      ? 'No'
      : ''
    : p.sponsorship_note?.startsWith('Only for jobs outside')
      ? 'Outside Egypt'
      : 'Yes';

  let relocate = '';
  if (!p.willing_to_relocate) relocate = confirmed ? 'No' : '';
  else if (p.relocation_note === GULF_NOTE) relocate = 'Gulf only';
  else if (!p.relocation_note) relocate = 'Anywhere';
  else {
    relocate = 'Specific places';
    other.relocate = p.relocation_note;
  }

  let notice = labelOf(NOTICE, p.availability);
  if (!notice && p.availability) {
    notice = 'Other';
    other.notice =
      p.availability === 'three_plus_months' ? '3+ months' : p.availability;
  }

  let refs = fact(facts, 'references');
  if (refs && refs !== 'Available on request') {
    other.refs = refs;
    refs = 'Add people';
  }

  const travelFact = fact(facts, 'travel');
  return {
    other,
    answers: {
      titles: p.roles,
      level: LEVEL.filter(([, v]) => levels.includes(v)).map(([l]) => l),
      type: JOB_TYPE.filter(([, v]) => p.preferred_job_types.includes(v)).map(
        ([l]) => l,
      ),
      style: WORK_STYLE.filter(([, v]) => style.includes(v)).map(([l]) => l),
      places: p.preferred_locations,
      when: labelOf(WHEN, p.start_timeline),
      pay: formatPay(p),
      neg: labelOf(NEGOTIABLE, fact(facts, 'salary_negotiable')),
      size: labelOf(COMPANY_SIZE, p.company_size),
      lang: labelOf(WORK_LANGUAGE, p.work_language),
      inds: INDUSTRY.filter(([, v]) => p.preferred_industries.includes(v)).map(
        ([l]) => l,
      ),
      wish: ctx.wish,
      avoid: p.avoid_words,
      dob: dobFromFact(facts.date_of_birth),
      gender: labelOf(GENDER, fact(facts, 'gender')),
      marital: labelOf(MARITAL, fact(facts, 'marital_status')),
      nationality: fact(facts, 'nationality')
        .split(/\s*,\s*/)
        .filter(Boolean),
      address: fact(facts, 'address'),
      photo: ctx.hasPhoto,
      degree:
        labelOf(DEGREE, fact(facts, 'highest_degree')) ||
        highestDegree(ctx.degrees),
      grad: fact(facts, 'graduation'),
      langs2: ctx.languages.map((l) => ({
        name: l.language,
        level: languageLevel(l.proficiency),
      })),
      years: yearsLabel(p.years_experience),
      cur:
        fact(facts, 'current_salary') ||
        (typeof facts.current_salary === 'number'
          ? String(facts.current_salary)
          : ''),
      linkedin: p.linkedin_url ?? '',
      site: p.portfolio_url ?? '',
      refs,
      work,
      visa,
      military: labelOf(MILITARY, fact(facts, 'military_status')),
      license: labelOf(YES_NO, fact(facts, 'driving_license')),
      car: labelOf(YES_NO, fact(facts, 'own_car')),
      check: labelOf(YES_NO, fact(facts, 'background_check')),
      notice,
      relocate,
      travel: travelFact === 'Over 50%' ? 'Any' : labelOf(TRAVEL, travelFact),
      shifts: labelOf(SHIFTS, fact(facts, 'shifts')),
    },
  };
}

export class ProfileAnswersError extends Error {}

// The save: the preference fields, the apply facts (null clears one) and the languages.
export function writeAnswers(
  input: ProfileAnswersInput,
  current: Pick<Prefs, 'salary_currency'>,
) {
  const a = input.answers;
  const o = input.other;
  const levels = a.level.map((l) => valueOf(LEVEL, l)!).filter(Boolean);
  const money = parseMoney(a.pay);

  const url = (v: string, what: string) => {
    const r = webUrl.safeParse(v);
    if (!r.success)
      throw new ProfileAnswersError(
        `${what}: enter a web link, like https://linkedin.com/in/you`,
      );
    return r.data;
  };

  let work_authorization: string[] = [];
  if (a.work === 'Egypt') work_authorization = ['Egypt'];
  else if (a.work === 'Egypt + Gulf') work_authorization = ['Egypt', ...GULF];
  else if (a.work === 'Other')
    work_authorization = o.work
      .split(/[,;\n]/)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 20);

  const visa =
    a.visa === 'Outside Egypt'
      ? { visa_sponsorship_required: true, sponsorship_note: OUTSIDE_NOTE }
      : { visa_sponsorship_required: a.visa === 'Yes', sponsorship_note: null };
  const relocate =
    a.relocate === 'Gulf only'
      ? { willing_to_relocate: true, relocation_note: GULF_NOTE }
      : a.relocate === 'Specific places'
        ? { willing_to_relocate: true, relocation_note: o.relocate || null }
        : {
            willing_to_relocate: a.relocate === 'Anywhere',
            relocation_note: null,
          };

  const prefs = {
    roles: [...new Set(a.titles)],
    seniority_levels: levels,
    seniority: levels[0] ?? null,
    preferred_job_types: a.type.map((l) => valueOf(JOB_TYPE, l)!),
    work_setup: a.style.map((l) => valueOf(WORK_STYLE, l)!),
    preferred_locations: [...new Set(a.places)],
    start_timeline: valueOf(WHEN, a.when),
    salary_text: a.pay || null,
    salary_max: money.amount,
    salary_currency: money.currency ?? current.salary_currency,
    salary_period: money.period,
    company_size: valueOf(COMPANY_SIZE, a.size),
    work_language: valueOf(WORK_LANGUAGE, a.lang),
    preferred_industries: a.inds.map((l) => valueOf(INDUSTRY, l)!),
    avoid_words: [...new Set(a.avoid)],
    years_experience: valueOf(YEARS, a.years),
    linkedin_url: url(a.linkedin, 'LinkedIn profile'),
    portfolio_url: url(a.site, 'Portfolio or website'),
    work_authorization,
    ...visa,
    ...relocate,
    availability:
      a.notice === 'Other' ? o.notice || null : valueOf(NOTICE, a.notice),
  };

  const facts: Record<string, string | null> = {
    salary_negotiable: valueOf(NEGOTIABLE, a.neg),
    date_of_birth: dobToFact(a.dob),
    gender: valueOf(GENDER, a.gender),
    marital_status: valueOf(MARITAL, a.marital),
    nationality: a.nationality.join(', ') || null,
    address: a.address || null,
    highest_degree: valueOf(DEGREE, a.degree),
    graduation: a.grad || null,
    current_salary: a.cur || null,
    references: a.refs === 'Add people' ? o.refs || null : a.refs || null,
    military_status: valueOf(MILITARY, a.military),
    driving_license: valueOf(YES_NO, a.license),
    own_car: valueOf(YES_NO, a.car),
    background_check: valueOf(YES_NO, a.check),
    travel: valueOf(TRAVEL, a.travel),
    shifts: valueOf(SHIFTS, a.shifts),
  };

  return { prefs, facts, languages: a.langs2 };
}
