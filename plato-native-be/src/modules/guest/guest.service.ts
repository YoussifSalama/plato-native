import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Guest, GuestSearch, Prisma } from '@prisma/client';
import { run } from '@openai/agents';
import { createHash, randomBytes } from 'crypto';
import { IEnvParams } from '../../types/config/env.types';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../documents/storage.service';
import { TextExtractionService } from '../documents/text-extraction.service';
import {
  CvAnalysis,
  CvAnalysisService,
  profileInputOf,
} from '../profile-extraction/cv-analysis.service';
import { createPreferenceSuggestionAgent } from '../preferences/preferences-suggestion.agent';
import type { PreferenceSuggestion } from '../preferences/preferences.schema';
import { LEVEL } from '../preferences/profile-answers';
import {
  currencyEnum,
  industryEnum,
  jobTypeEnum,
  yearsExperienceEnum,
} from '../../common/onboarding-options';
import { JobSeekerDocumentService } from '../user/job-seeker-document.service';
import { JobSeekerDocumentVersionService } from '../user/job-seeker-document-version.service';
import { JobSeekerPreferenceService } from '../user/job-seeker-preference.service';
import { JobSeekerProfileService } from '../user/job-seeker-profile.service';
import {
  INDEX_FEEDS,
  LocalIndexAdapter,
} from '../discovery/adapters/local-index.adapter';
import { DiscoveryQuery } from '../discovery/adapters/types';
import {
  countryName,
  resolveCountry,
  SERVED_COUNTRIES,
} from '../discovery/countries';
import { fitsSearch } from '../discovery/discovery-run.helpers';
import {
  companyMark,
  isPlaceholderCompany,
  jobCompany,
} from '../discovery/company';
import { DiscoveryService } from '../discovery/discovery.service';
import {
  buildJobSeekerSnapshot,
  cvFacts,
  residenceOf,
  type JobSeekerSnapshot,
} from '../discovery/job-seeker-snapshot';
import {
  matchKeywords,
  MatchingService,
  rankDocuments,
} from '../discovery/matching.service';
import { metered } from '../usage/usage';
import { job } from '../health/jobs';

/** Jobs a visitor sees before signing up. The rest never leave the server until the guest is claimed. */
export const GUEST_OPEN = 2;
const DAY = 86_400_000;
export const GUEST_TTL_MS = 7 * DAY;
// Each guest costs two AI reads of a CV, with no account behind them.
// Limits apply in production only; local dev testing never hits "You've used your free searches".
const LIMITS = process.env.NODE_ENV === 'production';
const GUESTS_PER_IP_PER_DAY = LIMITS ? 3 : Infinity;
const CV_UPLOADS_PER_GUEST = LIMITS ? 3 : Infinity;
const SEARCHES_PER_GUEST = LIMITS ? 3 : Infinity;
const DAILY_MAX = LIMITS
  ? Number(process.env.GUEST_SEARCH_DAILY_MAX ?? 300)
  : Infinity;

export type GuestSearchInput = {
  roles: string[];
  countries: string[];
  remoteTypes: Array<'onsite' | 'hybrid' | 'remote'>;
  level: 'entry' | 'mid' | 'senior' | null;
};

export const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

const levelOf = (s: string | null | undefined): GuestSearchInput['level'] =>
  !s
    ? null
    : s === 'internship' || s === 'entry'
      ? 'entry'
      : s === 'mid'
        ? 'mid'
        : 'senior';

// Onboarding asks five levels (Entry, Mid, Senior, Lead / Manager, Director+); older single values are
// read as the nearest of them, as onboarding itself reads them.
const LEVELS: string[] = LEVEL.map(([, v]) => v);
const LEVEL_ALIAS: Record<string, string> = {
  internship: 'entry',
  manager: 'lead',
  executive: 'director_plus',
};
// Years of experience: the old buckets (0-1, 1-3, 5-10) as the new ones (0-2, 3-5, 6-10, 10+).
const YEARS_ALIAS: Record<string, string> = {
  '0-1': '0-2',
  '1-3': '0-2',
  '5-10': '6-10',
};
const ALL_WORK = ['remote', 'hybrid', 'onsite'];
const valid =
  <T>(e: { safeParse: (v: unknown) => { success: boolean } }) =>
  (v: T) =>
    e.safeParse(v).success;

