import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { ApifyClient } from 'apify-client';
import { IEnvParams } from '../../types/config/env.types';
import { apifyPrice } from '../credits/credit-prices';
import { PrismaService } from '../prisma/prisma.service';
import { ADMIN_TZ, tzDay } from './tz';
import { ejDate, type Range } from './usage-stats';
import { UsageRollupService } from './usage-rollup.service';

// Until 1 Dec 2026 each Apify run's cost was saved the moment the run ended, before Apify added
// its pay-per-event charges, so it was too low. This finds every Apify row not checked yet, reads
// what Apify actually billed for that run, and writes it in. Only our cost record changes: seekers
// were charged when the run ended and are never charged again. Plan: docs/pricing/01-fix-recorded-apify-costs.md
const EVERY_MS = 6 * 60 * 60_000;
// A row is saved after its run ended (results read, then from 1 Dec a 1-minute settle).
const MATCH_WINDOW_MS = 3 * 60_000;
// A row Apify should still have but that matched no run is given up on after a day.
const GIVE_UP_MS = 24 * 60 * 60_000;

export type CostSource = 'apify' | 'price-table' | 'recorded';

type Row = {
  id: string;
  model: string | null;
  apify_usd: number;
  cost_usd: number | null;
  meta: Prisma.JsonValue;
  created_at: Date;
};
type Run = {
  id: string;
  actor: string;
  finishedAt: number;
  usd: number;
  datasetId: string;
  items?: number;
};

const metaOf = (m: Prisma.JsonValue) =>
  (m && typeof m === 'object' && !Array.isArray(m) ? m : {}) as Record<
    string,
    unknown
  >;

/** How the range's Apify costs were settled, for the admin Usage page's note. */
export async function apifyCheckCounts(prisma: PrismaService, range: Range) {
  const rows = (await prisma.usageEvent.aggregateRaw({
    pipeline: [
      {
        $match: {
          feature: 'discovery.apify',
          created_at: { $gte: ejDate(range.from), $lt: ejDate(range.to) },
        },
      },
      { $group: { _id: '$meta.cost_source', n: { $sum: 1 } } },
    ],
  })) as unknown as { _id: string | null; n: number }[];
  const n = (k: string | null) =>
    rows.find((r) => (r._id ?? null) === k)?.n ?? 0;
  return {
    fromBill: n('apify'),
    fromTable: n('price-table'),
    recorded: n('recorded'),
    unchecked: n(null),
  };
}

/** What the price table says a run cost, or null for an actor it does not list. */
export function tableCost(actor: string | null, results: number) {
  const p = actor ? apifyPrice(actor) : undefined;
  return p ? p.perRun + p.perResult * results : null;
}

/**
 * The Apify run behind a row: one this row named, else the same actor that ended shortly before
 * the row was saved with the same number of jobs, the closest first. Each run is used once.
 */
export function pickRun(
  row: {
    model: string | null;
    created_at: Date;
    meta: Record<string, unknown>;
  },
  runs: Run[],
  used: Set<string>,
): Run | undefined {
  const named = row.meta.apify_run;
  if (typeof named === 'string') return runs.find((r) => r.id === named);
  const at = row.created_at.getTime();
  const results =
    typeof row.meta.results === 'number' ? row.meta.results : undefined;
  return runs
    .filter(
      (r) =>
        !used.has(r.id) &&
        r.actor === row.model &&
        r.finishedAt <= at + 5_000 &&
        at - r.finishedAt <= MATCH_WINDOW_MS &&
        (results === undefined || r.items === undefined || r.items === results),
    )
    .sort((a, b) => at - a.finishedAt - (at - b.finishedAt))[0];
}

