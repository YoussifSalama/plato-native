import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PublicBoardsAdapter } from '../discovery/adapters/public-boards.adapter';
import { NormalizedJob } from '../discovery/adapters/types';
import { normalizeCompany } from '../discovery/company';
import { DiscoveryService } from '../discovery/discovery.service';
import { outsideSourcesOn } from '../discovery/platform-switches';
import { PrismaService } from '../prisma/prisma.service';
import { AlertMatcherService } from './alert-matcher.service';
import { job, jobFailed } from '../health/jobs';

const EVERY_MS = 6 * 3_600_000;
const MAX_COMPANY_BOARDS = 40;

// Keeps the index fresh for alerts between seekers' own searches, using only
// sources that cost nothing: the Greenhouse/Lever/Ashby boards of followed
// companies. No paid scraping.
// New jobs land in the shared index; the matcher picks them up like any other.
@Injectable()
export class InsightsBackfillService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InsightsBackfillService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly discovery: DiscoveryService,
    private readonly boards: PublicBoardsAdapter,
    private readonly matcher: AlertMatcherService,
  ) {}

  onModuleInit() {
    // Alerts now match jobs from our own index (the ingest engine); outside sites only on request.
    if (process.env.INSIGHTS_JOBS === 'off' || !outsideSourcesOn()) return;
    const run = job('board-backfill', EVERY_MS, () => this.run());
    const first = setTimeout(run, 20 * 60_000);
    const loop = setInterval(run, EVERY_MS);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  onModuleDestroy() {
    this.timers.forEach(clearTimeout);
  }

  async run() {
    if (this.running) return { stored: 0 };
    this.running = true;
    try {
      const alerts = await this.prisma.jobAlert.findMany({
        where: { paused: false, kind: 'COMPANY' },
        select: { kind: true, company_key: true },
      });
      if (!alerts.length) return { stored: 0 };
      // Followed companies only (owner, 22 Dec): followed job titles send nothing.
      const jobs = await this.byCompany(alerts);
      const stored = await this.discovery.indexJobs(jobs);
      this.logger.log(
        `Alert backfill: ${jobs.length} found, ${stored} indexed`,
      );
      // Match right away rather than at the next tick.
      await this.matcher.scan();
      return { stored };
    } catch (err) {
      jobFailed(err);
      this.logger.warn(`Alert backfill failed: ${String(err)}`);
      return { stored: 0 };
    } finally {
      this.running = false;
    }
  }

  // Followed companies whose ATS board we already know from earlier searches.
  // ponytail: a company never seen on Greenhouse/Lever/Ashby only gets jobs from searches and feeds.
  private async byCompany(
    alerts: { kind: string; company_key: string | null }[],
  ): Promise<NormalizedJob[]> {
    const keys = new Set(
      alerts
        .filter((a) => a.kind === 'COMPANY' && a.company_key)
        .map((a) => a.company_key!),
    );
    if (!keys.size) return [];
    const boards = (await this.boards.knownBoards(2000))
      .filter((b) => keys.has(normalizeCompany(b.company).key))
      .slice(0, MAX_COMPANY_BOARDS);
    const found: NormalizedJob[] = [];
    for (const b of boards) {
      try {
        found.push(...(await this.boards.fetchBoard(b)));
      } catch (err) {
        this.logger.warn(`Board ${b.source}/${b.slug}: ${String(err)}`);
      }
    }
    return found;
  }
}
