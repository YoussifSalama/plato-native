import { z } from 'zod';
import { onboardingOptions } from '../../common/onboarding-options';
import { webUrl } from './preferences.schema';
import {
  countryCodeOfName,
  countryName,
  resolveCountry,
} from '../discovery/countries';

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
// How a reference knows the seeker; anything else is typed ("Other").
export const RELATIONS = [
  'Former manager',
  'Current manager',
  'Colleague',
  'Client',
  'Professor / Teacher',
] as const;
export const MAX_REFERENCES = 3;
export const VISA = ['No', 'Outside Egypt', 'Yes'] as const;
export const RELOCATE = [
  'No',
  'Yes, anywhere',
  'Yes, to specific countries',
] as const;
const SPECIFIC = RELOCATE[2];

const GULF = [
  'Saudi Arabia',
  'United Arab Emirates',
  'Qatar',
  'Kuwait',
  'Bahrain',
  'Oman',
];
// As the country list names them ("UAE").
const GULF_NAMES = () => GULF.map((c) => countryOf(c) ?? c);
const GULF_NOTE = 'Gulf countries only';
const OUTSIDE_NOTE = 'Only for jobs outside Egypt';

export interface Reference {
  name: string;
  relation: string; // one of RELATIONS, or the seeker's own words
  company: string;
  email: string;
  phone: string;
}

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
  // Where you live: JobSeeker.location (country and city) and the street (apply_facts.address).
  country: string;
  city: string;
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
  people: Reference[]; // JobSeeker.reference_people, when refs is "Add people"
  // Work rights
  work: string[]; // countries
  visa: string;
  military: string;
  license: string;
  car: string;
  check: string;
  // Availability
  notice: string; // "Now", "2 weeks", "1 month" or "6 weeks"
  relocate: string;
  relocate_to: string[]; // countries, when relocate is "Yes, to specific countries"
  travel: string;
  shifts: string;
}

// Required to finish onboarding (the final save): every question the screen asks (owner, 27 Dec 2026). The draft
// and Profile's one-answer saves skip this check, so an older account is never stuck: the app shows what is left.
export const REQUIRED_ANSWERS = [
  ['dob', 'Date of birth'],
  ['gender', 'Gender'],
  ['marital', 'Marital status'],
  ['nationality', 'Nationality'],
  ['address', 'Where you live'],
  ['photo', 'Profile photo'],
  ['degree', 'Highest degree'],
  ['grad', 'Graduation year'],
  ['langs2', 'Languages'],
  ['years', 'Years of experience'],
  ['pay', 'Expected salary'],
  ['cur', 'Current salary'],
  ['linkedin', 'LinkedIn profile'],
  ['site', 'Portfolio or website'],
  ['refs', 'References'],
  ['work', 'Allowed to work in'],
  ['visa', 'Visa sponsorship'],
  ['military', 'Military service'],
  ['license', 'Driving licence'],
  ['car', 'Own a car'],
  ['check', 'Background check'],
  ['notice', 'Notice period'],
  ['relocate', 'Willing to relocate'],
  ['travel', 'Work travel'],
  ['shifts', 'Weekends or shifts'],
] as const;
// The only ones a person may truly not have ("I don't have one", "I'm not working now"): their `skipped`
// counts as the answer. The same three as the screen's (questions.ts `none`).
const NONE_ANSWERS = new Set(['cur', 'linkedin', 'site']);
export const canHaveNone = (k: string) => NONE_ANSWERS.has(k);

// --- the lists the screen picks from (real countries and languages), and the formats it writes ---

