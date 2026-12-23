import { Injectable, Optional } from '@nestjs/common';
import { Job, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DiscoveryAdapter, DiscoveryQuery, NormalizedJob } from './types';
import {
  countriesOf,
  countryPattern,
  resolveCountry,
  SERVED_COUNTRIES,
} from '../countries';
import { SemanticService } from '../../semantic/semantic.service';
import { outsideSourcesOn } from '../platform-switches';
import { groupOf, nearWork } from '../../occupation/occupations';
import { tradeSkills } from '../trade-skills';

// The job index (src/modules/ingest fills it): rows with `feed` set, open while expired_at is null, whatever
// their age (owner: "an open job shows whatever its age"). A search reads only this collection and filters
// in the Mongo query on the index's own fields; nothing outside is called.
// ponytail: Mongo regex on title — swap for Atlas Search when the index outgrows it.
export const INDEX_FEEDS = ['ATS', 'JB'];
// How many index jobs one search ties to the seeker. The list pages over them (skip/take); the ranking
// shortlists up to 1000 per search, so a larger pull would only be ranked off the list.
/**
 * The jobs a seeker may be shown outside their own matches (alerts, followed companies, "hiring now"): the ones a
 * search can find. That is the job index, plus rows from outside sites only while SEARCH_OUTSIDE_SOURCES=on. Never a
 * link a seeker pasted (MANUAL): its title and host are whatever that page says, and it may be private.
 */
export const shownJobsWhere = (): Prisma.JobWhereInput =>
  outsideSourcesOn()
    ? { source: { not: 'MANUAL' } }
    : { feed: { in: INDEX_FEEDS } };

export const INDEX_SEARCH_MAX = Math.max(
  50,
  Number(process.env.INDEX_SEARCH_MAX) || 1000,
);

export const ROLE_SUFFIX =
  /\s+(developer|engineer|programmer|specialist|lead|manager|analyst|designer|architect|consultant|representative|rep|agent|advisor|associate|officer|coordinator|executive|assistant|administrator|clerk)$/i;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A letter or digit in any script: JS \b is ASCII-only and never edges Arabic, and this holds next to "/", "(", "-".
// Patterns using it need the 'u' flag in JS (Mongo's regex is Unicode already).
const WL = '[\\p{L}\\p{N}]';
// A short word (HR, QA, IT, AI, UX, SEO, rep) matches only as a whole word, so "HR" is not in "Chrome" or "three";
// longer words still match inside others ("stack" in "Fullstack"). Not after "<digit>/" either: "$150/hr" is pay.
// The search (titlePattern) and alerts (titleHas).
export const titleWordPattern = (w: string) =>
  w.length <= 3 ? `(?<!${WL})(?<!\\p{N}/)${escape(w)}(?!${WL})` : escape(w);

// The role word a title ends in ("Designer", "Manager") must be in the job's title too, or "Product Designer" finds
// every Product Manager (the stem alone drops it so "Frontend Engineer" still finds "Front-end Developer"). A role
// also takes its close variants, the same job by other names (most common last words of open index titles, 14 Dec);
// "associate" is in both service and specialist groups. Designer, manager, analyst stay alone.
// The search's title rule (indexFilter).
const ROLE_FAMILIES = [
  ['developer', 'engineer', 'programmer'],
  ['representative', 'rep', 'agent', 'advisor', 'associate'],
  ['specialist', 'officer', 'executive', 'associate'],
];
export function roleWordPattern(title: string): string | null {
  const m = ROLE_SUFFIX.exec(title.trim());
  if (!m) return null;
  const role = m[1].toLowerCase();
  const family = ROLE_FAMILIES.filter((f) => f.includes(role)).flat();
  const words = [...new Set(family.length ? family : [role])];
  return `(?<!${WL})(${words.map((w) => (w.length <= 3 ? `${w}(?!${WL})` : w)).join('|')})`;
}