/**
 * The preferences a claimed guest's account starts with, in onboarding's fields. What the visitor searched with
 * wins (an empty list there meant "any": every work setup, anywhere, any level); a guest with no finished search
 * keeps the CV's suggestion. Every value is one onboarding offers, so its profile screen shows them filled in.
 */
export function guestPreferences(
  s: PreferenceSuggestion | null,
  q: DiscoveryQuery | undefined,
) {
  const suggested = s?.seniority
    ? (LEVEL_ALIAS[s.seniority] ?? s.seniority)
    : null;
  const cvLevel = suggested && LEVELS.includes(suggested) ? suggested : null;
  // The page offers Entry / Mid / Senior; kept as the CV's own level when that is what the visitor left
  // ("Lead" reads as Senior on the page, and stays Lead here).
  const level = !q
    ? cvLevel
    : !q.level
      ? null
      : cvLevel && levelOf(cvLevel) === q.level
        ? cvLevel
        : q.level;
  const setup = (q ? q.remoteTypes : (s?.work_setup ?? [])).filter((w) =>
    ALL_WORK.includes(w),
  );
  const anySetup = q ? true : (s?.work_setup ?? []).includes('any');
  const years = s?.years_experience
    ? (YEARS_ALIAS[s.years_experience] ?? s.years_experience)
    : null;
  const requested = q?.requestedTitles ?? q?.titles ?? [];
  return {
    roles: q && requested.length ? requested : (s?.roles ?? []),
    preferred_locations: q
      ? q.countries.map((c) => countryName(c))
      : (s?.locations ?? []),
    work_setup: setup.length ? setup : anySetup ? ALL_WORK : [],
    preferred_job_types: (s?.employment_types ?? []).filter(valid(jobTypeEnum)),
    preferred_industries: (s?.industries ?? []).filter(valid(industryEnum)),
    salary_min: s?.salary_min ?? null,
    salary_max: s?.salary_max ?? null,
    salary_currency:
      s?.salary_currency && valid(currencyEnum)(s.salary_currency)
        ? s.salary_currency
        : null,
    salary_period: 'MONTHLY',
    seniority_levels: level ? [level] : [],
    seniority: level,
    years_experience: years && valid(yearsExperienceEnum)(years) ? years : null,
    // Not confirmed: a claimed guest still walks through onboarding, which opens with these filled in and
    // confirms them on its Continue.
    source: 'AI_SUGGESTED' as const,
  };
}

// The job index's own fields (country, work setup, level, employer), for the cards. Additive: nothing
// above them was renamed. No link among them.
const INDEX_FIELDS = {
  country_codes: true,
  cities: true,
  work_arrangement: true,
  experience_level: true,
  employment_types: true,
  visa_sponsorship: true,
  key_skills: true,
  taxonomies: true,
  org_industry: true,
  org_size: true,
  org_logo: true,
  org_domain: true,
} satisfies Prisma.JobSelect;

/** What a visitor may see of an open job: no link, so applying goes through an account. */
const OPEN_SELECT = {
  ...INDEX_FIELDS,
  description_html: true, // links taken out (noLinks) before it is sent
  id: true,
  title: true,
  company: true,
  location: true,
  remote_type: true,
  job_type: true,
  posted_at: true,
  salary_min: true,
  salary_max: true,
  salary_currency: true,
  company_url: true, // with raw: for the employer's logo (companyMark); neither is sent
  raw: true,
} satisfies Prisma.JobSelect;

// The locked jobs, shown read-only behind a blur (owner, 2026-11-26): enough to see what is waiting, never how to
// apply. No id, no link, no description: opening or applying to them needs an account.
const PREVIEW_SELECT = {
  ...INDEX_FIELDS,
  id: true, // only to keep the ranked order; stripped before sending
  title: true,
  company: true,
  location: true,
  remote_type: true,
  posted_at: true,
  company_url: true,
  raw: true,
} satisfies Prisma.JobSelect;
const PREVIEW_MAX = 30;

const https = (u: string | null) => (u?.startsWith('https://') ? u : null);