// Nationalities saved before the country list, and what chat and CVs say ("Egyptian").
export const DEMONYM: Record<string, string> = {
  egyptian: 'EG',
  saudi: 'SA',
  'saudi arabian': 'SA',
  emirati: 'AE',
  jordanian: 'JO',
  kuwaiti: 'KW',
  qatari: 'QA',
  bahraini: 'BH',
  omani: 'OM',
  lebanese: 'LB',
  syrian: 'SY',
  palestinian: 'PS',
  iraqi: 'IQ',
  yemeni: 'YE',
  sudanese: 'SD',
  libyan: 'LY',
  tunisian: 'TN',
  algerian: 'DZ',
  moroccan: 'MA',
  american: 'US',
  british: 'GB',
  canadian: 'CA',
  indian: 'IN',
  pakistani: 'PK',
  turkish: 'TR',
  german: 'DE',
  french: 'FR',
};
/** "Egypt", "eg", "Egyptian" → "Egypt"; not a country → null. */
export const countryOf = (v: string) => {
  const code = countryCodeOfName(v) ?? DEMONYM[v.trim().toLowerCase()] ?? null;
  return code ? countryName(code) : null;
};
// "Egypt, UAE" → ["Egypt", "UAE"]; null when one of them is not a country.
const countryList = (v: string) => {
  const xs = v
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map(countryOf);
  return xs.length && xs.every(Boolean) ? [...new Set(xs as string[])] : null;
};

// Every language with an ISO 639-1 code, by its English name (the web app builds the same list).
const LANGUAGE_NAMES = (() => {
  const names = new Intl.DisplayNames(['en'], {
    type: 'language',
    fallback: 'none',
  });
  const out = new Map<string, string>();
  const A = 'abcdefghijklmnopqrstuvwxyz';
  for (const a of A)
    for (const b of A) {
      try {
        const n = names.of(a + b);
        if (n) out.set(n.toLowerCase(), n);
      } catch {
        /* not a language code */
      }
    }
  return out;
})();
const LANGUAGE_ALIAS: Record<string, string> = {
  bengali: 'bangla',
  farsi: 'persian',
  mandarin: 'chinese',
};
/** "arabic", "Arabic (Native)", "English - fluent" → the list's name; not a language → null. */
export const languageOf = (v: string) => {
  const t = v.trim().toLowerCase();
  const bare = t.replace(/\s*[(\-–—:,].*$/, '').trim();
  for (const k of [t, bare])
    if (LANGUAGE_NAMES.has(LANGUAGE_ALIAS[k] ?? k))
      return LANGUAGE_NAMES.get(LANGUAGE_ALIAS[k] ?? k)!;
  return null;
};

// Date of birth: an exact day, 16 to 80 years ago.
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: string) =>
  ISO_DAY.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
export function birthDateRange(today = new Date()) {
  const y = today.getUTCFullYear();
  const md = today.toISOString().slice(4, 10);
  return { min: `${y - 80}${md}`, max: `${y - 16}${md}` };
}
const dobOk = (v: string) => {
  if (!v) return true;
  const { min, max } = birthDateRange();
  return isDay(v) && v >= min && v <= max;
};

// Salary: "4500 USD a month". Typed text that reads as an amount and a currency is written the same way.
const MAX_SALARY = 100_000_000;
const moneyOk = (v: string) => {
  if (!v) return true;
  if (/-\s*\d/.test(v)) return false;
  const m = parseMoney(v);
  return !!m.amount && m.amount <= MAX_SALARY && !!m.currency;
};
const moneyText = (v: string) => {
  if (!v) return '';
  const m = parseMoney(v);
  return `${m.amount} ${m.currency} a ${m.period === 'YEARLY' ? 'year' : 'month'}`;
};
const money = (what: string) =>
  text(120)
    .refine(
      moneyOk,
      `${what}: enter an amount over 0 (up to 100,000,000) and pick a currency`,
    )
    .transform(moneyText);

// Graduation: "2024" or "2024 · GPA 3.4".
const GRAD = /^(\d{4})(?: · GPA (\d{1,3}(?:\.\d{1,2})?))?$/;
export const GRAD_FIRST_YEAR = 1950;
const gradOk = (v: string) => {
  if (!v) return true;
  const m = v.match(GRAD);
  if (!m) return false;
  const y = Number(m[1]);
  const gpa = m[2] === undefined ? null : Number(m[2]);
  return (
    y >= GRAD_FIRST_YEAR &&
    y <= new Date().getUTCFullYear() + 7 &&
    (gpa === null || (gpa > 0 && gpa <= 100))
  );
};

