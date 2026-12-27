import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { JobSeekerSnapshot } from './job-seeker-snapshot';
import {
  countriesOf,
  countryCodeOfName,
  countryName,
  countryNamesOf,
  resolveCountry,
} from './countries';
import { jobEligibility } from './job-eligibility';
import { skillStats, typicalOf } from '../skills/skill-stats';
import {
  degreeRank,
  FIT_VERSION,
  skillCanon,
  fitScore,
  type FitResult,
  type JobFacts,
  type SeekerFacts,
} from './fit-score';

// The facts fitScore reads, from the rows Plato stores. Kept apart from fit-score.ts so the score stays pure.

/** The job fields the fit reads (plus what BM25 reads): never the big ones (description_html, raw). */
export const FIT_JOB_SELECT = {
  id: true,
  title: true,
  company: true,
  description: true,
  key_skills: true,
  occupation: true,
  experience_level: true,
  seniority: true,
  remote_type: true,
  country_codes: true,
  location: true,
  remote_locations: true,
  location_requirements: true,
  visa_sponsorship: true,
  salary_min: true,
  salary_max: true,
  salary_currency: true,
  salary_unit: true,
  education: true,
  job_language: true,
} satisfies Prisma.JobSelect;
export type FitJob = Prisma.JobGetPayload<{ select: typeof FIT_JOB_SELECT }>;

// Onboarding's "years of experience" → a point and how to say it.
const YEARS: Record<string, number> = {
  '0-2': 1,
  '3-5': 4,
  '6-10': 8,
  '10+': 12,
};
// Only a level, no years: a typical number for it.
const LEVEL_YEARS: Record<string, number> = {
  internship: 0,
  entry: 1,
  mid: 4,
  senior: 7,
  lead: 9,
  manager: 9,
  director_plus: 12,
  executive: 15,
};

/** Years worked, from the dates of each job held (overlaps counted once; internships only when there is nothing else). */
export function yearsFromHistory(
  experiences: { title: string; start: string | null; end: string | null }[],
  now = new Date(),
): number | null {
  const spans = (list: typeof experiences) =>
    list
      .filter((e) => e.start)
      .map((e) => [
        new Date(e.start!).getTime(),
        e.end ? new Date(e.end).getTime() : now.getTime(),
      ])
      .filter(([a, b]) => !Number.isNaN(a) && !Number.isNaN(b) && b > a)
      .sort((x, y) => x[0] - y[0]);
  const real = spans(
    experiences.filter(
      (e) => !/\b(intern|internship|trainee)\b/i.test(e.title),
    ),
  );
  const list = real.length ? real : spans(experiences);
  if (!list.length) return null;
  let total = 0;
  let [from, to] = list[0];
  for (const [a, b] of list.slice(1)) {
    if (a <= to) to = Math.max(to, b);
    else {
      total += to - from;
      [from, to] = [a, b];
    }
  }
  total += to - from;
  return Math.round((total / (365.25 * 86_400_000)) * 10) / 10;
}

export type SeekerFitContext = SeekerFacts & {
  // Lowercase names of where they may work, for jobEligibility.
  countryNames: string[];
};

