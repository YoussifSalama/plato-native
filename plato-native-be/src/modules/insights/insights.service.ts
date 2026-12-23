import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AlertCadence } from '@prisma/client';
import { randomBytes } from 'crypto';
import {
  companyMark,
  isPlaceholderCompany,
  normalizeCompany,
} from '../discovery/company';
import { companySpellings } from '../discovery/company-spellings';
import {
  indexFilter,
  INDEX_FEEDS,
} from '../discovery/adapters/local-index.adapter';
import { resolveCountry, SERVED_COUNTRIES } from '../discovery/countries';
import { DiscoveryService } from '../discovery/discovery.service';
import { OccupationService } from '../occupation/occupation.service';
import { CompanyCatalogService } from './company-catalog.service';
import { ModuleRef } from '@nestjs/core';
import { CreditsService } from '../credits/credits.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { JobSeekerService } from '../user/job-seeker.service';
import { AlertMatcherService } from './alert-matcher.service';
import { CADENCE_DAYS, limitsFor } from './alert-rules';
import {
  NO_WORK,
  Work,
  occupationMatch,
  occupationWhere,
  wantedWork,
  workOf,
} from './seeker-work';
import { Prisma } from '@prisma/client';

// Companies only (owner, 22 Dec): followed job titles (FIELD) are older rows that send nothing.
export type NewAlert = { kind: 'COMPANY'; company: string };

export interface SettingsPatch {
  cadence?: AlertCadence;
  email?: boolean;
  in_app?: boolean;
}

const DAY = 86_400_000;
// Open job-index rows: the only jobs the Following page counts, suggests and searches (board 4b).
// Only the served countries (Egypt, Saudi Arabia, UAE), like every search and list.
const INDEX_OPEN = {
  feed: { $in: INDEX_FEEDS },
  expired_at: null,
  country_codes: { $in: SERVED_COUNTRIES },
};
const OPEN: Prisma.JobWhereInput = {
  OR: [{ expired_at: null }, { expired_at: { isSet: false } }],
};
// Index rows whose employer is unnamed carry the word "Company": never a company to show or follow.
const isPlaceholder = (key: string) => !key || key === 'company';
const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export type CompanyPick = {
  name: string;
  key: string;
  jobs: number;
  logo: string | null;
  domain: string | null;
  example?: string | null;
  // fit = roles matching the seeker's titles, level and places ("12 roles for you"); hiring = open roles.
  basis?: 'fit' | 'hiring';
};
// One page of a list read one extra item ahead: that item only tells whether there is a next page.
export type PickPage = { items: CompanyPick[]; hasMore: boolean };
const pageOf = <T>(xs: T[], take: number) => ({
  items: xs.slice(0, take),
  hasMore: xs.length > take,
});