// Links: a real web address; LinkedIn must be on linkedin.com.
const link = (what: string, host?: RegExp) =>
  text(300).refine(
    (v) => {
      const r = webUrl.safeParse(v);
      return (
        r.success && (!r.data || !host || host.test(new URL(r.data).hostname))
      );
    },
    host
      ? `${what}: enter your linkedin.com link, like https://linkedin.com/in/you`
      : `${what}: enter a web link, like https://yoursite.com`,
  );

// Notice period: one of the choices, or a number of weeks typed beside them ("6 weeks").
const WEEKS = /^([1-9]|[1-4]\d|5[0-2]) weeks?$/;

// References: a name, how they know the seeker, and an email or a phone to reach them.
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;
export const phoneOk = (v: string) => {
  const digits = v.replace(/\D/g, '').length;
  return /^\+?[\d\s\-().]+$/.test(v) && digits >= 7 && digits <= 15;
};

const PICK = { message: 'Pick one of the listed options' };
const choice = (all: readonly string[]) =>
  z.enum(['', ...all] as [string, ...string[]], PICK);
const many = (all: readonly string[]) =>
  z.array(z.enum(all as [string, ...string[]], PICK)).max(all.length);
const text = (max: number) => z.string().trim().max(max);
const tags = (max: number, each = 120) =>
  z.array(z.string().trim().min(1).max(each)).max(max);
const countries = (what: string, max: number) =>
  tags(max, 60)
    .refine(
      (xs) => xs.every((x) => countryOf(x)),
      `${what}: pick countries from the list`,
    )
    .transform((xs) => [...new Set(xs.map((x) => countryOf(x)!))]);

export const referenceSchema = z
  .object({
    name: text(80).refine(
      (v) => v.length >= 2 && /\p{L}/u.test(v),
      "References: enter each person's full name",
    ),
    relation: text(60).refine(
      (v) => v.length > 0 && v.toLowerCase() !== 'other',
      'References: say how each person knows you',
    ),
    company: text(80),
    email: text(120).refine(
      (v) => !v || EMAIL.test(v),
      'References: enter a valid email, like sara@company.com',
    ),
    phone: text(30).refine(
      (v) => !v || phoneOk(v),
      'References: enter a valid phone number, like +20 100 123 4567',
    ),
  })
  .refine((r) => r.email || r.phone, {
    message: 'References: add an email or a phone for each person',
    path: ['email'],
  });