// The employer's logo the source or the index gave, or its website (for the app's favicon fallback); never the
// raw row.
const withMark = <
  T extends {
    company: string;
    company_url: string | null;
    raw: unknown;
    org_logo: string | null;
    org_domain: string | null;
  },
>({
  company_url,
  raw,
  ...job
}: T) => {
  const placeholder = isPlaceholderCompany(job.company);
  const mark = placeholder
    ? { logo: null, domain: null }
    : companyMark({ company_url, raw });
  return {
    ...job,
    // The index's placeholder "Company" shows a name from the employer's domain.
    company: jobCompany({ ...job, company_url }),
    company_logo: placeholder ? null : (mark.logo ?? https(job.org_logo)),
    company_domain: placeholder ? null : (mark.domain ?? job.org_domain),
  };
};

// The posting's text for a visitor: its links become plain text, so applying still goes through an account.
const noLinks = <T extends { description_html: string | null }>(job: T): T => ({
  ...job,
  description_html:
    job.description_html
      ?.replace(/<a\b[^>]*>/gi, '<span>')
      .replace(/<\/a\s*>/gi, '</span>') ?? null,
});

/** The search profile a guest's CV gives, in the shape every search reads (as an account's snapshot would). */
export function guestSnapshot(
  analysis: CvAnalysis,
  suggestion: PreferenceSuggestion | null,
  input: GuestSearchInput,
): JobSeekerSnapshot {
  const { skills, experienceKeywords, experiences } = cvFacts(
    analysis.extraction,
  );
  return {
    skills,
    roles: input.roles,
    preferredIndustries: suggestion?.industries ?? [],
    preferredLocations: input.countries.map((c) => countryName(c)),
    workSetup: input.remoteTypes,
    jobTypes: suggestion?.employment_types ?? [],
    experienceKeywords,
    yearsExperience: suggestion?.years_experience ?? null,
    seniority: input.level ?? suggestion?.seniority ?? null,
    experiences,
    willingToRelocate: false,
    visaSponsorshipRequired: false,
    residenceCountry: residenceOf(analysis.extraction.location),
    employmentStatus: null,
    salary: { min: null, currency: null, period: 'MONTHLY' },
  };
}

/** Live progress of a guest search (GuestSearch.progress), read by the page while it polls: the index read,
 * then how many it found, then how many fit and are being ranked. */
export type GuestSearchProgress = {
  phase: 'searching' | 'filtering' | 'ranking';
  found?: number;
  kept?: number;
};

