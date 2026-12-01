import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { DiscoveryService } from '../discovery/discovery.service';
import { LinkedInAdapter } from '../discovery/adapters/linkedin.adapter';
import { countryName, resolveCountry } from '../discovery/countries';
import { PrismaService } from '../prisma/prisma.service';
import type { CatalogSource } from './company-catalog';
import {
  afterVisit,
  CRAWLABLE,
  fetchSource,
  TIER_EVERY_MS,
} from './company-crawler';

const EVERY_MS = 15 * 60_000;
const PER_RUN = 25; // companies per pass; the next pass picks up the rest
// LinkedIn by company name (docs/rag/05-company-jobs.md): ≈ $0.025 a call (25 jobs). A daily cap bounds the bill.
const LINKEDIN_DAILY_CAP = () =>
  Number(process.env.COMPANY_LINKEDIN_DAILY_CAP ?? 200);
const LINKEDIN_PLACES = 2; // the followers' two most common countries per visit

// The company crawler (FOLLOWING.md 2.2): walks the catalogue, not the users. Each due company's free public jobs
// feeds are read once and stored in the shared index; the alert matcher then sends new jobs to everyone following
// that company (and to roles they fit). Followers only change how often a company is visited (its tier).
// ponytail: an in-process loop with a "running" flag, fine for one API instance; Mongo leases come with the worker
// process (FOLLOWING.md 2.4).
@Injectable()
export class CompanyCrawlerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CompanyCrawlerService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly discovery: DiscoveryService,
    private readonly linkedin: LinkedInAdapter,
  ) {}

  // LinkedIn calls made today (resets at midnight UTC): the cap above.
  private linkedinDay = { day: '', calls: 0 };

  private linkedinAllowed() {
    if (process.env.COMPANY_LINKEDIN === 'off') return false;
    const day = new Date().toISOString().slice(0, 10);
    if (this.linkedinDay.day !== day) this.linkedinDay = { day, calls: 0 };
    return this.linkedinDay.calls < LINKEDIN_DAILY_CAP();
  }

  // Where the company's followers want to work: their preferred places' countries, most common first.
  private async followerCountries(companyKey: string) {
    const alerts = await this.prisma.jobAlert.findMany({
      where: { kind: 'COMPANY', company_key: companyKey, paused: false },
      select: { job_seeker_id: true },
    });
    if (!alerts.length) return [];
    const prefs = await this.prisma.jobSeekerPreference.findMany({
      where: { job_seeker_id: { in: alerts.map((a) => a.job_seeker_id) } },
      select: { preferred_locations: true },
    });
    const count = new Map<string, number>();
    for (const p of prefs)
      for (const code of new Set(
        p.preferred_locations.map((l) => resolveCountry(l)).filter(Boolean),
      ))
        count.set(code!, (count.get(code!) ?? 0) + 1);
    return [...count]
      .sort((a, b) => b[1] - a[1])
      .slice(0, LINKEDIN_PLACES)
      .map(([code]) => countryName(code));
  }

  // A followed company the free boards gave nothing for: its own postings on LinkedIn, in its followers' countries.
  private async fromLinkedIn(c: { name: string; company_key: string }) {
    const places = await this.followerCountries(c.company_key);
    let indexed = 0;
    for (const place of places.length ? places : [null]) {
      if (!this.linkedinAllowed()) break;
      this.linkedinDay.calls++;
      const jobs = await this.linkedin
        .companyJobs(c.name, c.company_key, place)
        .catch((e: unknown) => {
          this.logger.warn(
            `LinkedIn for ${c.name}: ${e instanceof Error ? e.message : String(e)}`,
          );
          return [];
        });
      indexed += await this.discovery.indexJobs(jobs);
    }
    return indexed;
  }

  /** A company a seeker just followed: visited now, so its card fills within a minute. Never throws. */
  async visitNow(companyKey: string) {
    try {
      const c = await this.prisma.companySource.findUnique({
        where: { company_key: companyKey },
        select: {
          id: true,
          name: true,
          company_key: true,
          followers: true,
          sources: true,
        },
      });
      if (c) await this.visit({ ...c, followers: Math.max(1, c.followers) });
    } catch (e) {
      this.logger.warn(
        `visit on follow failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  onModuleInit() {
    if (
      process.env.INSIGHTS_JOBS === 'off' ||
      process.env.COMPANY_CRAWLER === 'off'
    )
      return;
    const first = setTimeout(() => void this.pass(), 2 * 60_000);
    const loop = setInterval(() => void this.pass(), EVERY_MS);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  onModuleDestroy() {
    this.timers.forEach(clearTimeout);
  }

  /** Companies whose tier says they are due, with at least one source we can read, oldest visit first. */
  async due(now = Date.now(), limit = PER_RUN) {
    const all = await this.prisma.companySource.findMany({
      select: {
        id: true,
        name: true,
        company_key: true,
        followers: true,
        tier: true,
        sources: true,
        last_crawled_at: true,
      },
      orderBy: { last_crawled_at: 'asc' }, // Mongo sorts never-visited (null) first,
      take: 2000,
    });
    return all
      .filter(
        (c) =>
          // followed companies are visited even with no free board: LinkedIn covers them
          c.followers > 0 ||
          ((c.sources as unknown as CatalogSource[]) ?? []).some(
            (s) => CRAWLABLE.includes(s.type) && s.status !== 'broken',
          ),
      )
      .filter(
        (c) =>
          !c.last_crawled_at ||
          now - c.last_crawled_at.getTime() >=
            (TIER_EVERY_MS[c.tier] ?? TIER_EVERY_MS.cold),
      )
      .slice(0, limit);
  }

  async pass() {
    if (this.running) return;
    this.running = true;
    try {
      const companies = await this.due();
      let jobs = 0;
      for (const c of companies) jobs += await this.visit(c);
      if (companies.length)
        this.logger.log(
          `crawled ${companies.length} companies, ${jobs} open jobs indexed`,
        );
    } catch (e) {
      this.logger.warn(
        `crawler pass failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      this.running = false;
    }
  }

  /** One company: every readable source, jobs into the shared index, each source's health recorded. */
  async visit(c: {
    id: string;
    name: string;
    company_key?: string;
    followers?: number;
    sources: unknown;
  }) {
    const started = new Date();
    const sources = (c.sources as CatalogSource[]) ?? [];
    const next: CatalogSource[] = [];
    let indexed = 0;
    for (const s of sources) {
      if (!CRAWLABLE.includes(s.type) || s.status === 'broken') {
        next.push(s);
        continue;
      }
      try {
        const jobs = await fetchSource(s, c.name);
        indexed += await this.discovery.indexJobs(jobs);
        next.push(afterVisit(s, { ok: true }, started));
      } catch (e) {
        next.push(
          afterVisit(
            s,
            { ok: false, error: e instanceof Error ? e.message : String(e) },
            started,
          ),
        );
      }
    }
    // Followed and nothing from the free boards (Orange, Vodafone, Microsoft…): LinkedIn.
    if (!indexed && (c.followers ?? 0) > 0 && c.company_key)
      indexed += await this.fromLinkedIn({
        name: c.name,
        company_key: c.company_key,
      });
    // New = rows this visit created (indexJobs also refreshes jobs it already had).
    const fresh = await this.prisma.job.count({
      where: { company: c.name, created_at: { gte: started } },
    });
    await this.prisma.companySource.update({
      where: { id: c.id },
      data: {
        sources: next as unknown as Prisma.InputJsonValue,
        last_crawled_at: started,
        ...(fresh > 0 && { last_new_job_at: started }),
      },
    });
    return indexed;
  }
}