export const profileAnswersSchema = z
  .object({
    answers: z.object({
      titles: tags(30),
      level: many(labels(LEVEL)),
      type: many(labels(JOB_TYPE)),
      style: many(labels(WORK_STYLE)),
      places: tags(30),
      when: choice(labels(WHEN)),
      pay: money('Expected salary'),
      neg: choice(labels(NEGOTIABLE)),
      size: choice(labels(COMPANY_SIZE)),
      lang: choice(labels(WORK_LANGUAGE)),
      inds: many(labels(INDUSTRY)),
      avoid: tags(10, 60),
      dob: text(10).refine(
        dobOk,
        'Date of birth: pick a real date. You must be 16 to 80 years old.',
      ),
      gender: choice(labels(GENDER)),
      marital: choice(labels(MARITAL)),
      nationality: countries('Nationality', 5),
      country: text(60)
        .refine(
          (v) => !v || !!countryOf(v),
          'Where you live: pick the country from the list',
        )
        .transform((v) => (v ? countryOf(v)! : '')),
      city: text(80).refine(
        (v) => !v || (v.length >= 2 && /\p{L}/u.test(v)),
        'Where you live: enter the city',
      ),
      address: text(200).refine(
        (v) => !v || (v.length >= 5 && /\p{L}/u.test(v)),
        'Street and area: at least 5 characters, with the street and area',
      ),
      degree: choice(labels(DEGREE)),
      grad: text(60).refine(
        gradOk,
        `Graduation: a year from ${GRAD_FIRST_YEAR} to ${new Date().getUTCFullYear() + 7}, and a GPA over 0 (up to 100) if you add one`,
      ),
      langs2: z
        .array(
          z.object({
            // Checked against the language list in the controller (a CV's own wording may stay).
            name: z
              .string()
              .trim()
              .min(1)
              .max(40)
              .transform((n) => languageOf(n) ?? n),
            level: choice(LANGUAGE_LEVELS),
          }),
        )
        .max(15),
      years: choice(labels(YEARS)),
      cur: money('Current salary'),
      linkedin: link('LinkedIn profile', /(^|\.)linkedin\.com$/i),
      site: link('Portfolio or website'),
      refs: choice(REFERENCES),
      people: z
        .array(referenceSchema)
        .max(MAX_REFERENCES, `References: up to ${MAX_REFERENCES} people`),
      work: countries('Allowed to work in', 30),
      visa: choice(VISA),
      military: choice(labels(MILITARY)),
      license: choice(labels(YES_NO)),
      car: choice(labels(YES_NO)),
      check: choice(labels(YES_NO)),
      notice: text(20).refine(
        (v) => !v || labels(NOTICE).includes(v) || WEEKS.test(v),
        'Notice period: pick one, or enter 1 to 52 weeks',
      ),
      relocate: choice(RELOCATE),
      relocate_to: countries('Willing to relocate', 20),
      travel: choice(labels(TRAVEL)),
      shifts: choice(labels(SHIFTS)),
    }),
    // Sent by older screens (the boxes "Other" opened); ignored.
    other: z.unknown().optional(),
    // Profile's "edit" opens this screen too; the default confirms (what "onboarding done" reads).
    confirm: z.boolean().optional(),
    // Profile → Form answers, "I don't have one": questions answered as none. Absent keeps what is saved.
    skipped: z.array(z.string().trim().max(20)).max(40).optional(),
  })
  // A choice that needs more is incomplete without it.
  .superRefine(({ answers: a }, ctx) => {
    const need = (bad: boolean, key: string, message: string) => {
      if (bad)
        ctx.addIssue({ code: 'custom', path: ['answers', key], message });
    };
    need(
      a.refs === 'Add people' && !a.people.length,
      'people',
      'References: add at least one person, or pick "Available on request"',
    );
    need(
      a.relocate === SPECIFIC && !a.relocate_to.length,
      'relocate_to',
      'Willing to relocate: pick the countries',
    );
  });
export type ProfileAnswersInput = z.infer<typeof profileAnswersSchema>;

/** The final save's check: every required answer given (400 when not). Messages name the question. */
export function missingRequired(
  a: ProfileAnswersInput['answers'],
  given: { skipped?: string[]; hasPhoto: boolean },
) {
  const out: { path: string[]; message: string }[] = [];
  const miss = (k: string, message: string) =>
    out.push({ path: ['answers', k], message });
  const empty = (v: unknown) =>
    Array.isArray(v) ? !v.length : !(typeof v === 'string' && v.trim());
  for (const [k, label] of REQUIRED_ANSWERS) {
    if (k === 'photo') {
      // Uploaded on its own, never part of this save.
      if (!given.hasPhoto) miss(k, 'Profile photo: upload a photo');
    } else if (k === 'address') {
      if (!a.country || !a.city || !a.address)
        miss(
          k,
          'Where you live: pick the country, then enter the city and the street',
        );
    } else if (k === 'langs2') {
      const bare = a.langs2.find((l) => !l.level);
      if (!a.langs2.length)
        miss(k, 'Languages: add at least one language you speak');
      else if (bare) miss(k, `Languages: pick a level for ${bare.name}`);
    } else if (k === 'grad') {
      if (!a.grad) miss(k, 'Graduation year: this answer is required');
    } else if (empty(a[k]) && !(canHaveNone(k) && given.skipped?.includes(k)))
      miss(k, `${label}: this answer is required`);
  }
  return out;
}

