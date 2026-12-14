import { seekerReferenceScore } from '../discovery/match-reasons';
import { toMatchPercent } from '../discovery/discovery-run.helpers';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AlertCadence, JobRemoteType } from '@prisma/client';
import { randomBytes } from 'crypto';
import {
  companyMark,
  isPlaceholderCompany,
  jobCompany,
  normalizeCompany,
} from '../discovery/company';
import { companySpellings } from '../discovery/company-spellings';
import {
  indexFilter,
  INDEX_FEEDS,
  shownJobsWhere,
} from '../discovery/adapters/local-index.adapter';
import { resolveCountry } from '../discovery/countries';
import { titleWhere } from '../discovery/match-text';
import { CompanyCatalogService } from './company-catalog.service';
import { ModuleRef } from '@nestjs/core';
import { CreditsService } from '../credits/credits.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { JobSeekerService } from '../user/job-seeker.service';
import { AlertMatcherService } from './alert-matcher.service';
import { CADENCE_DAYS, JobLike, limitsFor, matchesAlert } from './alert-rules';
import { Prisma } from '@prisma/client';

export type NewAlert =
  | {
      kind: 'FIELD';
      title: string;
      location?: string | null;
      remote_only?: boolean;
    }
  | { kind: 'COMPANY'; company: string };

export interface AlertPatch {
  paused?: boolean;
  title?: string;
  location?: string | null;
  remote_only?: boolean;
}

export interface SettingsPatch {
  cadence?: AlertCadence;
  email?: boolean;
  in_app?: boolean;
}

const DAY = 86_400_000;
// Open job-index rows: the only jobs the Following page counts, suggests and searches (board 4b).
const INDEX_OPEN = { feed: { $in: INDEX_FEEDS }, expired_at: null };
const OPEN: Prisma.JobWhereInput = {
  OR: [{ expired_at: null }, { expired_at: { isSet: false } }],
};
// Index rows whose employer is unnamed carry the word "Company": never a company to show or follow.
const isPlaceholder = (key: string) => !key || key === 'company';
const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Fields a followed title's rules read (matchesAlert), so its counts are the jobs its alert sends.
const TITLE_JOB_FIELDS = {
  id: true,
  source: true,
  title: true,
  company: true,
  location: true,
  remote_type: true,
  posted_at: true,
  created_at: true,
  expired_at: true,
  checked_at: true,
  feed: true,
  country_codes: true,
  cities: true,
  remote_locations: true,
  location_requirements: true,
} as const;
// How many title hits one count reads. ponytail: a count past this shows as this; Atlas Search if titles get that big.
const TITLE_SCAN = 10_000;

/**
 * Open index jobs a followed title (with its place, or remote only) sends: narrowed by its title words in the
 * database, then the alert's own rule (matchesAlert), so the counts are what its digest would hold. Shared with the
 * Jobs page's Following tab (job-list), so a title card's count is what that tab lists for it.
 */
export async function titleAlertJobs(
  prisma: PrismaService,
  a: {
    title: string | null;
    location?: string | null;
    remote_only?: boolean | null;
  },
): Promise<JobLike[]> {
  if (!a.title?.trim()) return [];
  const jobs = await prisma.job.findMany({
    where: {
      AND: [...titleWhere(a.title), { feed: { in: INDEX_FEEDS } }, OPEN],
    },
    orderBy: { created_at: 'desc' },
    take: TITLE_SCAN,
    select: TITLE_JOB_FIELDS,
  });
  const alert = {
    id: '',
    kind: 'FIELD' as const,
    title: a.title,
    location: a.location ?? null,
    remote_only: !!a.remote_only,
    company_key: null,
    paused: false,
  };
  return jobs.filter((j) => matchesAlert(alert, j));
}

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
export type TitlePick = {
  title: string;
  location: string | null;
  remote_only: boolean;
  open: number;
};

