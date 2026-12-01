import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, SearchPlatform } from '@prisma/client';
import { ApifyClient } from 'apify-client';
import { z } from 'zod';
import { IEnvParams } from '../../types/config/env.types';
import { APIFY_PRICES, setLivePlatforms } from '../credits/credit-prices';
import { setPlatformsOff } from '../discovery/platform-switches';
import { PrismaService } from '../prisma/prisma.service';
import { PLATFORMS, platformByKey } from './catalog';

// The admin Platforms page: which platforms a search calls and what each one's run costs a
// seeker. The search reads an in-memory copy (platform-switches.ts, credit-prices.ts), loaded at
// boot and every minute, so a switch applies to the next search without a restart.
// Plan: docs/pricing/02-platforms-page.md
const DAY_MS = 24 * 60 * 60_000;
const COUNTRY = /^[A-Z]{2}$/;
// Saved as off when the table is first filled: the dearest boards (about $0.02 a job), whose jobs
// never fit in the measured search of 1 Dec 2026. A super admin can switch them on.
const OFF_AT_FIRST_FILL = ['ARC', 'NODESK'];

export const switchSchema = z.object({
  enabled: z.boolean(),
  offCountries: z
    .array(z.string().trim().toUpperCase().regex(COUNTRY))
    .max(60)
    .default([]),
  reason: z.string().trim().min(3).max(200),
});
export const priceSchema = z.union([
  z.object({
    perRun: z.number().finite().min(0).max(10),
    perResult: z.number().finite().min(0).max(10),
    reason: z.string().trim().min(3).max(200),
  }),
  // copy Apify's current list price into ours
  z.object({
    useApify: z.literal(true),
    reason: z.string().trim().min(3).max(200),
  }),
]);

type Row = SearchPlatform;
type ListPrice = {
  perRun: number;
  perResult: number;
  events: Record<string, number>;
};

// Start-of-run events vs per-job events in an actor's pay-per-event price list. Events that are
// neither (Google Jobs' "search-page", Handshake's "contact-email") are listed but not summed:
// the page shows them, and the "Billed" column says what a run really costs.
const START_EVENTS = new Set(['apify-actor-start', 'start']);
const OTHER_EVENTS = new Set(['search-page', 'contact-email']);

/** An actor's list price for one plan tier, from Apify's pricingInfos. */
export function listPrice(
  pricingInfos: unknown,
  tier: string,
): ListPrice | null {
  const infos = Array.isArray(pricingInfos) ? pricingInfos : [];
  const cur = infos[infos.length - 1] as
    | { pricingPerEvent?: { actorChargeEvents?: Record<string, unknown> } }
    | undefined;
  const raw = cur?.pricingPerEvent?.actorChargeEvents;
  if (!raw) return null;
  const events: Record<string, number> = {};
  for (const [name, v] of Object.entries(raw)) {
    const e = v as {
      eventPriceUsd?: number;
      eventTieredPricingUsd?: Record<string, { tieredEventPriceUsd?: number }>;
    };
    const price =
      e.eventPriceUsd ?? e.eventTieredPricingUsd?.[tier]?.tieredEventPriceUsd;
    if (typeof price === 'number') events[name] = price;
  }
  let perRun = 0;
  let perResult = 0;
  for (const [name, price] of Object.entries(events))
    if (START_EVENTS.has(name)) perRun += price;
    else if (!OTHER_EVENTS.has(name)) perResult += price;
  return { perRun, perResult, events };
}

const sameList = (a: unknown, b: ListPrice | null) => {
  const x = a as { perRun?: number; perResult?: number } | null;
  return !!x && !!b && x.perRun === b.perRun && x.perResult === b.perResult;
};