// Onboarding step 2's autosave: half-typed answers are kept as they are (no rules yet, Continue
// checks them), but only the screen's own keys, as plain text or lists of a sane size.
const draftText = z.string().max(300);
const draftValue = z.union([draftText, z.array(z.string().max(120)).max(30)]);
const answerKeys = Object.keys(profileAnswersSchema.shape.answers.shape);
export const profileDraftSchema = z
  .object({
    answers: z
      .object(
        Object.fromEntries(
          answerKeys.map((k) => [
            k,
            k === 'langs2'
              ? z
                  .array(
                    z.object({
                      name: z.string().max(40),
                      level: z.string().max(10),
                    }),
                  )
                  .max(15)
              : k === 'people'
                ? z
                    .array(
                      z.object({
                        name: z.string().max(80),
                        relation: z.string().max(60),
                        company: z.string().max(80),
                        email: z.string().max(120),
                        phone: z.string().max(30),
                      }),
                    )
                    .max(MAX_REFERENCES)
                : draftValue,
          ]),
        ),
      )
      .partial()
      .strict(),
    // Drafts saved before 15 Dec 2026 hold the boxes "Other" opened; upgradeDraft reads them.
    other: z
      .object({
        refs: draftText,
        work: draftText,
        notice: z.string().max(60),
        relocate: z.string().max(120),
      })
      .partial()
      .strict()
      .optional(),
    skipped: z.array(z.string().trim().max(20)).max(40).optional(),
    // The section open when it was saved (0-based).
    section: z.number().int().min(0).max(9).optional(),
  })
  .strict();
export type ProfileDraft = z.infer<typeof profileDraftSchema>;

/** A draft saved by the older screen ("Other" boxes, "Egypt + Gulf", "Gulf only") in today's shapes. */
export function upgradeDraft(d: ProfileDraft): Omit<ProfileDraft, 'other'> {
  const { other: o = {}, ...rest } = d;
  const a = { ...rest.answers } as Record<string, unknown>;
  const list = (v: string | undefined) => countryList(v ?? '') ?? [];
  if (typeof a.work === 'string')
    a.work =
      a.work === 'Egypt'
        ? ['Egypt']
        : a.work === 'Egypt + Gulf'
          ? ['Egypt', ...GULF_NAMES()]
          : a.work === 'Other'
            ? list(o.work)
            : [];
  if (a.notice === 'Other')
    a.notice = WEEKS.test(o.notice ?? '') ? o.notice : '';
  if (a.relocate === 'Anywhere') a.relocate = 'Yes, anywhere';
  else if (a.relocate === 'Gulf only') {
    a.relocate = SPECIFIC;
    a.relocate_to = GULF_NAMES();
  } else if (a.relocate === 'Specific places') {
    a.relocate = SPECIFIC;
    a.relocate_to = list(o.relocate);
  }
  if (a.refs === 'Add people' && !a.people && o.refs)
    a.people = peopleFromText(o.refs);
  return { ...rest, answers: a as ProfileDraft['answers'] };
}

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

// --- date of birth: the screen's date picker sends YYYY-MM-DD; older saves may be "14 March 1999" ---

/** Any saved date of birth (a Date, "1999-03-14", "14 March 1999") → "1999-03-14"; unreadable → ''. */
export function dobFromFact(fact: unknown): string {
  if (fact instanceof Date)
    return Number.isNaN(fact.getTime()) ? '' : fact.toISOString().slice(0, 10);
  if (typeof fact !== 'string' || !fact.trim()) return '';
  const s = fact.trim();
  if (isDay(s)) return s;
  const t = Date.parse(`${s} 12:00 UTC`);
  if (Number.isNaN(t)) return '';
  const y = new Date(t).getUTCFullYear();
  return y < 1900 || y > new Date().getUTCFullYear()
    ? ''
    : new Date(t).toISOString().slice(0, 10);
}