@Injectable()
export class GuestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GuestService.name);
  private readonly claiming = new Set<string>(); // ponytail: in-memory lock, one API instance (like discovery runs)
  private purgeTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly storage: StorageService,
    private readonly text: TextExtractionService,
    private readonly cvAnalysis: CvAnalysisService,
    private readonly localIndex: LocalIndexAdapter,
    private readonly discovery: DiscoveryService,
    private readonly matching: MatchingService,
    private readonly documents: JobSeekerDocumentService,
    private readonly versions: JobSeekerDocumentVersionService,
    private readonly profiles: JobSeekerProfileService,
    private readonly preferences: JobSeekerPreferenceService,
  ) {}

  // A guest's CV is personal data held without an account: it goes after 7 days if never claimed.
  onModuleInit() {
    // Searches run in this process: one a restart cut off would spin on the visitor's page for good.
    void this.prisma.guestSearch
      .updateMany({ where: { status: 'RUNNING' }, data: { status: 'FAILED' } })
      .catch((e) => this.logger.warn(String(e)));
    this.purgeTimer = setInterval(
      job('guest-purge', 60 * 60_000, () => this.purge()),
      60 * 60_000,
    );
    this.purgeTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.purgeTimer);
  }

  async purge(now = Date.now()) {
    const old = await this.prisma.guest.findMany({
      where: { created_at: { lt: new Date(now - GUEST_TTL_MS) } },
      select: { id: true, cv_storage_key: true },
    });
    for (const g of old) await this.remove(g, true);
    return old.length;
  }

  private async remove(
    g: Pick<Guest, 'id' | 'cv_storage_key'>,
    withFile: boolean,
  ) {
    if (withFile && g.cv_storage_key)
      await this.storage.delete(g.cv_storage_key).catch(() => undefined);
    await this.prisma.guest
      .delete({ where: { id: g.id } })
      .catch(() => undefined);
  }

  find(token: string | undefined) {
    return token
      ? this.prisma.guest.findUnique({
          where: { token_hash: hashToken(token) },
        })
      : Promise.resolve(null);
  }

  private async tooMany(where: Prisma.GuestWhereInput, limit: number) {
    return (await this.prisma.guest.count({ where })) >= limit;
  }

  /** A new guest for this device. The raw token goes in the cookie; only its hash is kept. */
  private async create(ip: string | undefined, userAgent: string | undefined) {
    const since = new Date(Date.now() - DAY);
    if (
      (ip &&
        (await this.tooMany(
          { ip, created_at: { gte: since } },
          GUESTS_PER_IP_PER_DAY,
        ))) ||
      (await this.tooMany({ created_at: { gte: since } }, DAILY_MAX))
    )
      throw new HttpException(
        'You have used your free searches for today. Create a free account to keep searching.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const token = randomBytes(32).toString('base64url');
    const guest = await this.prisma.guest.create({
      data: {
        token_hash: hashToken(token),
        ip: ip ?? null,
        user_agent: userAgent?.slice(0, 300) ?? null,
      },
    });
    return { token, guest };
  }

  /** Step 1: the CV. Read it, and from it suggest the search (roles, places, work setup, level). */
  async uploadCv(
    token: string | undefined,
    file: Express.Multer.File,
    ip: string | undefined,
    userAgent: string | undefined,
  ) {
    let guest = await this.find(token);
    let newToken: string | null = null;
    if (!guest) ({ token: newToken, guest } = await this.create(ip, userAgent));
    if (guest.cv_uploads >= CV_UPLOADS_PER_GUEST)
      throw new HttpException(
        'Create a free account to upload another CV.',
        HttpStatus.TOO_MANY_REQUESTS,
      );

    let cvText: string;
    try {
      cvText = await this.text.extract(file.buffer, file.mimetype);
    } catch {
      throw new BadRequestException(
        'Plato could not read that file. Try a PDF or Word copy of your CV.',
      );
    }
    if (cvText.trim().length < 200)
      throw new BadRequestException(
        'That file has almost no text. Upload your CV as a PDF or Word file (not a scan).',
      );
    await this.prisma.guest.update({
      where: { id: guest.id },
      data: { cv_uploads: { increment: 1 } },
    });

    const analysis = await this.cvAnalysis.analyze(cvText);
    const suggestion = await this.suggest(analysis).catch((e) => {
      this.logger.warn(`guest suggestion failed: ${String(e)}`);
      return null;
    });
    const key = await this.storage.upload(file, `guest-cvs/${guest.id}`);
    if (guest.cv_storage_key)
      await this.storage.delete(guest.cv_storage_key).catch(() => undefined);
    guest = await this.prisma.guest.update({
      where: { id: guest.id },
      data: {
        cv_storage_key: key,
        cv_name: file.originalname.slice(0, 200),
        cv_mime: file.mimetype,
        cv_text: cvText,
        analysis: analysis as unknown as Prisma.InputJsonValue,
        suggestion: suggestion ?? undefined,
      },
    });
    return { token: newToken, view: await this.view(guest) };
  }

  // The same suggestion onboarding makes from a confirmed profile.
  private async suggest(analysis: CvAnalysis) {
    const model = this.config.get<IEnvParams>('env')!.profileExtractionModel;
    const result = metered(
      'guest.preferences',
      model,
      await run(
        createPreferenceSuggestionAgent(model),
        JSON.stringify(analysis.extraction),
      ),
    );
    return result.finalOutput ?? null;
  }

  /** Everything the page needs to pick up where the visitor was: the CV, the suggested search, the latest search. */
  async view(guest: Guest) {
    const analysis = guest.analysis as unknown as CvAnalysis | null;
    const s = guest.suggestion as unknown as PreferenceSuggestion | null;
    const latest = await this.prisma.guestSearch.findFirst({
      where: { guest_id: guest.id },
      orderBy: { created_at: 'desc' },
    });
    const exp = analysis?.extraction.experience[0];
    return {
      cv: guest.cv_name ? { name: guest.cv_name } : null,
      profile: analysis
        ? {
            title: exp?.title ?? null,
            company: exp?.company ?? null,
            skills: analysis.extraction.skills.slice(0, 8),
            location: [
              analysis.extraction.location.city,
              analysis.extraction.location.country,
            ]
              .filter(Boolean)
              .join(', '),
          }
        : null,
      draft: analysis
        ? {
            roles: (s?.roles.length ? s.roles : exp ? [exp.title] : []).slice(
              0,
              2,
            ),
            countries: [
              ...new Set(
                [...(s?.locations ?? []), analysis.extraction.location.country]
                  .map((l) => (l ? resolveCountry(l) : null))
                  // Only the served countries (Egypt, Saudi Arabia, UAE).
                  .filter(
                    (c): c is NonNullable<typeof c> =>
                      !!c && SERVED_COUNTRIES.includes(c),
                  ),
              ),
            ].slice(0, 3),
            remoteTypes: (s?.work_setup ?? []).filter(
              (w): w is GuestSearchInput['remoteTypes'][number] =>
                w === 'remote' || w === 'hybrid' || w === 'onsite',
            ),
            level: levelOf(s?.seniority),
          }
        : null,
      search: latest ? await this.searchView(latest) : null,
      picked: guest.picked_job_ids,
    };
  }

  /** Step 2: the search, from the CV and what the visitor picked. Plato's own index only. */
  async startSearch(guest: Guest, input: GuestSearchInput) {
    const analysis = guest.analysis as unknown as CvAnalysis | null;
    if (!analysis) throw new ConflictException('Upload your CV first');
    const running = await this.prisma.guestSearch.findFirst({
      where: { guest_id: guest.id, status: 'RUNNING' },
    });
    if (running) return this.searchView(running);
    const [mine, today] = await Promise.all([
      this.prisma.guestSearch.count({ where: { guest_id: guest.id } }),
      this.prisma.guestSearch.count({
        where: { created_at: { gte: new Date(Date.now() - DAY) } },
      }),
    ]);
    if (mine >= SEARCHES_PER_GUEST || today >= DAILY_MAX)
      throw new HttpException(
        'Create a free account to keep searching.',
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const snapshot = guestSnapshot(
      analysis,
      guest.suggestion as unknown as PreferenceSuggestion | null,
      input,
    );
    // The same query a signed-in New search builds (titles planned from the CV), read from the job index.
    // exact: the four answers ARE the search. An empty work setup or level means any; nothing the visitor never
    // saw (the CV suggestion's job types or level) narrows it.
    const query: DiscoveryQuery = await this.discovery.queryFromSnapshot(
      snapshot,
      {
        exact: true,
        titles: input.roles,
        countries: input.countries,
        remoteTypes: input.remoteTypes,
        ...(input.level && { level: input.level }),
      },
    );
    const row = await this.prisma.guestSearch.create({
      data: {
        guest_id: guest.id,
        query: query as unknown as Prisma.InputJsonValue,
      },
    });
    // ponytail: in-process fire-and-forget, like discovery runs; the page polls.
    void this.runSearch(row.id, query, snapshot);
    return this.searchView(row);
  }

  private async runSearch(
    id: string,
    query: DiscoveryQuery,
    snapshot: JobSeekerSnapshot,
  ) {
    // What the page shows while it waits: the index read, then the filter and the ranking.
    // Every step writes the real numbers; nothing is estimated.
    const progress: GuestSearchProgress = { phase: 'searching' };
    const save = () =>
      this.prisma.guestSearch
        .update({
          where: { id },
          data: { progress: progress },
        })
        .catch(() => undefined); // progress is a nicety; never fail the search for it
    try {
      await save();
      const found = await this.localIndex.discover(query);
      progress.phase = 'filtering';
      progress.found = found.length;
      await save();
      const kept = found.filter((j) => fitsSearch(j, query));
      progress.phase = 'ranking';
      progress.kept = kept.length;
      await save();
      const ids = await this.discovery.indexJobIds(kept);
      // Newest first (owner, 14 Dec); jobs posted the same day keep their fit against the CV.
      const jobs = await this.prisma.job.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          title: true,
          company: true,
          description: true,
          posted_at: true,
          created_at: true,
        },
      });
      // Best match first; equal matches newest posted day first (owner, 17 Dec).
      const day = (i: number) =>
        Math.floor(
          (jobs[i].posted_at ?? jobs[i].created_at).getTime() / 86_400_000,
        );
      const order = rankDocuments(
        jobs.map((j) =>
          [j.title, j.company, j.description ?? ''].join(' ').toLowerCase(),
        ),
        matchKeywords(snapshot),
        (a, b) => day(b) - day(a),
      );
      // The job asked for first, near ones next, then those only a skill brought (the sort keeps the order above).
      const foundAs = new Map(kept.map((j) => [j.job_id, j.found_rank ?? 0]));
      const rank = (i: number) => foundAs.get(jobs[i].id) ?? 0;
      order.sort((a, b) => rank(a) - rank(b));
      await this.prisma.guestSearch.update({
        where: { id },
        data: {
          status: 'DONE',
          job_ids: order.map((i) => jobs[i].id),
          found_ranks: order.map(rank),
        },
      });
    } catch (err) {
      this.logger.error(`Guest search ${id} failed`, err);
      await this.prisma.guestSearch
        .update({
          where: { id },
          data: {
            status: 'FAILED',
            error: err instanceof Error ? err.message : String(err),
          },
        })
        .catch(() => undefined);
    }
  }

  searchOf(guestId: string, id: string) {
    return this.prisma.guestSearch.findFirst({
      where: { id, guest_id: guestId },
    });
  }

  private indexCount = { n: 0, at: 0 };
  /** Open jobs in Plato's own index (same rule as the search: index feed, not expired), counted at most every 10 min; 0 when unknown. */
  private async indexTotal() {
    if (Date.now() - this.indexCount.at < 10 * 60_000) return this.indexCount.n;
    try {
      const n = await this.prisma.job.count({
        where: {
          feed: { in: INDEX_FEEDS },
          OR: [{ expired_at: null }, { expired_at: { isSet: false } }],
        },
      });
      this.indexCount = { n, at: Date.now() };
      return n;
    } catch {
      return 0;
    }
  }

  /** Two open jobs, and only a count for the rest: no titles, no companies, no ids, nothing a page could unblur. */
  async searchView(row: GuestSearch) {
    const query = row.query as unknown as DiscoveryQuery;
    const base = {
      id: row.id,
      status: row.status,
      roles: query.requestedTitles ?? query.titles,
      countries: query.countries,
      // The rest of what was searched, so a refresh retries or widens this search, not the CV's suggestion.
      remoteTypes: (query.remoteTypes ?? []).filter(
        (r): r is GuestSearchInput['remoteTypes'][number] => r !== 'any',
      ),
      level: query.level ?? null,
      progress: (row.progress as unknown as GuestSearchProgress | null) ?? null,
    };
    if (row.status !== 'DONE')
      return { ...base, total: 0, open: [], locked: 0, preview: [] };
    const openIds = row.job_ids.slice(0, GUEST_OPEN);
    const previewIds = row.job_ids.slice(GUEST_OPEN, GUEST_OPEN + PREVIEW_MAX);
    const [jobs, rest] = await Promise.all([
      this.prisma.job.findMany({
        where: { id: { in: openIds } },
        select: OPEN_SELECT,
      }),
      this.prisma.job.findMany({
        where: { id: { in: previewIds } },
        select: PREVIEW_SELECT,
      }),
    ]);
    const open = openIds.flatMap((jid) =>
      jobs.filter((j) => j.id === jid).map((j) => noLinks(withMark(j))),
    );
    const preview = previewIds.flatMap((jid) =>
      rest
        .filter((j) => j.id === jid)
        .map((j) => {
          const { id, ...job } = withMark(j);
          void id; // the ranked order only; never sent
          return job;
        }),
    );
    return {
      ...base,
      total: row.job_ids.length,
      index_total: await this.indexTotal(),
      open,
      locked: Math.max(0, row.job_ids.length - open.length),
      preview,
    };
  }

  /** The open jobs the visitor ticked. Anything else is ignored. */
  async pick(guest: Guest, jobIds: string[]) {
    const latest = await this.prisma.guestSearch.findFirst({
      where: { guest_id: guest.id, status: 'DONE' },
      orderBy: { created_at: 'desc' },
    });
    const open = latest?.job_ids.slice(0, GUEST_OPEN) ?? [];
    const picked = jobIds.filter((id) => open.includes(id));
    await this.prisma.guest.update({
      where: { id: guest.id },
      data: { picked_job_ids: picked },
    });
    return { picked };
  }

  /**
   * After signup or login on the same device: the guest becomes the account's own. A new account takes the CV, the
   * profile read from it and the search choices as its preferences, unconfirmed: onboarding still runs, prefilled
   * with them, and the search stays on the account. An account
   * that already has a CV keeps its own profile and only gains the search. The guest row is then deleted.
   */
  async claim(token: string | undefined, jobSeekerId: string) {
    const guest = await this.find(token);
    if (!guest || this.claiming.has(guest.id)) return { threadId: null };
    this.claiming.add(guest.id);
    try {
      const analysis = guest.analysis as unknown as CvAnalysis | null;
      const latest = await this.prisma.guestSearch.findFirst({
        where: { guest_id: guest.id, status: 'DONE' },
        orderBy: { created_at: 'desc' },
      });
      const current = await this.versions.getCurrent(jobSeekerId);
      const hasCv = current
        ? (await this.documents.listByVersion(current.id)).some(
            (d) => d.type === 'CV_RESUME',
          )
        : false;

      const tookCv = !hasCv && !!analysis && !!guest.cv_storage_key;
      if (tookCv) {
        const version = await this.versions.getOrCreateCurrent(jobSeekerId);
        const doc = await this.documents.add(jobSeekerId, {
          type: 'CV_RESUME',
          url: guest.cv_storage_key!,
          name: guest.cv_name ?? 'CV',
          storage_key: guest.cv_storage_key!,
          document_version_id: version.id,
        });
        await this.documents.update(doc.id, {
          status: 'READY',
          extracted_text: guest.cv_text ?? '',
        });
        await this.profiles.replaceProfile(
          jobSeekerId,
          profileInputOf(analysis),
        );
        await this.versions.markAnalyzed(version.id);
        await this.preferences.upsert(
          jobSeekerId,
          guestPreferences(
            guest.suggestion as unknown as PreferenceSuggestion | null,
            latest?.query as unknown as DiscoveryQuery | undefined,
          ),
        );
      }

      const threadId = latest
        ? await this.moveSearch(jobSeekerId, latest, guest.picked_job_ids)
        : null;
      // The CV file now belongs to the account's document; otherwise it goes with the guest.
      await this.remove(guest, !tookCv);
      return { threadId };
    } finally {
      this.claiming.delete(guest.id);
    }
  }

  /** The guest search as a normal finished search on the account: a thread, a run, every job a match. */
  private async moveSearch(
    jobSeekerId: string,
    search: GuestSearch,
    picked: string[],
  ) {
    const query = search.query as unknown as DiscoveryQuery;
    const n = search.job_ids.length;
    const thread = await this.prisma.chatThread.create({
      data: {
        job_seeker_id: jobSeekerId,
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
        thread_id: thread.id,
        status: 'DONE',
        query: query as unknown as Prisma.InputJsonValue,
        progress: {
          stage: 'done',
          sources: { index: { status: 'DONE', fetched: n } },
          merged: n,
          filtered: n,
          ranked: n,
        },
        fetched: n,
        matched: n,
        finished_at: new Date(),
      },
    });
    const now = new Date();
    for (const [i, job_id] of search.job_ids.entries()) {
      const save = picked.includes(job_id)
        ? { saved: true, saved_at: now }
        : {};
      await this.prisma.jobSeekerJobMatch.upsert({
        where: {
          job_seeker_id_job_id: { job_seeker_id: jobSeekerId, job_id },
        },
        create: {
          job_seeker_id: jobSeekerId,
          job_id,
          discovery_run_id: run.id,
          discovery_run_ids: [run.id],
          found_rank: search.found_ranks[i] ?? 0,
          ...save,
        },
        update: {
          discovery_run_id: run.id,
          discovery_run_ids: { push: run.id },
          ...save,
        },
      });
    }
    await this.matching.rankMatches(
      jobSeekerId,
      await buildJobSeekerSnapshot(this.prisma, this.preferences, jobSeekerId),
    );
    return thread.id;
  }
}