// "Full Stack Developer" → /full[\s/-]*stack/i so hyphen/spacing variants match; "UI/UX" → ui[\s/-]*ux.
export function titlePattern(title: string): string {
  const stem = title.trim().replace(ROLE_SUFFIX, '').trim() || title.trim();
  const words = stem.split(/[\s/-]+/).filter(Boolean);
  // The last word stops there, but for a plural: "Cook" is not "Cookievore", "Account" not "Accountant".
  const end = /[a-z]$/i.test(words.at(-1) ?? '') ? '(s|es)?(?![A-Za-z])' : '';
  return words.map(titleWordPattern).join('[\\s/-]*') + end;
}

// Fantastic's work_arrangement values, by the seeker's work setup.
const REMOTE = ['Remote OK', 'Remote Solely'];
const ARRANGEMENTS: Record<string, string[]> = {
  onsite: ['On-site'],
  hybrid: ['Hybrid'],
  remote: REMOTE,
};

// Onboarding / New search employment values → the index's employment_types.
const EMPLOYMENT: Record<string, string[]> = {
  full_time: ['FULL_TIME'],
  part_time: ['PART_TIME'],
  contract: ['CONTRACTOR', 'TEMPORARY'],
  freelance: ['CONTRACTOR'],
  internship: ['INTERN'],
  temporary: ['TEMPORARY'],
  volunteer: ['VOLUNTEER'],
};
const ALL_EMPLOYMENT = new Set(Object.values(EMPLOYMENT).flat());

// A level → the experience_level bands (years) it takes. Recall first (owner 2026-12-04): each level also
// takes the band next to it, so a "Senior" seeker still sees a 2-5 posting only when he also picked Mid.
const LEVEL_BANDS: Record<string, string[]> = {
  internship: ['0-2'],
  entry: ['0-2', '2-5'],
  mid: ['2-5', '5-10'],
  senior: ['5-10', '10+'],
  lead: ['5-10', '10+'],
  manager: ['5-10', '10+'],
  director_plus: ['10+'],
  executive: ['10+'],
};
const ALL_BANDS = 4;

/** The bands a search's level choice allows; null = no rule. New search's level wins over saved levels. */
export function experienceBands(
  query: Pick<DiscoveryQuery, 'level' | 'seniorityLevels'>,
): string[] | null {
  const levels = query.level ? [query.level] : (query.seniorityLevels ?? []);
  const bands = [...new Set(levels.flatMap((l) => LEVEL_BANDS[l] ?? []))];
  return bands.length && bands.length < ALL_BANDS ? bands : null;
}

/** The employment_types a search allows; null = no rule (none or every kind asked for). */
export function employmentTypes(jobTypes: string[]): string[] | null {
  const types = [...new Set(jobTypes.flatMap((t) => EMPLOYMENT[t] ?? []))];
  return types.length && types.length < ALL_EMPLOYMENT.size ? types : null;
}

// Whole words, as searchMiss reads them: excluding "EY" must not drop Disney.
const word = (w: string) =>
  `(^|[^a-z0-9])${escape(w.trim().toLowerCase())}($|[^a-z0-9])`;

// countryPattern lives with the country tables; re-exported for the index's callers.
export { countryPattern };

const none = (field: string) => ({ [`${field}.0`]: { $exists: false } });

export type IndexQuery = Pick<
  DiscoveryQuery,
  'titles' | 'locations' | 'remoteTypes' | 'willingToRelocate'
> &
  Partial<
    Pick<
      DiscoveryQuery,
      | 'countries'
      | 'jobTypes'
      | 'level'
      | 'seniorityLevels'
      | 'visaSponsorshipRequired'
      | 'homeCountry'
      | 'authorizedCountries'
      | 'residenceCountry'
      | 'excludeKeywords'
      | 'excludeCompanies'
      | 'postedWithinDays'
      | 'occupations'
    >
  >;

/** Where a remote job must hire from for this seeker: where they live, and the countries searched. */
export function remoteCountries(query: IndexQuery): string[] {
  const home = query.residenceCountry ?? query.homeCountry;
  return [...new Set([...(home ? [home] : []), ...(query.countries ?? [])])];
}