@Injectable()
export class PlatformsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Platforms');
  private readonly client: ApifyClient | null;
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    const token = config.get<IEnvParams>('env')?.apifyToken;
    this.client = token ? new ApifyClient({ token }) : null;
  }

  async onModuleInit() {
    await this.load().catch((e: Error) =>
      this.logger.warn(
        `platforms not loaded, using DISABLED_BOARDS and the code prices: ${e.message}`,
      ),
    );
    const loop = setInterval(
      () => void this.load().catch(() => undefined),
      60_000,
    );
    const first = setTimeout(() => void this.readApifyPrices(), 2 * 60_000);
    const daily = setInterval(() => void this.readApifyPrices(), DAY_MS);
    for (const t of [loop, first, daily]) t.unref();
    this.timers.push(loop, first, daily);
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }

  /** Rows for every platform, creating the missing ones from today's env and code prices. */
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
    for (const k of OFF_AT_FIRST_FILL) envOff.add(k);
    for (const p of missing) {
      const price = p.actorId ? APIFY_PRICES[p.actorId] : undefined;
      await this.prisma.searchPlatform
        .create({
          data: {
            key: p.key,
            enabled: !envOff.has(p.key),
            off_countries: [...envOff]
              .filter((e) => e.startsWith(`${p.key}:`))
              .map((e) => e.slice(p.key.length + 1)),
            per_run: price?.perRun ?? null,
            per_result: price?.perResult ?? null,
            reason: 'First fill from DISABLED_BOARDS and the code price table',
          },
        })
        .catch(() => undefined); // another instance filled it first
    }
    this.logger.log(
      `platforms: ${missing.length} added from DISABLED_BOARDS and the code prices`,
    );
    return this.prisma.searchPlatform.findMany();
  }

  /** Pushes the table into the search's in-memory switches and prices. */
  async load() {
    const rows = await this.rows();
    const off: string[] = [];
    const prices: Record<
      string,
      { label: string; perRun: number; perResult: number }
    > = {};
    const offActors: string[] = [];
    for (const r of rows) {
      const def = platformByKey.get(r.key);
      if (!r.enabled) off.push(r.key);
      for (const c of r.off_countries) off.push(`${r.key}:${c}`);
      if (def?.actorId && r.per_run !== null && r.per_result !== null)
        prices[def.actorId] = {
          label: def.label,
          perRun: r.per_run,
          perResult: r.per_result,
        };
      if (def?.actorId && !r.enabled) offActors.push(def.actorId);
    }
    setPlatformsOff(off);
    setLivePlatforms(prices, offActors);
    return rows;
  }

  /** The page: every platform with its switch, prices, and what it billed and found in 30 days. */
  async list(now = new Date()) {
    const rows = await this.load();
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const [billed, found, fit] = await Promise.all([
      this.billed(since),
      this.found(since),
      this.fit(since),
    ]);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return {
      items: PLATFORMS.map((p) => {
        const r = byKey.get(p.key);
        const b = p.actorId ? billed.get(p.actorId) : undefined;
        const f = found.get(p.key.toLowerCase());
        const m = fit.get(p.key);
        const apify =
          r?.apify_per_run != null && r.apify_per_result != null
            ? {
                perRun: r.apify_per_run,
                perResult: r.apify_per_result,
                events: (r.apify_events ?? {}) as Record<string, number>,
                checkedAt: r.apify_checked_at,
              }
            : null;
        return {
          key: p.key,
          label: p.label,
          paid: !!p.actorId,
          actorId: p.actorId,
          enabled: r?.enabled ?? true,
          offCountries: r?.off_countries ?? [],
          price:
            r?.per_run != null && r.per_result != null
              ? { perRun: r.per_run, perResult: r.per_result }
              : null,
          apify,
          // Apify's list price moved since our price was last approved
          apifyChanged:
            !!apify &&
            !!r?.approved_apify &&
            !sameList(r.approved_apify, apify),
          billed30d: b
            ? {
                calls: b.calls,
                jobs: b.jobs,
                usd: b.usd,
                perCall: b.calls ? b.usd / b.calls : 0,
                per1000Jobs: b.jobs ? (b.usd / b.jobs) * 1000 : null,
              }
            : null,
          found30d: f ?? null,
          fit30d: m ?? null,
          reason: r?.reason ?? null,
          updatedBy: r?.updated_by ?? null,
          updatedAt: r?.updated_at ?? null,
          history: (r?.history ?? []) as unknown[],
        };
      }),
      tier: tier(),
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

  async setPrice(key: string, body: unknown, admin: string) {
    const d = priceSchema.safeParse(body);
    if (!d.success) throw new BadRequestException(d.error.issues);
    const before = await this.one(key);
    if (!platformByKey.get(key)?.actorId)
      throw new BadRequestException('A free platform has no price');
    let perRun: number;
    let perResult: number;
    if ('useApify' in d.data) {
      if (before.apify_per_run == null || before.apify_per_result == null)
        throw new BadRequestException("Apify's price has not been read yet");
      perRun = before.apify_per_run;
      perResult = before.apify_per_result;
    } else ({ perRun, perResult } = d.data);
    return this.write(before, admin, d.data.reason, {
      per_run: perRun,
      per_result: perResult,
      // approving = the list price as it is now is the one we priced against
      approved_apify:
        before.apify_per_run != null && before.apify_per_result != null
          ? { perRun: before.apify_per_run, perResult: before.apify_per_result }
          : null,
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
      perRun: r.per_run,
      perResult: r.per_result,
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

  /** Apify's list price for every paid platform, for our tier. Shown, never applied. */
  async readApifyPrices() {
    if (!this.client) return 0;
    let read = 0;
    for (const p of PLATFORMS) {
      if (!p.actorId) continue;
      try {
        const actor = (await this.client.actor(p.actorId).get()) as
          { pricingInfos?: unknown } | undefined;
        const lp = listPrice(actor?.pricingInfos, tier());
        if (!lp) continue;
        const row = await this.prisma.searchPlatform.findUnique({
          where: { key: p.key },
        });
        await this.prisma.searchPlatform.update({
          where: { key: p.key },
          data: {
            apify_per_run: lp.perRun,
            apify_per_result: lp.perResult,
            apify_events: lp.events,
            apify_checked_at: new Date(),
            // the first read is the baseline: later changes are flagged against it
            ...(!row?.approved_apify && {
              approved_apify: { perRun: lp.perRun, perResult: lp.perResult },
            }),
          },
        });
        read++;
      } catch (e) {
        this.logger.warn(
          `Apify price of ${p.actorId} not read: ${(e as Error).message}`,
        );
      }
    }
    this.logger.log(`Apify list prices read for ${read} platform(s)`);
    return read;
  }

  // What Apify billed per actor (usage rows are bill-accurate since the cost check).
  private async billed(since: Date) {
    const rows = await this.prisma.usageEvent.findMany({
      where: { feature: 'discovery.apify', created_at: { gte: since } },
      select: { model: true, apify_usd: true, meta: true },
    });
    const out = new Map<string, { calls: number; jobs: number; usd: number }>();
    for (const r of rows) {
      if (!r.model) continue;
      const m = out.get(r.model) ?? { calls: 0, jobs: 0, usd: 0 };
      const results = (r.meta as { results?: unknown } | null)?.results;
      m.calls++;
      m.jobs += typeof results === 'number' ? results : 0;
      m.usd += r.apify_usd ?? 0;
      out.set(r.model, m);
    }
    return out;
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

const tier = () => (process.env.APIFY_PRICE_TIER || 'BRONZE').toUpperCase();