/** Work history → "0-2" / "3-5" / "6-10" / "10+": the months covered by any job (overlaps once), or null without dates. */
export function yearsFromExperience(
  jobs: { start_date: Date | string | null; end_date: Date | string | null }[],
  now = new Date(),
): string | null {
  const spans = jobs
    .filter((j) => j.start_date)
    .map((j) => [
      new Date(j.start_date!).getTime(),
      j.end_date ? new Date(j.end_date).getTime() : now.getTime(),
    ])
    .filter(([a, b]) => !Number.isNaN(a) && !Number.isNaN(b) && b > a)
    .sort((x, y) => x[0] - y[0]);
  if (!spans.length) return null;
  let total = 0;
  let [from, to] = spans[0];
  for (const [a, b] of spans.slice(1)) {
    if (a > to) {
      total += to - from;
      [from, to] = [a, b];
    } else to = Math.max(to, b);
  }
  total += to - from;
  const years = total / (365.25 * 24 * 3600 * 1000);
  return years < 3 ? '0-2' : years < 6 ? '3-5' : years <= 10 ? '6-10' : '10+';
}

// --- read side: older saves shown in the formats the screen now writes ('' when they can't be) ---

const gradFromFact = (fact: string, cvYear: number | null) => {
  if (!fact)
    return gradOk(cvYear ? String(cvYear) : '') && cvYear ? String(cvYear) : '';
  if (GRAD.test(fact)) return fact;
  const year = fact.match(/\b(19|20)\d{2}\b/)?.[0];
  const gpa = fact.match(/\bgpa\b\D{0,5}(\d{1,3}(?:\.\d{1,2})?)/i)?.[1];
  const out = year ? `${year}${gpa ? ` · GPA ${gpa}` : ''}` : '';
  return gradOk(out) ? out : '';
};
const moneyFromText = (v: string, currency: string | null) => {
  if (!v || /-\s*\d/.test(v)) return '';
  const m = parseMoney(v);
  const c = m.currency ?? currency;
  if (!m.amount || m.amount > MAX_SALARY || !c) return '';
  return `${m.amount} ${c} a ${m.period === 'YEARLY' ? 'year' : 'month'}`;
};
// "Dubai, Riyadh" → "UAE, Saudi Arabia": countries, cities named by their country.
const placesAsCountries = (v: string) =>
  [
    ...new Set(
      v
        .split(/[,;\n]/)
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => {
          const code = countryCodeOfName(x) ?? resolveCountry(x);
          return countryOf(x) ?? (code ? countryName(code) : null);
        })
        .filter((x): x is string => !!x),
    ),
  ].join(', ');
const splitPlaces = (v: string) => v.split(', ').filter(Boolean);
// '3+ months', '6 weeks', '45 days' → "13 weeks"; anything else → ''.
const noticeWeeks = (v: string) => {
  if (v === 'three_plus_months' || /^3\+ months$/i.test(v)) return '13 weeks';
  const m = v.match(/(\d{1,3})\s*(day|week|month)/i);
  if (!m) return '';
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const w =
    unit === 'day'
      ? Math.ceil(n / 7)
      : unit === 'month'
        ? Math.round(n * 4.33)
        : n;
  return w >= 1 && w <= 52 ? `${w} week${w === 1 ? '' : 's'}` : '';
};

// --- references: cards on the screen, one line of text per person on forms ---

const relationOf = (raw: string) =>
  RELATIONS.find((r) => r.toLowerCase() === raw.trim().toLowerCase()) ??
  raw.trim();
/** "Sara Adel, Former manager at Acme, sara@acme.com, +20 100 123 4567" for forms; people joined by "; ". */
export const peopleText = (people: Reference[]) =>
  people
    .map((p) =>
      [
        p.name,
        [p.relation, p.company && `at ${p.company}`].filter(Boolean).join(' '),
        p.email,
        p.phone,
      ]
        .filter(Boolean)
        .join(', '),
    )
    .join('; ');