/** "Product Designer in Cairo", "Product Designer · Cairo", "Product Designer, Remote" → the title and its place. */
export function parseTitlePlace(text: string): {
  title: string;
  location: string | null;
  remote_only: boolean;
} {
  const t = text.trim().replace(/\s+/g, ' ');
  const m = /^(.+?)\s*(?:·|,|\s+in\s+|\s+-\s+)\s*(.+)$/i.exec(t);
  const title = (m ? m[1] : t).trim();
  const place = m ? m[2].trim() : '';
  if (/^remote$/i.test(place))
    return { title, location: null, remote_only: true };
  return { title, location: place || null, remote_only: false };
}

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
  ) {}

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

  /** Everything the alerts page shows. */
  async overview(userId: string) {
    const id = await this.seekerId(userId);
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [alerts, settings, account, counts, pending, weekly] =
      await Promise.all([
        this.prisma.jobAlert.findMany({
          where: { job_seeker_id: id },
          orderBy: { created_at: 'asc' },
        }),
        this.settingsFor(id),
        this.credits.account(userId),
        this.prisma.alertMatch.groupBy({
          by: ['alert_id'],
          where: { job_seeker_id: id, sent_at: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.alertMatch.count({
          where: { job_seeker_id: id, sent_at: null, dropped: null },
        }),
        // "6 new this week" on each alert: new jobs it picked up in the last 7 days.
        this.prisma.alertMatch.groupBy({
          by: ['alert_id'],
          where: { job_seeker_id: id, created_at: { gte: weekAgo } },
          _count: { _all: true },
        }),
      ]);
    const sent = new Map(counts.map((c) => [c.alert_id, c._count._all]));
    const week = new Map(weekly.map((c) => [c.alert_id, c._count._all]));
    // "N new jobs" on a followed company: index jobs Plato first saw since the last alert went out (none yet: the
    // last cadence's days). A followed title: new this week (board 4b).
    const now = Date.now();
    const since = new Date(
      settings.last_digest_at?.getTime() ??
        now - CADENCE_DAYS[settings.cadence] * DAY,
    );
    const [reach, titleReach] = await Promise.all([
      this.companyReach(
        id,
        alerts.flatMap((a) =>
          a.kind === 'COMPANY' && a.company ? [a.company] : [],
        ),
        since,
      ),
      Promise.all(
        alerts
          .filter((a) => a.kind === 'FIELD' && a.title)
          .map(async (a) => {
            const jobs = await this.titleJobs(a).catch(() => [] as JobLike[]);
            const weekAgo = now - 7 * DAY;
            return [
              a.id,
              {
                new_since: new Date(weekAgo),
                open: jobs.length,
                new_count: jobs.filter((j) => j.created_at.getTime() >= weekAgo)
                  .length,
              },
            ] as const;
          }),
      ).then((xs) => new Map(xs)),
    ]);
    const limits = limitsFor(account.plan);
    const next = settings.last_digest_at
      ? new Date(
          settings.last_digest_at.getTime() +
            CADENCE_DAYS[settings.cadence] * 86_400_000,
        )
      : null;
    return {
      plan: account.plan,
      limits,
      used: {
        field: alerts.filter((a) => a.kind === 'FIELD').length,
        company: alerts.filter((a) => a.kind === 'COMPANY').length,
      },
      alerts: alerts.map((a) => ({
        id: a.id,
        kind: a.kind,
        title: a.title,
        location: a.location,
        remote_only: !!a.remote_only,
        company: a.company,
        paused: a.paused,
        sent: sent.get(a.id) ?? 0,
        new_week: week.get(a.id) ?? 0,
        // Where "N new" starts: the Jobs page's Following tab lists exactly these for this follow.
        ...(a.kind === 'COMPANY' && { new_since: since }),
        ...(a.kind === 'COMPANY' && a.company && reach.get(a.company)),
        ...(a.kind === 'FIELD' && titleReach.get(a.id)),
        created_at: a.created_at,
      })),
      newSince: since,
      settings: {
        cadence: settings.cadence,
        email: settings.email,
        in_app: settings.in_app,
        emailAvailable: this.mail.enabled,
      },
      pending,
      lastDigestAt: settings.last_digest_at,
      nextDigestAt: next,
    };
  }

  async create(userId: string, input: NewAlert) {
    const id = await this.seekerId(userId);
    const { plan } = await this.credits.account(userId);
    const limit = limitsFor(plan)[input.kind === 'FIELD' ? 'field' : 'company'];
    const used = await this.prisma.jobAlert.count({
      where: { job_seeker_id: id, kind: input.kind },
    });
    if (used >= limit)
      throw new ForbiddenException({
        code: 'alert_limit',
        message:
          input.kind === 'FIELD'
            ? `Your plan includes ${limit} job alerts. Remove one or upgrade for more.`
            : `Your plan lets you follow ${limit} companies. Unfollow one or upgrade for more.`,
        limit,
        plan,
      });

    const data =
      input.kind === 'FIELD'
        ? {
            title: input.title.trim().replace(/\s+/g, ' '),
            location: input.location?.trim() || null,
            remote_only: !!input.remote_only,
            company: null,
            company_key: null,
          }
        : (() => {
            const c = normalizeCompany(input.company);
            return {
              title: null,
              location: null,
              remote_only: null,
              company: c.name,
              company_key: c.key,
            };
          })();
    // The same alert twice is just the one alert.
    const twin = await this.prisma.jobAlert.findFirst({
      where:
        input.kind === 'FIELD'
          ? {
              job_seeker_id: id,
              kind: 'FIELD',
              title: { equals: data.title!, mode: 'insensitive' },
              location: data.location,
              remote_only: data.remote_only,
            }
          : {
              job_seeker_id: id,
              kind: 'COMPANY',
              company_key: data.company_key,
            },
    });
    if (twin) return twin;

    await this.settingsFor(id);
    const alert = await this.prisma.jobAlert.create({
      data: { job_seeker_id: id, kind: input.kind, paused: false, ...data },
    });
    await this.matcher.seed(alert);
    // A new company follow: into the catalogue and visited now, not on the next crawl round (docs/rag/05-company-jobs.md).
    if (alert.kind === 'COMPANY' && alert.company_key) {
      const key = alert.company_key;
      void this.catalog
        ?.syncFollowers()
        .then(() => this.crawler())
        .then((crawler) => crawler?.visitNow(key))
        .then(() => this.matcher.seed(alert))
        .catch(() => undefined);
    }
    return alert;
  }

  async update(userId: string, alertId: string, patch: AlertPatch) {
    const alert = await this.owned(userId, alertId);
    return this.prisma.jobAlert.update({
      where: { id: alert.id },
      data: {
        ...(patch.paused !== undefined && { paused: patch.paused }),
        ...(alert.kind === 'FIELD' && {
          ...(patch.title?.trim() && {
            title: patch.title.trim().replace(/\s+/g, ' '),
          }),
          ...(patch.location !== undefined && {
            location: patch.location?.trim() || null,
          }),
          ...(patch.remote_only !== undefined && {
            remote_only: patch.remote_only,
          }),
        }),
      },
    });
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

  /** Recent digests and their jobs. A job that has closed since is marked, not hidden. */
  async digests(userId: string, limit = 10) {
    const id = await this.seekerId(userId);
    const digests = await this.prisma.alertDigest.findMany({
      where: { job_seeker_id: id },
      orderBy: { created_at: 'desc' },
      take: Math.min(Math.max(limit, 1), 30),
    });
    const ids = digests.flatMap((d) => d.job_ids);
    const [jobs, matches, reference] = await Promise.all([
      this.prisma.job.findMany({ where: { id: { in: ids } } }),
      // The seeker's own match for a digest job, when Plato ranked it for them.
      this.prisma.jobSeekerJobMatch.findMany({
        where: { job_seeker_id: id, job_id: { in: ids } },
        select: { job_id: true, match_score: true },
      }),
      seekerReferenceScore(this.prisma, id),
    ]);
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const marks = await this.marks(jobs.map((j) => jobCompany(j)));
    const scoreOf = new Map(matches.map((m) => [m.job_id, m.match_score]));
    return digests.map((d) => ({
      id: d.id,
      headline: d.headline,
      at: d.created_at,
      emailed: d.emailed,
      jobs: d.job_ids
        .map((jid) => byId.get(jid))
        .filter((j) => !!j)
        .map((j) => ({
          id: j.id,
          title: j.title,
          company: jobCompany(j),
          company_logo: this.markOf(marks, jobCompany(j)).logo,
          company_domain: this.markOf(marks, jobCompany(j)).domain,
          location: j.location,
          remote: j.remote_type === JobRemoteType.REMOTE,
          posted_at: j.posted_at,
          url: j.apply_url || j.url,
          closed: !!j.expired_at,
          match_percent: scoreOf.has(j.id)
            ? toMatchPercent(scoreOf.get(j.id), reference)
            : null,
        })),
    }));
  }

  /**
   * For each followed company: open roles Plato knows of, and how many of them are in
   * this seeker's matches ("14 for you · 212 open").
   */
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

  private async companyReach(
    seekerId: string,
    companies: string[],
    since?: Date,
  ) {
    const out = new Map<
      string,
      {
        open: number;
        for_you: number;
        new_count: number;
        where: string | null;
        logo: string | null;
        domain: string | null;
      }
    >();
    const marks = await this.marks(companies);
    await Promise.all(
      [...new Set(companies)].map(async (name) => {
        // Every spelling the index holds for this employer ("Blackstone", "BlackStone Inc."), by the
        // same key alerts match on. An exact-name count showed "0 open" (owner, 30 Nov).
        const company = { in: await companySpellings(this.prisma, [name]) };
        const live = {
          OR: [{ expired_at: null }, { expired_at: { isSet: false } }],
        };
        const [open, forYou, latest, fresh] = await Promise.all([
          // Open roles a search can show (the job index; outside sites only when they are on).
          this.prisma.job.count({
            where: { company, ...shownJobsWhere(), ...live },
          }),
          this.prisma.jobSeekerJobMatch.count({
            where: {
              job_seeker_id: seekerId,
              hidden: false,
              job: { is: { company, ...live } },
            },
          }),
          // Where it hires: the place on its newest open role, for the card's sub-line.
          this.prisma.job.findFirst({
            where: { company, ...shownJobsWhere(), ...live },
            orderBy: { created_at: 'desc' },
            select: { location: true },
          }),
          // New since the last alert: open index rows Plato first saw after `since`.
          since
            ? this.prisma.job.count({
                where: {
                  company,
                  feed: { in: INDEX_FEEDS },
                  ...live,
                  created_at: { gte: since },
                },
              })
            : 0,
        ]);
        out.set(name, {
          open,
          for_you: forYou,
          new_count: fresh,
          where: latest?.location ?? null,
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
  async suggested(userId: string, skip = 0, take = 12): Promise<CompanyPick[]> {
    const id = await this.seekerId(userId);
    const followed = await this.followedKeys(id);
    const end = skip + take;
    const wish = await this.wishes(id);
    if (wish) {
      const fit = await this.companyCounts(indexFilter(wish), followed, end);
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
  async companies(q: string, skip = 0, take = 12): Promise<CompanyPick[]> {
    const term = q.trim().slice(0, 80);
    const match = term
      ? { ...INDEX_OPEN, company: { $regex: escapeRx(term), $options: 'i' } }
      : INDEX_OPEN;
    const end = skip + take;
    return (await this.companyCounts(match, new Set(), end))
      .slice(skip, end)
      .map((c) => ({ ...c, basis: 'hiring' as const }));
  }

  private titleJobs(a: {
    title: string | null;
    location?: string | null;
    remote_only?: boolean | null;
  }): Promise<JobLike[]> {
    return titleAlertJobs(this.prisma, a);
  }

  /**
   * Job titles to follow (board 4b, second section). Typed ("Product Designer in Cairo"): that title and place,
   * then the most common open titles holding those words there. Nothing typed: the seeker's own titles at their
   * places (onboarding, else their searches), not followed yet. Each with its open jobs.
   */
  async titles(
    userId: string,
    q: string,
  ): Promise<{ typed: TitlePick | null; items: TitlePick[] }> {
    const id = await this.seekerId(userId);
    const follows = await this.prisma.jobAlert.findMany({
      where: { job_seeker_id: id, kind: 'FIELD' },
      select: { title: true, location: true, remote_only: true },
    });
    const keyOf = (t: {
      title: string | null;
      location: string | null;
      remote_only?: boolean | null;
    }) =>
      `${(t.title ?? '').trim().toLowerCase()}|${t.remote_only ? 'remote' : (t.location ?? '').trim().toLowerCase()}`;
    const followed = new Set(follows.map(keyOf));
    const term = q.trim().slice(0, 120);
    if (term) {
      const want = parseTitlePlace(term);
      if (want.title.length < 2) return { typed: null, items: [] };
      const jobs = await this.titleJobs(want);
      const groups = new Map<string, { title: string; n: number }>();
      for (const j of jobs) {
        const t = j.title.replace(/\s+/g, ' ').trim();
        const k = t.toLowerCase();
        const g = groups.get(k) ?? { title: t, n: 0 };
        g.n++;
        groups.set(k, g);
      }
      const typed = { ...want, open: jobs.length };
      const items = [...groups.values()]
        .sort((a, b) => b.n - a.n || a.title.localeCompare(b.title))
        .map((g) => ({
          title: g.title,
          location: want.location,
          remote_only: want.remote_only,
          open: g.n,
        }))
        .filter(
          (t) =>
            t.title.toLowerCase() !== want.title.toLowerCase() &&
            !followed.has(keyOf(t)),
        )
        .slice(0, 11);
      return { typed: followed.has(keyOf(want)) ? null : typed, items };
    }
    const wish = await this.wishes(id);
    if (!wish) return { typed: null, items: [] };
    const remoteOnly =
      wish.remoteTypes.length > 0 &&
      wish.remoteTypes.every((r) => r === 'remote');
    const places: { location: string | null; remote_only: boolean }[] =
      remoteOnly
        ? [{ location: null, remote_only: true }]
        : wish.locations.length
          ? wish.locations
              .slice(0, 2)
              .map((l) => ({ location: l, remote_only: false }))
          : [{ location: null, remote_only: false }];
    const combos = wish.titles
      .flatMap((title) => places.map((p) => ({ title, ...p })))
      .filter((c) => !followed.has(keyOf(c)))
      .slice(0, 12);
    const items = await Promise.all(
      combos.map(async (c) => ({
        ...c,
        open: (await this.titleJobs(c).catch(() => [])).length,
      })),
    );
    return { typed: null, items };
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