// Where: on-site/hybrid jobs in the search's countries; remote jobs that hire from the seeker's country
// (remote_locations / location_requirements name it, or say nothing).
function placeClause(query: IndexQuery): Record<string, unknown> | null {
  const modes = query.remoteTypes.filter((m) => m !== 'any');
  const anyMode = !modes.length || modes.length < query.remoteTypes.length;
  const wantsRemote = anyMode || modes.includes('remote');
  const local = anyMode
    ? null // every arrangement
    : modes.filter((m) => m !== 'remote').flatMap((m) => ARRANGEMENTS[m]);

  // Countries: the search's own; else the seeker's places (relocating = anywhere).
  const countries = query.countries?.length
    ? query.countries
    : query.willingToRelocate
      ? []
      : countriesOf(query.locations);
  // Places no country table knows ("Kitchener"): the posting's city or place text.
  const unplaced =
    query.countries?.length || query.willingToRelocate
      ? []
      : query.locations
          .filter((l) => !resolveCountry(l))
          .map((l) => l.split(',')[0].trim())
          .filter(Boolean);

  // Visa: an on-site job in a country the seeker may not work in must say it sponsors.
  const free = query.homeCountry
    ? [...new Set([query.homeCountry, ...(query.authorizedCountries ?? [])])]
    : null;
  const visa = query.visaSponsorshipRequired && free;
  const inCountries = (codes: string[] | null): Record<string, unknown> => {
    if (!visa) return codes ? { country_codes: { $in: codes } } : {};
    const ok = codes ? codes.filter((c) => free.includes(c)) : free;
    const sponsored = codes ? codes.filter((c) => !free.includes(c)) : null;
    return {
      $or: [
        ...(ok.length ? [{ country_codes: { $in: ok } }] : []),
        sponsored
          ? sponsored.length
            ? { country_codes: { $in: sponsored }, visa_sponsorship: true }
            : null
          : { visa_sponsorship: true },
      ].filter(Boolean),
    };
  };

  const where: Record<string, unknown>[] = [];
  const placed = countries.length
    ? inCountries(countries)
    : unplaced.length
      ? {
          $or: unplaced.flatMap((p) => [
            { cities: { $regex: `^${escape(p)}$`, $options: 'i' } },
            { location: { $regex: escape(p), $options: 'i' } },
          ]),
        }
      : inCountries(null);
  if (!local || local.length)
    where.push({
      ...(local ? { work_arrangement: { $in: local } } : {}),
      ...placed,
    });
  if (wantsRemote) {
    const refs = remoteCountries({ ...query, countries });
    where.push({
      work_arrangement: { $in: REMOTE },
      ...(refs.length && {
        $or: [
          { ...none('remote_locations'), ...none('location_requirements') },
          {
            remote_locations: {
              $regex: countryPattern(refs),
              $options: 'i',
            },
          },
          {
            location_requirements: {
              $regex: countryPattern(refs),
              $options: 'i',
            },
          },
        ],
      }),
    });
  }
  // One branch with no condition at all = no place rule.
  const real = where.filter((w) => Object.keys(w).length);
  if (real.length < where.length) return null;
  return real.length === 1 ? real[0] : { $or: real };
}

// The list shows them in this order: the job asked for, then near ones, then jobs only a skill or meaning brought.
export const FOUND = { named: 0, near: 1, skill: 2 } as const;

/** Jobs of the searched occupations; `near` = the work close to them (taxi driver and van driver, chef and cook). */
function occupationClauses(codes: string[]) {
  // One occupation only: a title read as a whole group ("English Teacher" as secondary school teachers) says too
  // little, so the group's jobs, and jobs read as the group alone, come with the near ones.
  const same = { occupation: { $in: codes.filter((c) => c !== groupOf(c)) } };
  const around = nearWork(codes);
  const close = {
    $or: [
      same,
      { occupation: { $in: around.codes } },
      ...around.groups.map((g) => ({ occupation: { $regex: `^${g}` } })),
    ],
  };
  // A job whose words match but whose occupation is known and far ("Cook" in "Brand Manager (Cookievore)",
  // "Account" in "Accounts Payable Specialist"): listed with the near ones, not as the job asked for.
  const far = codes.length
    ? { occupation: { $nin: [null, ''] }, $nor: [close] }
    : null;
  return { same, close, far };
}