/** Free text saved before the cards ("Sara Adel, former manager, 0100 123 4567") as cards, best effort. */
export function peopleFromText(t: string): Reference[] {
  return t
    .split(/\n|;/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 2)
    .slice(0, MAX_REFERENCES)
    .map((chunk) => {
      const email = chunk.match(/[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+/)?.[0] ?? '';
      const phone =
        chunk
          .replace(email, '')
          .match(/\+?\d[\d\s\-().]{5,}\d/)?.[0]
          ?.trim() ?? '';
      const parts = chunk
        .replace(email, '')
        .replace(phone, '')
        .split(/\s*[,·|]\s*|\s+[–—-]\s+/)
        .map((x) => x.trim())
        .filter(Boolean);
      const [rel = '', company = ''] = (parts[1] ?? '').split(/\s+at\s+/i);
      return {
        name: parts[0] ?? '',
        relation: relationOf(rel),
        company: (company || parts[2] || '').trim(),
        email,
        phone: phoneOk(phone) ? phone : '',
      };
    });
}
// JobSeeker.reference_people as saved: { people, legacy? }.
export type ReferenceStore = { people: Reference[]; legacy?: string };
export const referenceStore = (v: unknown): ReferenceStore => {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ReferenceStore>;
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  const people = Array.isArray(o.people)
    ? o.people
        .filter((p): p is Reference => !!p && typeof p === 'object')
        .map((p) => ({
          name: str(p.name),
          relation: str(p.relation),
          company: str(p.company),
          email: str(p.email),
          phone: str(p.phone),
        }))
        .slice(0, MAX_REFERENCES)
    : [];
  return { people, ...(typeof o.legacy === 'string' && { legacy: o.legacy }) };
};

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
    // JobSeeker.birth_date, and the CV's latest graduation year (shown until the seeker types one).
    birthDate?: Date | null;
    gradYear?: number | null;
    // JobSeeker.reference_people and JobSeeker.location (from the CV, or saved here / on Profile).
    references?: unknown;
    location?: { city?: unknown; country?: unknown } | null;
  },
): { answers: ProfileAnswers } {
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

  // "Egypt", "EG", "United Arab Emirates" → the list's names; anything that is not a country is left out.
  const work = splitPlaces(placesAsCountries(p.work_authorization.join(', ')));

  const visa = !p.visa_sponsorship_required
    ? confirmed
      ? 'No'
      : ''
    : p.sponsorship_note?.startsWith('Only for jobs outside')
      ? 'Outside Egypt'
      : 'Yes';

  let relocate = '';
  let relocate_to: string[] = [];
  if (!p.willing_to_relocate) relocate = confirmed ? 'No' : '';
  else if (p.relocation_note === GULF_NOTE) {
    relocate = SPECIFIC;
    relocate_to = GULF_NAMES();
  } else if (!p.relocation_note) relocate = 'Yes, anywhere';
  else {
    relocate_to = splitPlaces(placesAsCountries(p.relocation_note));
    relocate = relocate_to.length ? SPECIFIC : 'Yes, anywhere';
  }

  const notice =
    labelOf(NOTICE, p.availability) ||
    (p.availability ? noticeWeeks(p.availability) : '');

  // References: the cards (kept even while "Available on request" is picked); before the cards, the
  // free text forms got, read into cards.
  const store = referenceStore(ctx.references);
  const refsFact = fact(facts, 'references').trim();
  let refs = '';
  let people = store.people;
  if (refsFact === 'Available on request') refs = refsFact;
  else if (people.length) refs = 'Add people';
  else if (refsFact.length >= 3) {
    people = peopleFromText(refsFact);
    refs = people.length ? 'Add people' : '';
  }

  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const travelFact = fact(facts, 'travel');
  return {
    answers: {
      titles: p.roles,
      level: LEVEL.filter(([, v]) => levels.includes(v)).map(([l]) => l),
      type: JOB_TYPE.filter(([, v]) => p.preferred_job_types.includes(v)).map(
        ([l]) => l,
      ),
      style: WORK_STYLE.filter(([, v]) => style.includes(v)).map(([l]) => l),
      places: p.preferred_locations,
      when: labelOf(WHEN, p.start_timeline),
      pay: moneyFromText(formatPay(p), p.salary_currency),
      neg: labelOf(NEGOTIABLE, fact(facts, 'salary_negotiable')),
      size: labelOf(COMPANY_SIZE, p.company_size),
      lang: labelOf(WORK_LANGUAGE, p.work_language),
      inds: INDUSTRY.filter(([, v]) => p.preferred_industries.includes(v)).map(
        ([l]) => l,
      ),
      wish: ctx.wish,
      avoid: p.avoid_words,
      dob: dobFromFact(ctx.birthDate ?? facts.date_of_birth),
      gender: labelOf(GENDER, fact(facts, 'gender')),
      marital: labelOf(MARITAL, fact(facts, 'marital_status')),
      nationality: [
        ...new Set(
          fact(facts, 'nationality')
            .split(/\s*,\s*/)
            .map(countryOf)
            .filter((x): x is string => !!x),
        ),
      ].slice(0, 5),
      country: countryOf(str(ctx.location?.country)) ?? '',
      city: str(ctx.location?.city),
      address: fact(facts, 'address'),
      photo: ctx.hasPhoto,
      degree:
        labelOf(DEGREE, fact(facts, 'highest_degree')) ||
        highestDegree(ctx.degrees),
      grad: gradFromFact(fact(facts, 'graduation'), ctx.gradYear ?? null),
      langs2: ctx.languages.map((l) => ({
        name: languageOf(l.language) ?? l.language,
        level: languageLevel(l.proficiency),
      })),
      years: yearsLabel(p.years_experience),
      cur: moneyFromText(
        fact(facts, 'current_salary') ||
          (typeof facts.current_salary === 'number'
            ? `${facts.current_salary}`
            : ''),
        p.salary_currency,
      ),
      linkedin: p.linkedin_url ?? '',
      site: p.portfolio_url ?? '',
      refs,
      people,
      work,
      visa,
      military: labelOf(MILITARY, fact(facts, 'military_status')),
      license: labelOf(YES_NO, fact(facts, 'driving_license')),
      car: labelOf(YES_NO, fact(facts, 'own_car')),
      check: labelOf(YES_NO, fact(facts, 'background_check')),
      notice,
      relocate,
      relocate_to,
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

  const visa =
    a.visa === 'Outside Egypt'
      ? { visa_sponsorship_required: true, sponsorship_note: OUTSIDE_NOTE }
      : { visa_sponsorship_required: a.visa === 'Yes', sponsorship_note: null };
  const relocate =
    a.relocate === SPECIFIC
      ? {
          willing_to_relocate: true,
          relocation_note: a.relocate_to.join(', ').slice(0, 120) || null,
        }
      : {
          willing_to_relocate: a.relocate === 'Yes, anywhere',
          relocation_note: null,
        };
  // Cards only count while "Add people" is picked; "Available on request" keeps them saved, unused.
  const people = a.refs === 'Add people' ? a.people : [];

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
    work_authorization: a.work.slice(0, 20),
    ...visa,
    ...relocate,
    availability: valueOf(NOTICE, a.notice) ?? (a.notice || null),
  };

  const facts: Record<string, string | null> = {
    salary_negotiable: valueOf(NEGOTIABLE, a.neg),
    date_of_birth: a.dob || null,
    gender: valueOf(GENDER, a.gender),
    marital_status: valueOf(MARITAL, a.marital),
    nationality: a.nationality.join(', ') || null,
    address: a.address || null,
    highest_degree: valueOf(DEGREE, a.degree),
    graduation: a.grad || null,
    current_salary: a.cur || null,
    references:
      a.refs === 'Add people' ? peopleText(people) || null : a.refs || null,
    military_status: valueOf(MILITARY, a.military),
    driving_license: valueOf(YES_NO, a.license),
    own_car: valueOf(YES_NO, a.car),
    background_check: valueOf(YES_NO, a.check),
    travel: valueOf(TRAVEL, a.travel),
    shifts: valueOf(SHIFTS, a.shifts),
  };

  return {
    prefs,
    facts,
    languages: a.langs2,
    // null: leave what is saved (the cards while "Available on request"; the CV's place when none given).
    people: a.refs === 'Add people' ? people : null,
    location: a.country || a.city ? { country: a.country, city: a.city } : null,
  };
}