@Injectable()
export class ApifyCostCheckService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('ApifyCostCheck');
  private readonly client: ApifyClient | null;
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rollup: UsageRollupService,
    config: ConfigService,
  ) {
    const token = config.get<IEnvParams>('env')?.apifyToken;
    this.client = token ? new ApifyClient({ token }) : null;
  }

  onModuleInit() {
    if (!this.client || process.env.APIFY_COST_CHECK === 'off') return;
    const first = setTimeout(() => void this.run(), 30_000);
    const loop = setInterval(() => void this.run(), EVERY_MS);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }

  /** One pass. Never throws: Apify down = nothing changes, the next pass tries again. */
  async run(now = new Date()) {
    if (this.running || !this.client) return null;
    this.running = true;
    try {
      // ponytail: reads every Apify row's meta to find unchecked ones; a cost_source index if this grows past ~100k rows
      const rows = (
        (await this.prisma.usageEvent.findMany({
          where: { feature: 'discovery.apify' },
          select: {
            id: true,
            model: true,
            apify_usd: true,
            cost_usd: true,
            meta: true,
            created_at: true,
          },
          orderBy: { created_at: 'asc' },
        })) as Row[]
      ).filter((r) => !metaOf(r.meta).cost_source);
      if (!rows.length) {
        await this.rollup.redo(await this.staleDays());
        return { apify: 0, table: 0, waiting: 0 };
      }

      const { runs, oldest } = await this.runsSince(rows[0].created_at);
      const used = new Set<string>();
      const days = new Set<string>();
      const count = { apify: 0, table: 0, waiting: 0 };
      for (const row of rows) {
        const meta = metaOf(row.meta);
        const candidates = runs.filter(
          (r) =>
            r.actor === row.model &&
            Math.abs(row.created_at.getTime() - r.finishedAt) <=
              MATCH_WINDOW_MS,
        );
        // job counts are read only for runs that could be this row's
        if (candidates.length > 1)
          for (const r of candidates) r.items ??= await this.items(r.datasetId);
        const run = pickRun({ ...row, meta }, runs, used);
        let usd: number | null;
        let source: CostSource;
        if (run) {
          used.add(run.id);
          usd = run.usd;
          source = 'apify';
        } else if (
          (oldest === null || row.created_at.getTime() > oldest) &&
          now.getTime() - row.created_at.getTime() < GIVE_UP_MS
        ) {
          count.waiting++; // Apify should still have it: try again next pass
          continue;
        } else {
          const results = typeof meta.results === 'number' ? meta.results : 0;
          usd = tableCost(row.model, results);
          source = usd === null ? 'recorded' : 'price-table';
          usd ??= row.apify_usd;
        }
        await this.prisma.usageEvent.update({
          where: { id: row.id },
          data: {
            apify_usd: usd,
            cost_usd: usd,
            meta: {
              ...meta,
              cost_source: source,
              ...(run && { apify_run: run.id }),
              ...(usd !== row.apify_usd && { recorded_usd: row.apify_usd }),
            },
          },
        });
        if (usd !== row.apify_usd) days.add(tzDay(row.created_at));
        if (source === 'apify') count.apify++;
        else count.table++;
      }
      // plus any day a pass cut short (a restart) corrected without rebuilding
      for (const d of await this.staleDays()) days.add(d);
      const redone = await this.rollup.redo([...days]);
      this.logger.log(
        `Apify cost check: ${count.apify} row(s) read from Apify's bill, ${count.table} from the price table, ${count.waiting} waiting; ${redone} day(s) re-rolled`,
      );
      return count;
    } catch (e) {
      this.logger.warn(`Apify cost check skipped: ${(e as Error).message}`);
      return null;
    } finally {
      this.running = false;
    }
  }

  // Every run Apify still has from a day before `since`, newest first. `oldest` = where its
  // history starts (null when it goes back further than we need).
  private async runsSince(since: Date) {
    const stop = since.getTime() - 24 * 60 * 60_000;
    const names = new Map<string, string>();
    const runs: Run[] = [];
    let oldest: number | null = null;
    for (let offset = 0; ; offset += 1000) {
      const page = await this.client!.runs().list({
        desc: true,
        limit: 1000,
        offset,
      });
      for (const r of page.items) {
        const started = new Date(r.startedAt).getTime();
        oldest = started;
        if (started < stop) return { runs, oldest: null };
        if (!r.finishedAt) continue;
        if (!names.has(r.actId)) {
          const a = await this.client!.actor(r.actId).get();
          names.set(r.actId, a ? `${a.username}~${a.name}` : r.actId);
        }
        runs.push({
          id: r.id,
          actor: names.get(r.actId)!,
          finishedAt: new Date(r.finishedAt).getTime(),
          usd: r.usageTotalUsd ?? 0,
          datasetId: r.defaultDatasetId,
        });
      }
      if (page.items.length < 1000) return { runs, oldest };
    }
  }

  // Days whose rolled-up Apify cost no longer equals their rows: rebuilt by redo().
  private async staleDays() {
    const byDay = async (
      model: 'usageEvent' | 'usageDaily',
      pipeline: Prisma.InputJsonValue[],
    ) =>
      new Map(
        (
          (await (
            this.prisma[model] as unknown as {
              aggregateRaw(a: {
                pipeline: Prisma.InputJsonValue[];
              }): Promise<unknown>;
            }
          ).aggregateRaw({ pipeline })) as { _id: string; cost: number }[]
        ).map((r) => [r._id, r.cost]),
      );
    const [rows, rolled] = await Promise.all([
      byDay('usageEvent', [
        { $match: { feature: 'discovery.apify' } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$created_at',
                timezone: ADMIN_TZ,
              },
            },
            cost: { $sum: { $ifNull: ['$cost_usd', 0] } },
          },
        },
      ]),
      byDay('usageDaily', [
        { $match: { feature: 'discovery.apify' } },
        { $group: { _id: '$day', cost: { $sum: '$cost' } } },
      ]),
    ]);
    return [...rows]
      .filter(([day, cost]) => Math.abs((rolled.get(day) ?? 0) - cost) > 1e-6)
      .map(([day]) => day);
  }

  private async items(datasetId: string) {
    const d = await this.client!.dataset(datasetId).get();
    return d?.itemCount ?? 0;
  }
}