/**
 * The Mongo filter for open index jobs that fit a search: titles, place, work setup, employment, level,
 * visa and the words / companies left out. Shared by the search, the guest search, New search's preview
 * and onboarding's "Plato sees about N open jobs".
 * text: 'named' (default) = the title words, or a job of the same occupation under another name; 'near' = the work close
 * to it; 'none' = no text rule (search by skill and by meaning).
 */
/** The jobs a search lists by name: the job asked for and the work near it (counts that must match the search). */
export const listedFilter = (query: IndexQuery) => ({
  $or: [indexFilter(query), indexFilter(query, 'near')],
});

export function indexFilter(
  query: IndexQuery,
  text: 'named' | 'near' | 'none' = 'named',
): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];
  const codes = query.occupations ?? [];
  const titled = query.titles
    .filter((t) => titlePattern(t))
    .map((t) => {
      const stem = { title: { $regex: titlePattern(t), $options: 'i' } };
      const role = roleWordPattern(t);
      return role
        ? { $and: [stem, { title: { $regex: role, $options: 'i' } }] }
        : stem;
    });
  const { same, close, far } = occupationClauses(codes);
  const named = titled.length ? { $or: titled } : null;
  if (text === 'named' && named)
    and.push({
      $or: [
        far ? { $and: [named, { $nor: [far] }] } : named,
        ...(codes.length ? [same] : []),
      ],
    });
  if (text === 'near') {
    const around = {
      $and: [close, { $nor: [same, ...(named ? [named] : [])] }],
    };
    and.push(far && named ? { $or: [around, { $and: [named, far] }] } : around);
  }

  const place = placeClause(query);
  if (place) and.push(place);

  const types = employmentTypes(query.jobTypes ?? []);
  if (types)
    and.push({
      $or: [{ employment_types: { $in: types } }, none('employment_types')],
    });
  const bands = experienceBands(query);
  if (bands)
    and.push({
      $or: [{ experience_level: { $in: bands } }, { experience_level: null }],
    });

  const words = (query.excludeKeywords ?? []).filter((w) => w.trim());
  const companies = (query.excludeCompanies ?? []).filter((c) => c.trim());
  if (words.length || companies.length)
    and.push({
      $nor: [
        ...words.map((w) => ({ title: { $regex: word(w), $options: 'i' } })),
        ...companies.map((c) => ({
          company: { $regex: word(c), $options: 'i' },
        })),
      ],
    });
  if (query.postedWithinDays)
    and.push({
      $or: [
        {
          posted_at: {
            $gte: {
              $date: new Date(
                Date.now() - query.postedWithinDays * 86_400_000,
              ).toISOString(),
            },
          },
        },
        { posted_at: null },
      ],
    });

  return {
    feed: { $in: INDEX_FEEDS },
    expired_at: null,
    // Only the served countries, whatever the search asked (no place = all three, never the world).
    country_codes: { $in: SERVED_COUNTRIES },
    ...(and.length && { $and: and }),
  };
}

/** A stored index row in the shape every search step reads; job_id ties it back to the row (never re-written). */
export function fromIndexRow(j: Job): NormalizedJob {
  return {
    job_id: j.id,
    feed: j.feed,
    source: j.source,
    external_id: j.external_id,
    title: j.title,
    company: j.company,
    company_url: j.company_url,
    location: j.location,
    remote_type: j.remote_type,
    job_type: j.job_type,
    easy_apply: j.easy_apply,
    url: j.url,
    apply_url: j.apply_url,
    description: j.description,
    salary_min: j.salary_min,
    salary_max: j.salary_max,
    salary_currency: j.salary_currency,
    posted_at: j.posted_at,
    raw: j.raw ?? {},
  };
}

type Ids = { _id: { $oid: string } }[];

