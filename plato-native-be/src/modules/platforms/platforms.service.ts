import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma, SearchPlatform } from '@prisma/client';
import { z } from 'zod';
import {
  outsideSourcesOn,
  setPlatformsOff,
} from '../discovery/platform-switches';
import { PrismaService } from '../prisma/prisma.service';
import { PLATFORMS, platformByKey } from './catalog';
import { job } from '../health/jobs';

// The admin Platforms page: which platforms a search calls. The search reads an in-memory copy
// (platform-switches.ts), loaded at boot and every minute, so a switch applies to the next search
// without a restart.
const DAY_MS = 24 * 60 * 60_000;
const COUNTRY = /^[A-Z]{2}$/;

export const switchSchema = z.object({
  enabled: z.boolean(),
  offCountries: z
    .array(z.string().trim().toUpperCase().regex(COUNTRY))
    .max(60)
    .default([]),
  reason: z.string().trim().min(3).max(200),
});

type Row = SearchPlatform;

@Injectable()
export class PlatformsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Platforms');
  private timers: NodeJS.Timeout[] = [];

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.load().catch((e: Error) =>
      this.logger.warn(
        `platforms not loaded, using DISABLED_BOARDS: ${e.message}`,
      ),
    );
    const loop = setInterval(
      job('platforms', 60_000, () => this.load()),
      60_000,
    );
    loop.unref();
    this.timers.push(loop);
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }

  /** Rows for every platform, creating the missing ones from today's env. */
  private async rows(): Promise<Row[]> {
    const rows = await this.prisma.searchPlatform.findMany();
    const have = new Set(rows.map((r) => r.key));
    const missing = PLATFORMS.filter((p) => !have.has(p.key));
    if (!missing.length) return rows;
    const envOff = new Set(
      (process.env.DISABLED_BOARDS ?? '')
        .split(',')
        .map((s) => s.replace(/\s+/g, '').toUpperCase())
        .filter(Boolean),
    );
    for (const p of missing) {
      await this.prisma.searchPlatform
        .create({
          data: {
            key: p.key,
            enabled: !envOff.has(p.key),
            off_countries: [...envOff]
              .filter((e) => e.startsWith(`${p.key}:`))
              .map((e) => e.slice(p.key.length + 1)),
            reason: 'First fill from DISABLED_BOARDS',
          },
        })
        .catch(() => undefined); // another instance filled it first
    }
    this.logger.log(`platforms: ${missing.length} added from DISABLED_BOARDS`);
    return this.prisma.searchPlatform.findMany();
  }

  /** Pushes the table into the search's in-memory switches. */
  async load() {
    const rows = await this.rows();
    const off: string[] = [];
    for (const r of rows) {
      if (!r.enabled) off.push(r.key);
      for (const c of r.off_countries) off.push(`${r.key}:${c}`);
    }
    setPlatformsOff(off);
    return rows;
  }

  /** The page: every platform with its switch, and what it found in 30 days. */
  async list(now = new Date()) {
    const rows = await this.load();
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const [found, fit] = await Promise.all([
      this.found(since),
      this.fit(since),
    ]);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return {
      // Off by default: a search then reads only the job index and none of the platforms below runs.
      outsideSourcesOn: outsideSourcesOn(),
      // The job index every search reads: open jobs per feed (ATS = company career sites, JB = LinkedIn),
      // and what it gave searches in 30 days.
      index: {
        open: await this.indexOpen(),
        found30d: found.get('index') ?? null,
      },
      items: PLATFORMS.map((p) => {
        const r = byKey.get(p.key);
        const f = found.get(p.key.toLowerCase());
        const m = fit.get(p.key);
        return {
          key: p.key,
          label: p.label,
          enabled: r?.enabled ?? true,
          offCountries: r?.off_countries ?? [],
          found30d: f ?? null,
          fit30d: m ?? null,
          reason: r?.reason ?? null,
          updatedBy: r?.updated_by ?? null,
          updatedAt: r?.updated_at ?? null,
          history: (r?.history ?? []) as unknown[],
        };
      }),
    };
  }

  async setSwitch(key: string, body: unknown, admin: string) {
    const d = switchSchema.safeParse(body);
    if (!d.success) throw new BadRequestException(d.error.issues);
    const before = await this.one(key);
    return this.write(before, admin, d.data.reason, {
      enabled: d.data.enabled,
      off_countries: [...new Set(d.data.offCountries)],
    });
  }

  private async one(key: string) {
    if (!platformByKey.has(key))
      throw new NotFoundException('No such platform');
    const row = (await this.rows()).find((r) => r.key === key);
    if (!row) throw new NotFoundException('No such platform');
    return row;
  }

  private async write(
    before: Row,
    admin: string,
    reason: string,
    data: Prisma.SearchPlatformUpdateInput,
  ) {
    const pick = (r: Row) => ({
      enabled: r.enabled,
      offCountries: r.off_countries,
    });
    const after = await this.prisma.searchPlatform.update({
      where: { key: before.key },
      data: { ...data, reason, updated_by: admin },
    });
    const entry = {
      at: new Date().toISOString(),
      by: admin,
      reason,
      before: pick(before),
      after: pick(after),
    };
    const history = [entry, ...((before.history ?? []) as unknown[])].slice(
      0,
      20,
    );
    await this.prisma.searchPlatform.update({
      where: { key: before.key },
      data: { history: history as Prisma.InputJsonValue },
    });
    await this.load();
    return { key: before.key, ...pick(after) };
  }

  private async indexOpen(): Promise<{ ATS: number; JB: number }> {
    const open = async (feed: string) => {
      try {
        return await this.prisma.job.count({
          where: {
            feed,
            OR: [{ expired_at: null }, { expired_at: { isSet: false } }],
          },
        });
      } catch {
        return 0; // a count is informative only: never fail the page for it
      }
    };
    const [ATS, JB] = await Promise.all([open('ATS'), open('JB')]);
    return { ATS, JB };
  }

  // Jobs each platform returned to searches (the per-source rows every search writes).
  private async found(since: Date) {
    const rows = await this.prisma.usageEvent.findMany({
      where: { feature: 'discovery.source', created_at: { gte: since } },
      select: { model: true, meta: true },
    });
    const out = new Map<string, { searches: number; jobs: number }>();
    for (const r of rows) {
      const meta = r.meta as { fetched?: unknown; status?: unknown } | null;
      if (!r.model || meta?.status !== 'DONE') continue;
      const m = out.get(r.model) ?? { searches: 0, jobs: 0 };
      m.searches++;
      m.jobs += typeof meta.fetched === 'number' ? meta.fetched : 0;
      out.set(r.model, m);
    }
    return out;
  }

  // Of the jobs searches kept for seekers, how many each platform brought and how many were shortlisted.
  private async fit(since: Date) {
    const rows = (await this.prisma.jobSeekerJobMatch.aggregateRaw({
      pipeline: [
        { $match: { discovered_at: { $gte: { $date: since.toISOString() } } } },
        {
          $lookup: {
            from: 'jobs',
            localField: 'job_id',
            foreignField: '_id',
            as: 'job',
          },
        },
        { $unwind: '$job' },
        {
          $group: {
            _id: '$job.source',
            matched: { $sum: 1 },
            shortlisted: { $sum: { $cond: ['$shortlisted', 1, 0] } },
          },
        },
      ],
    })) as unknown as { _id: string; matched: number; shortlisted: number }[];
    return new Map(
      rows.map((r) => [
        r._id,
        { matched: r.matched, shortlisted: r.shortlisted },
      ]),
    );
  }
}