/** Everything fitScore needs about the seeker: the snapshot plus degrees, languages and the expected pay. */
export async function seekerFitFacts(
  prisma: PrismaService,
  jobSeekerId: string,
  snapshot: JobSeekerSnapshot,
  requested: string[] = [],
  // Occupation codes of the titles searched for and of the jobs held (OccupationService); none: titles by words.
  occupations?: { searched: string[]; past: string[] },
): Promise<SeekerFitContext> {
  const [seeker, prefs, stats, runs] = await Promise.all([
    prisma.jobSeeker.findUnique({
      where: { id: jobSeekerId },
      select: {
        apply_facts: true,
        educations: { select: { degree: true } },
        languages: { select: { language: true } },
      },
    }),
    prisma.jobSeekerPreference.findUnique({
      where: { job_seeker_id: jobSeekerId },
      select: {
        salary_min: true,
        salary_max: true,
        salary_currency: true,
        salary_period: true,
      },
    }),
    skillStats(prisma),
    // The countries picked in their searches (none picked is stored as none).
    prisma.discoveryRun.findMany({
      where: { job_seeker_id: jobSeekerId },
      select: { query: true },
    }),
  ]);
  // Typical skills of the work they have done; of the work they look for when they have done none.
  const own = occupations?.past.length
    ? occupations.past
    : (occupations?.searched ?? []);
  const canon = (s: Set<string>) => new Set([...s].map(skillCanon));
  const facts = (seeker?.apply_facts ?? {}) as Record<string, unknown>;
  const ranks = [
    ...(seeker?.educations ?? []).map((e) => degreeRank(e.degree)),
    degreeRank(
      typeof facts.highest_degree === 'string' ? facts.highest_degree : null,
    ),
  ].filter((r): r is number => r !== null);

  const stated = snapshot.yearsExperience?.trim() ?? '';
  const level = (snapshot.seniority ?? '').split(',')[0]?.trim() ?? '';
  const history = yearsFromHistory(snapshot.experiences);
  const years =
    YEARS[stated] ??
    history ??
    (level in LEVEL_YEARS ? LEVEL_YEARS[level] : null);

  // "Expected salary" is parsed into salary_max; older rows have only a minimum.
  const amount =
    prefs?.salary_max ?? prefs?.salary_min ?? snapshot.salary.min ?? null;
  const currency = prefs?.salary_currency ?? snapshot.salary.currency;
  const period =
    (prefs?.salary_period ?? snapshot.salary.period) === 'YEARLY'
      ? 'YEARLY'
      : 'MONTHLY';

  const home = snapshot.residenceCountry;
  const allowed = (snapshot.workAuthorization ?? [])
    .map((c) => countryCodeOfName(c) ?? resolveCountry(c))
    .filter((c): c is string => !!c);

  const chosen = [
    ...new Set([
      ...countriesOf(snapshot.preferredLocations),
      ...runs.flatMap((r) => {
        const c = (r.query as { countries?: unknown } | null)?.countries;
        return Array.isArray(c)
          ? c.filter((x): x is string => typeof x === 'string')
          : [];
      }),
    ]),
  ];

  return {
    skills: [
      ...snapshot.skills,
      ...snapshot.experiences.flatMap((e) => e.technologies),
    ],
    pastRoles: snapshot.experiences.map((e) => e.title).filter(Boolean),
    searchedTitles: [...snapshot.roles, ...requested].filter(Boolean),
    years,
    yearsLabel: YEARS[stated] !== undefined ? stated : null,
    residence: home,
    workCountries: [...new Set([...(home ? [home] : []), ...allowed])],
    chosenCountries: chosen,
    needsVisa: snapshot.visaSponsorshipRequired,
    willingToRelocate: snapshot.willingToRelocate,
    salary:
      amount && currency ? { amount: Number(amount), currency, period } : null,
    degree: ranks.length ? Math.max(...ranks) : null,
    languages: (seeker?.languages ?? []).map((l) => l.language).filter(Boolean),
    occupations,
    typicalSkills: canon(typicalOf(stats, own)),
    commonSkills: canon(stats.common),
    countryNames: countryNamesOf([
      ...(home ? [countryName(home)] : []),
      ...(snapshot.workAuthorization ?? []),
      // "Only applicants based in the UAE" is open to who picked the UAE, unless they need a visa for it.
      ...(snapshot.visaSponsorshipRequired ? [] : chosen.map(countryName)),
    ]),
  };
}

/** A stored job as fitScore's facts, with whether its stated regions take this seeker. */
export function jobFitFacts(job: FitJob, countryNames: string[]): JobFacts {
  const codes = job.country_codes?.length
    ? job.country_codes
    : job.location
      ? [resolveCountry(job.location)].filter((c): c is string => !!c)
      : [];
  return {
    title: job.title,
    occupation: job.occupation,
    keySkills: job.key_skills ?? [],
    experienceLevel: job.experience_level,
    seniority: job.seniority,
    remoteType: job.remote_type,
    countryCodes: codes,
    location: job.location,
    remoteLocations: [
      ...(job.remote_locations ?? []),
      ...(job.location_requirements ?? []),
    ],
    visaSponsorship: job.visa_sponsorship,
    salaryMin: job.salary_min,
    salaryMax: job.salary_max,
    salaryCurrency: job.salary_currency,
    salaryUnit: job.salary_unit,
    education: job.education ?? [],
    language: job.job_language,
    description: job.description,
    eligibility: countryNames.length
      ? jobEligibility(job, countryNames).status
      : null,
  };
}

/** What a match row stores for its fit. */
export function fitFields(fit: FitResult) {
  return {
    fit_score: fit.score,
    fit_parts: {
      ...fit.parts,
      ...(fit.lowConfidence ? { low_confidence: true } : {}),
    },
    fit_reasons: fit.reasons,
    fit_version: FIT_VERSION,
  };
}

/** Matches with no fit yet, or one from older weights. */
export const staleFit: Prisma.JobSeekerJobMatchWhereInput = {
  OR: [
    { fit_version: { isSet: false } },
    { fit_version: null },
    { fit_version: { lt: FIT_VERSION } },
  ],
};

export const fitOf = (
  seeker: SeekerFitContext,
  job: FitJob,
  similarity?: number | null,
) => fitScore(seeker, jobFitFacts(job, seeker.countryNames), similarity);