@Injectable()
export class LocalIndexAdapter implements DiscoveryAdapter {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly semantic?: SemanticService,
  ) {}

  private async ids(
    filter: Record<string, unknown>,
    limit: number,
  ): Promise<string[]> {
    if (limit <= 0) return [];
    const raw = (await this.prisma.job.findRaw({
      filter: filter as Prisma.InputJsonValue,
      options: { projection: { _id: 1 }, sort: { posted_at: -1 }, limit },
    })) as unknown as Ids;
    return raw.map((r) => r._id.$oid);
  }

  // Jobs under other names that ask for the skills particular to the seeker's work ("Payroll" for an accountant):
  // the ones their own occupations ask for far more than the rest of the index does. Common skills never count.
  private async bySkill(query: DiscoveryQuery) {
    const own = [...new Set((query.skills ?? []).map((s) => s.trim()))]
      .filter((s) => s.length > 1)
      .slice(0, 60);
    const codes = query.occupations ?? [];
    if (!own.length || !codes.length) return new Map<string, string[]>();
    const rows = (await this.prisma.job.findRaw({
      filter: {
        feed: { $in: INDEX_FEEDS },
        expired_at: null,
        // Only jobs whose occupation is read: the shares below are counted among them.
        occupation: { $ne: null },
        key_skills: {
          $regex: `^(${own.map(escape).join('|')})$`,
          $options: 'i',
        },
      },
      options: { projection: { key_skills: 1, occupation: 1 } },
    })) as unknown as {
      _id: { $oid: string };
      key_skills: string[];
      occupation: string;
    }[];
    const groups = [...new Set(codes.map(groupOf))];
    const [all, inTrade] = await Promise.all(
      [undefined, groups].map((g) =>
        this.prisma.job.count({
          where: {
            feed: { in: INDEX_FEEDS },
            ...(g && { OR: g.map((x) => ({ occupation: { startsWith: x } })) }),
          },
        }),
      ),
    );
    return tradeSkills(
      own,
      rows.map((r) => ({
        id: r._id.$oid,
        skills: r.key_skills,
        inTrade: groups.includes(groupOf(r.occupation)),
      })),
      { all, inTrade },
    );
  }

  // Jobs in the index whose meaning is close to the searched titles though their words differ
  // ("React Engineer" for "Frontend Developer"), under the same place and level rules.
  private async byMeaning(query: DiscoveryQuery, max: number) {
    if (!this.semantic?.enabled) return [] as string[];
    const near = await this.semantic.nearestJobs(
      query.titles.join(', '),
      max,
      Number(process.env.SEMANTIC_INDEX_MIN_SIM ?? 0.35),
    );
    if (!near.length) return [];
    const ok = new Set(
      await this.ids(
        {
          ...indexFilter(query, 'none'),
          _id: { $in: near.map((n) => ({ $oid: n.id })) },
        },
        near.length,
      ),
    );
    return near.filter((n) => ok.has(n.id)).map((n) => n.id);
  }

  async discover(query: DiscoveryQuery): Promise<NormalizedJob[]> {
    if (!query.titles.length) return [];
    const max = INDEX_SEARCH_MAX;
    // The job asked for first (newest first), then near occupations, then skills, then meaning: the cap cuts the
    // weakest.
    const named = await this.ids(indexFilter(query), max);
    const near = query.occupations?.length
      ? await this.ids(indexFilter(query, 'near'), max - named.length)
      : [];
    const skilled = await this.bySkill(query);
    const bySkill = skilled.size
      ? await this.ids(
          {
            ...indexFilter(query, 'none'),
            _id: { $in: [...skilled.keys()].map((id) => ({ $oid: id })) },
          },
          max,
        )
      : [];
    const rank = new Map<string, number>();
    const add = (ids: string[], r: number) =>
      ids.forEach((id) => rank.has(id) || rank.set(id, r));
    add(named, FOUND.named);
    add(near, FOUND.near);
    add(bySkill, FOUND.skill);
    if (rank.size < max) add(await this.byMeaning(query, max), FOUND.skill);
    const ids = [...rank.keys()].slice(0, max);
    if (!ids.length) return [];
    const rows = await this.prisma.job.findMany({ where: { id: { in: ids } } });
    const order = new Map(ids.map((id, i) => [id, i]));
    return rows
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      .map((row) => ({
        ...fromIndexRow(row),
        found_rank: rank.get(row.id),
        ...(rank.get(row.id) === FOUND.skill && {
          found_skills: skilled.get(row.id) ?? [],
        }),
      }));
  }
}