// A seeker's job alerts: what they follow, how often they hear, and what was sent.
@Injectable()
export class InsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seekers: JobSeekerService,
    private readonly credits: CreditsService,
    private readonly matcher: AlertMatcherService,
    private readonly mail: MailService,
    // Optional so specs that build the service by hand still work; Nest always provides it.
    @Optional() private readonly catalog?: CompanyCatalogService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly discovery?: DiscoveryService,
    @Optional() private readonly occupations?: OccupationService,
  ) {}

  /** The occupations the seeker looks for (seeker-work.ts): what their follows send and their counts count. */
  private async workFor(jobSeekerId: string): Promise<Work> {
    if (!this.discovery) return NO_WORK;
    return wantedWork(
      this.occupations,
      await this.discovery.snapshotFor(jobSeekerId),
    ).catch(() => NO_WORK);
  }

  // The crawler is loaded when first needed: its import chain reaches the ESM-only agents SDK, which specs cannot load.
  private async crawler() {
    if (!this.moduleRef) return null;
    const { CompanyCrawlerService } = await import('./company-crawler.service');
    return this.moduleRef.get(CompanyCrawlerService, { strict: false });
  }

  private async seekerId(userId: string) {
    const s = await this.seekers.getByUserId(userId);
    if (!s) throw new NotFoundException('Job seeker profile not found');
    return s.id;
  }

  private settingsFor(jobSeekerId: string) {
    return this.prisma.alertSettings.upsert({
      where: { job_seeker_id: jobSeekerId },
      create: {
        job_seeker_id: jobSeekerId,
        unsubscribe_token: randomBytes(24).toString('base64url'),
        last_digest_at: null,
      },
      update: {},
    });
  }

  /**
   * The Following page's header: the plan's limits, how many companies and titles are followed (counted in the
   * database) and the alert settings. The follows themselves come a page at a time from alerts().
   */
  async overview(userId: string) {
    const id = await this.seekerId(userId);
    const [company, field, settings, account] = await Promise.all([
      this.prisma.jobAlert.count({
        where: { job_seeker_id: id, kind: 'COMPANY' },
      }),
      this.prisma.jobAlert.count({
        where: { job_seeker_id: id, kind: 'FIELD' },
      }),
      this.settingsFor(id),
      this.credits.account(userId),
    ]);
    return {
      plan: account.plan,
      limits: limitsFor(account.plan),
      used: { field, company },
      newSince: this.newSince(settings),
      settings: {
        cadence: settings.cadence,
        email: settings.email,
        in_app: settings.in_app,
        emailAvailable: this.mail.enabled,
      },
    };
  }

  // "N new jobs" on a followed company: index jobs Plato first saw since the last alert went out (none yet: the
  // last cadence's days). The Jobs page's Following tab counts "new" from the same moment.
  private newSince(s: { last_digest_at: Date | null; cadence: AlertCadence }) {
    return new Date(
      s.last_digest_at?.getTime() ?? Date.now() - CADENCE_DAYS[s.cadence] * DAY,
    );
  }

  /**
   * One page of what the seeker follows (board 4b), newest first: companies or job titles, narrowed by a typed
   * name, each with its open and new jobs counted by the Following tab's rule. Only this page's counts are read.
   */
  async alerts(
    userId: string,
    kind: 'COMPANY' | 'FIELD',
    q = '',
    skip = 0,
    take = 8,
  ) {
    const id = await this.seekerId(userId);
    const term = q.trim().slice(0, 80);
    const where: Prisma.JobAlertWhereInput = {
      job_seeker_id: id,
      kind,
      ...(term && {
        [kind === 'COMPANY' ? 'company' : 'title']: {
          contains: term,
          mode: 'insensitive',
        },
      }),
    };
    const [rows, total, settings] = await Promise.all([
      this.prisma.jobAlert.findMany({
        where,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      this.prisma.jobAlert.count({ where }),
      this.settingsFor(id),
    ]);
    return {
      items: await this.views(
        rows,
        this.newSince(settings),
        await this.workFor(id),
      ),
      total,
      hasMore: skip + rows.length < total,
    };
  }

  /** Follows as the page shows them: a company's open and new jobs (since `since`) of the seeker's own work. */
  private async views(
    alerts: {
      id: string;
      kind: 'COMPANY' | 'FIELD';
      title: string | null;
      location: string | null;
      remote_only: boolean | null;
      company: string | null;
      paused: boolean;
      created_at: Date;
    }[],
    since: Date,
    work: Work,
  ) {
    const reach = await this.companyReach(
      alerts.flatMap((a) =>
        a.kind === 'COMPANY' && a.company ? [a.company] : [],
      ),
      work,
      since,
    );
    return alerts.map((a) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      location: a.location,
      remote_only: !!a.remote_only,
      company: a.company,
      paused: a.paused,
      // Where "N new" starts: the Jobs page's Following tab lists exactly these for this follow.
      ...(a.kind === 'COMPANY' && { new_since: since }),
      ...(a.kind === 'COMPANY' && a.company && reach.get(a.company)),
      created_at: a.created_at,
    }));
  }

  async create(userId: string, input: NewAlert) {
    // "Company" is what the index holds for an unnamed employer (Workable rows): not one company to follow.
    if (
      input.kind !== 'COMPANY' ||
      isPlaceholder(normalizeCompany(input.company).key)
    )
      throw new BadRequestException('Type the name of the company to follow.');
    const id = await this.seekerId(userId);
    const { plan } = await this.credits.account(userId);
    const limit = limitsFor(plan).company;
    const used = await this.prisma.jobAlert.count({
      where: { job_seeker_id: id, kind: 'COMPANY' },
    });
    if (used >= limit)
      throw new ForbiddenException({
        code: 'alert_limit',
        message: `Your plan lets you follow ${limit} companies. Unfollow one or upgrade for more.`,
        limit,
        plan,
      });

    const c = normalizeCompany(input.company);
    const data = {
      title: null,
      location: null,
      remote_only: null,
      company: c.name,
      company_key: c.key,
    };
    // The same company twice is just the one follow.
    const twin = await this.prisma.jobAlert.findFirst({
      where: { job_seeker_id: id, kind: 'COMPANY', company_key: c.key },
    });
    const settings = await this.settingsFor(id);
    const work = await this.workFor(id);
    if (twin)
      return (await this.views([twin], this.newSince(settings), work))[0];

    const alert = await this.prisma.jobAlert.create({
      data: { job_seeker_id: id, kind: 'COMPANY', paused: false, ...data },
    });
    // Holding its first matches for the next alert takes ~10 s on a big employer: done after the answer, so the
    // page's Follow is instant. The card's counts below read the job index, not those matches.
    // A new company follow: into the catalogue and visited now, not on the next crawl round (docs/rag/05-company-jobs.md).
    const key = alert.company_key;
    void Promise.resolve(this.matcher.seed(alert))
      .then(async () => {
        if (!key || !this.catalog) return;
        await this.catalog.syncFollowers();
        await (await this.crawler())?.visitNow(key);
        await this.matcher.seed(alert);
      })
      .catch(() => undefined);
    // The card as the page shows it, with its jobs counted, so the page needs no second read.
    return (await this.views([alert], this.newSince(settings), work))[0];
  }

  async remove(userId: string, alertId: string) {
    const alert = await this.owned(userId, alertId);
    // Jobs it found but hasn't sent yet go with it; sent ones stay in their digests.
    await this.prisma.alertMatch.deleteMany({
      where: { alert_id: alert.id, sent_at: null },
    });
    await this.prisma.jobAlert.delete({ where: { id: alert.id } });
    return { ok: true };
  }

  async updateSettings(userId: string, patch: SettingsPatch) {
    const id = await this.seekerId(userId);
    await this.settingsFor(id);
    const s = await this.prisma.alertSettings.update({
      where: { job_seeker_id: id },
      data: patch,
    });
    return { cadence: s.cadence, email: s.email, in_app: s.in_app };
  }

  /**
   * Each company's logo, from its newest job in the index that carries one: the logo the source gave (LinkedIn) or
   * the company's own website (for its icon). Keyed by lower-cased name.
   */
  private async marks(names: string[]) {
    const out = new Map<
      string,
      { logo: string | null; domain: string | null }
    >();
    await Promise.all(
      [...new Set(names.filter(Boolean))].slice(0, 40).map(async (name) => {
        // A logo is cosmetic: a failed lookup shows the initials, never breaks the page.
        const rows = ((await this.prisma.job
          ?.findRaw?.({
            filter: {
              company: {
                $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
                $options: 'i',
              },
              source: { $ne: 'MANUAL' },
              $or: [
                { org_logo: { $type: 'string' } },
                { org_domain: { $type: 'string' } },
                { 'raw.companyLogo': { $type: 'string' } },
                { 'raw.companyWebsite': { $type: 'string' } },
                { company_url: { $type: 'string' } },
              ],
            },
            options: {
              projection: {
                company_url: 1,
                org_logo: 1,
                org_domain: 1,
                'raw.companyLogo': 1,
                'raw.companyWebsite': 1,
              },
              sort: { created_at: -1 },
              limit: 5,
            },
          })
          .catch(() => [])) ?? []) as unknown as {
          company_url?: string;
          org_logo?: string;
          org_domain?: string;
          raw?: unknown;
        }[];
        const found = rows.map((r) => companyMark(r));
        const logo = found.find((m) => m.logo)?.logo ?? null;
        const domain = found.find((m) => m.domain)?.domain ?? null;
        if (logo || domain) out.set(name.toLowerCase(), { logo, domain });
      }),
    );
    // No mark in the index (a company nobody's search found yet): the catalogue's website gives its logo.
    const missing = [
      ...new Set(names.filter((n) => n && !out.has(n.toLowerCase()))),
    ];
    const sites = await this.catalog
      ?.websites(missing.map((n) => normalizeCompany(n).key).filter(Boolean))
      .catch(() => null);
    for (const n of missing) {
      const site = sites?.get(normalizeCompany(n).key);
      if (site) out.set(n.toLowerCase(), { logo: null, domain: site });
    }
    return out;
  }
  private markOf = (
    m: Map<string, { logo: string | null; domain: string | null }>,
    name: string | null | undefined,
  ) =>
    (name && !isPlaceholderCompany(name) && m.get(name.toLowerCase())) || {
      logo: null,
      domain: null,
    };

  private async companyReach(companies: string[], work: Work, since?: Date) {
    const out = new Map<
      string,
      {
        open: number;
        new_count: number;
        logo: string | null;
        domain: string | null;
      }
    >();
    const marks = await this.marks(companies);
    await Promise.all(
      [...new Set(companies)].map(async (name) => {
        // Every spelling the index holds for this employer ("Blackstone", "BlackStone Inc."), by the
        // same key alerts match on. An exact-name count showed "0 open" (owner, 30 Nov).
        // One rule with the Jobs page's Following tab (job-list followingWhere): open job-index rows, so a
        // card's "N open jobs" / "N new jobs" is exactly what its link lists.
        // Only the seeker's own work (seeker-work.ts): what the follow's alerts send. No work known: none.
        const where: Prisma.JobWhereInput = {
          company: { in: await companySpellings(this.prisma, [name]) },
          feed: { in: INDEX_FEEDS },
          country_codes: { hasSome: SERVED_COUNTRIES },
          AND: [
            { OR: [{ expired_at: null }, { expired_at: { isSet: false } }] },
            work.codes.length ? occupationWhere(work) : { id: { in: [] } },
          ],
        };
        const [open, fresh] = await Promise.all([
          this.prisma.job.count({ where }),
          // New since the last alert: open index rows Plato first saw after `since`.
          since
            ? this.prisma.job.count({
                where: { ...where, created_at: { gte: since } },
              })
            : 0,
        ]);
        out.set(name, {
          open,
          new_count: fresh,
          ...this.markOf(marks, name),
        });
      }),
    );
    return out;
  }

  /**
   * The seeker's job wishes as an index query: onboarding's titles, level and places (preferences), else the
   * titles and places of their latest searches. Null when there are no titles at all.
   */
  private async wishes(jobSeekerId: string) {
    const [prefs, runs, seeker] = await Promise.all([
      this.prisma.jobSeekerPreference
        ?.findUnique?.({ where: { job_seeker_id: jobSeekerId } })
        .catch(() => null),
      this.prisma.discoveryRun
        ?.findMany?.({
          where: { job_seeker_id: jobSeekerId },
          orderBy: { started_at: 'desc' },
          select: { query: true },
          take: 5,
        })
        .catch(() => [] as { query: Prisma.JsonValue }[]),
      this.prisma.jobSeeker
        ?.findUnique?.({
          where: { id: jobSeekerId },
          select: { location: true },
        })
        .catch(() => null),
    ]);
    const strs = (v: unknown) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === 'string' && !!x.trim())
        : [];
    const fromRuns = (k: string) => [
      ...new Set(
        (runs ?? []).flatMap((r) =>
          strs((r.query as Record<string, unknown>)?.[k]),
        ),
      ),
    ];
    const titles = prefs?.roles?.length ? prefs.roles : fromRuns('titles');
    if (!titles.length) return null;
    const locations = prefs?.preferred_locations?.length
      ? prefs.preferred_locations
      : fromRuns('locations');
    const home = seeker?.location as { city?: string; country?: string } | null;
    const remoteTypes = (prefs?.work_setup ?? []).filter(
      (w): w is 'onsite' | 'hybrid' | 'remote' | 'any' =>
        ['onsite', 'hybrid', 'remote', 'any'].includes(w),
    );
    return {
      titles: titles.slice(0, 8),
      locations: locations.slice(0, 6),
      remoteTypes,
      willingToRelocate: !!prefs?.willing_to_relocate,
      seniorityLevels: prefs?.seniority_levels ?? [],
      homeCountry: home
        ? resolveCountry([home.city, home.country].filter(Boolean).join(', '))
        : null,
    };
  }

  /**
   * Companies among open job-index rows matching a raw filter, most open roles first, one per employer (every
   * spelling of a name counts under its key). Logo and website come with the count.
   */
  private async companyCounts(
    match: Record<string, unknown>,
    exclude: Set<string>,
    limit: number,
  ): Promise<CompanyPick[]> {
    const rows = (await this.prisma.job.aggregateRaw({
      pipeline: [
        { $match: match },
        {
          $group: {
            _id: '$company',
            n: { $sum: 1 },
            logo: { $max: '$org_logo' },
            domain: { $max: '$org_domain' },
          },
        },
        { $sort: { n: -1, _id: 1 } },
        { $limit: limit * 2 + 40 },
      ] as Prisma.InputJsonValue[],
    })) as unknown as {
      _id: string | null;
      n: number;
      logo?: string | null;
      domain?: string | null;
    }[];
    const by = new Map<string, CompanyPick>();
    for (const r of rows) {
      const c = normalizeCompany(r._id);
      if (isPlaceholder(c.key) || exclude.has(c.key)) continue;
      const hit = by.get(c.key);
      if (hit) {
        hit.jobs += r.n;
        hit.logo ??= r.logo || null;
        hit.domain ??= r.domain || null;
      } else
        by.set(c.key, {
          ...c,
          jobs: r.n,
          logo: r.logo || null,
          domain: r.domain || null,
        });
    }
    return [...by.values()]
      .sort((a, b) => b.jobs - a.jobs || a.name.localeCompare(b.name))
      .slice(0, limit);
  }

  private async followedKeys(jobSeekerId: string) {
    const follows = await this.prisma.jobAlert.findMany({
      where: { job_seeker_id: jobSeekerId, kind: 'COMPANY' },
      select: { company_key: true },
    });
    return new Set(
      follows.map((f) => f.company_key).filter((k): k is string => !!k),
    );
  }

  /**
   * "Suggested for you" (board 4b): employers with the most open index roles that fit the seeker's titles, level and
   * places, not followed yet. No titles yet: the companies behind their own matches, else the ones hiring most.
   */
  async suggested(userId: string, skip = 0, take = 12): Promise<PickPage> {
    return pageOf(await this.suggestedPicks(userId, skip, take + 1), take);
  }

  private async suggestedPicks(
    userId: string,
    skip: number,
    take: number,
  ): Promise<CompanyPick[]> {
    const id = await this.seekerId(userId);
    const followed = await this.followedKeys(id);
    const end = skip + take;
    const wish = await this.wishes(id);
    const work = wish ? await this.workFor(id) : NO_WORK;
    if (wish && work.codes.length) {
      // Employers hiring the seeker's own work (their occupation, not the words of a title), in their places.
      const fit = await this.companyCounts(
        {
          $and: [
            indexFilter({ ...wish, titles: [], occupations: [] }, 'none'),
            occupationMatch(work),
          ],
        },
        followed,
        end,
      );
      if (fit.length)
        return fit
          .slice(skip, end)
          .map((c) => ({ ...c, basis: 'fit' as const }));
    }
    const matches = await this.prisma.jobSeekerJobMatch.findMany({
      where: {
        job_seeker_id: id,
        hidden: false,
        job: { is: { feed: { in: INDEX_FEEDS }, ...OPEN } },
      },
      select: { job: { select: { company: true, title: true } } },
      orderBy: { discovered_at: 'desc' },
      take: 1000,
    });
    const by = new Map<
      string,
      { name: string; key: string; jobs: number; titles: Map<string, number> }
    >();
    for (const { job } of matches) {
      const c = normalizeCompany(job.company);
      if (isPlaceholder(c.key) || followed.has(c.key)) continue;
      const hit = by.get(c.key) ?? { ...c, jobs: 0, titles: new Map() };
      hit.jobs++;
      hit.titles.set(job.title, (hit.titles.get(job.title) ?? 0) + 1);
      by.set(c.key, hit);
    }
    // A new seeker with nothing to go on: the companies hiring most on Plato now (owner, 30 Nov).
    if (!by.size)
      return (await this.companyCounts(INDEX_OPEN, followed, end))
        .slice(skip, end)
        .map((c) => ({ ...c, example: null, basis: 'hiring' as const }));
    const top = [...by.values()]
      .sort((a, b) => b.jobs - a.jobs)
      .slice(skip, end);
    const marks = await this.marks(top.map((c) => c.name));
    return top.map(({ titles, ...c }) => ({
      ...c,
      ...this.markOf(marks, c.name),
      example: [...titles].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      basis: 'fit' as const,
    }));
  }

  /**
   * The follow box (board 4b): any employer in the job index whose name holds what was typed, most open roles
   * first; nothing typed = the ones hiring most now. Counted over the whole index, never a sample.
   */
  async companies(
    userId: string,
    q: string,
    skip = 0,
    take = 12,
  ): Promise<PickPage> {
    const term = q.trim().slice(0, 80);
    const match = term
      ? { ...INDEX_OPEN, company: { $regex: escapeRx(term), $options: 'i' } }
      : INDEX_OPEN;
    // Companies already followed are left out (they show in "Companies you follow"), so pages never repeat them.
    const followed = await this.followedKeys(await this.seekerId(userId));
    const end = skip + take + 1;
    return pageOf(
      (await this.companyCounts(match, followed, end))
        .slice(skip, end)
        .map((c) => ({ ...c, basis: 'hiring' as const })),
      take,
    );
  }

  /**
   * A search with few results (module 1): the employers hiring that work (the occupation of the title, any name or
   * language), in the places searched, most open roles first, not followed yet, each to follow.
   */
  async hiring(
    userId: string,
    title: string,
    locations: string[] = [],
    skip = 0,
    take = 6,
  ): Promise<PickPage> {
    const t = title.trim().slice(0, 120);
    if (t.length < 2 || !this.occupations) return { items: [], hasMore: false };
    const work = workOf(await this.occupations.of([t]));
    if (!work.codes.length) return { items: [], hasMore: false };
    const followed = await this.followedKeys(await this.seekerId(userId));
    const places = locations
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 6);
    const end = skip + take + 1;
    const match = {
      $and: [
        INDEX_OPEN,
        occupationMatch(work),
        ...(places.length
          ? [
              indexFilter(
                {
                  titles: [],
                  occupations: [],
                  locations: places,
                  remoteTypes: [],
                  willingToRelocate: false,
                  seniorityLevels: [],
                  homeCountry: null,
                },
                'none',
              ),
            ]
          : []),
      ],
    };
    return pageOf(
      (await this.companyCounts(match, followed, end))
        .slice(skip, end)
        .map((c) => ({ ...c, basis: 'hiring' as const })),
      take,
    );
  }

  /** The link in every email. No login: the token is the proof. */
  async unsubscribe(token: string) {
    if (!token) return { ok: false };
    const r = await this.prisma.alertSettings.updateMany({
      where: { unsubscribe_token: token },
      data: { email: false },
    });
    if (!r.count) return { ok: false };
    // The page then says "they keep showing in Plato" only when they do.
    const s = await this.prisma.alertSettings.findUnique({
      where: { unsubscribe_token: token },
      select: { in_app: true },
    });
    return { ok: true, in_app: s?.in_app ?? true };
  }

  private async owned(userId: string, alertId: string) {
    if (!/^[a-f0-9]{24}$/i.test(alertId))
      throw new NotFoundException('Alert not found');
    const id = await this.seekerId(userId);
    const alert = await this.prisma.jobAlert.findFirst({
      where: { id: alertId, job_seeker_id: id },
    });
    if (!alert) throw new NotFoundException('Alert not found');
    return alert;
  }
}
