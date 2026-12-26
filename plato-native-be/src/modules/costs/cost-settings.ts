import { z } from 'zod';
import type { PrismaService } from '../prisma/prisma.service';

// Numbers the cost math needs that no bill or usage row gives (cost_settings collection, one row
// per key; no row = the default). A plain function, not a service, so the ingest status, the
// dashboard and the plans calculator read the same values without a module import between them.

export const COST_SETTINGS = {
  // Fantastic Jobs plan: 100,000 jobs a month for $250. A fixed monthly cost, counted once: the
  // discovery.ingest usage rows are the value of the jobs pulled, never added on top of it.
  fantasticSubscriptionUsd: { default: 250, min: 0, max: 100_000 },
  // ponytail: an assumption until the payment provider's real fee is known (Stripe's card price
  // is 2.9% + $0.30); the owner edits both on the System cost page.
  paymentFeePct: { default: 2.9, min: 0, max: 50 },
  paymentFeeFixedUsd: { default: 0.3, min: 0, max: 100 },
} as const;
export type CostSettingKey = keyof typeof COST_SETTINGS;
export type CostSettings = Record<CostSettingKey, number> & {
  /** keys still on their default (nobody typed a value yet): shown as assumptions */
  defaults: CostSettingKey[];
};

const KEYS = Object.keys(COST_SETTINGS) as CostSettingKey[];

export const costSettingsSchema = z
  .object(
    Object.fromEntries(
      KEYS.map((k) => [
        k,
        z
          .number()
          .finite()
          .min(COST_SETTINGS[k].min)
          .max(COST_SETTINGS[k].max)
          .optional(),
      ]),
    ) as Record<CostSettingKey, z.ZodOptional<z.ZodNumber>>,
  )
  .strict();

/** Stored rows over the defaults. Pure, for the tests. */
export function settingsFrom(
  rows: { key: string; value: number }[],
): CostSettings {
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const out = { defaults: [] as CostSettingKey[] } as CostSettings;
  for (const k of KEYS) {
    const v = stored.get(k);
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else {
      out[k] = COST_SETTINGS[k].default;
      out.defaults.push(k);
    }
  }
  return out;
}

// re-read at most once a minute; a write here forgets it at once
let cache: { at: number; v: CostSettings } | null = null;

export async function costSettings(
  prisma: PrismaService,
): Promise<CostSettings> {
  if (cache && Date.now() - cache.at < 60_000) return cache.v;
  // unreadable (no collection yet, a test double without it): the defaults
  const rows = await Promise.resolve()
    .then(() =>
      prisma.costSetting.findMany({ select: { key: true, value: true } }),
    )
    .catch(() => [] as { key: string; value: number }[]);
  cache = { at: Date.now(), v: settingsFrom(rows) };
  return cache.v;
}

export async function saveCostSettings(
  prisma: PrismaService,
  body: Partial<Record<CostSettingKey, number>>,
) {
  for (const k of KEYS) {
    const v = body[k];
    if (v === undefined) continue;
    await prisma.costSetting.upsert({
      where: { key: k },
      create: { key: k, value: v },
      update: { value: v },
    });
  }
  cache = null;
  return costSettings(prisma);
}

/** What the payment provider keeps of one payment of `usd`. */
export const paymentFeeUsd = (s: CostSettings, usd: number) =>
  usd > 0 ? (usd * s.paymentFeePct) / 100 + s.paymentFeeFixedUsd : 0;

const DAY = 86_400_000;
/**
 * The Fantastic subscription's share of a date range: subscription x days / 30, the same 30-day
 * month the dashboard's monthly run rate uses.
 */
export const fantasticShareUsd = (
  s: Pick<CostSettings, 'fantasticSubscriptionUsd'>,
  range: { from: Date; to: Date },
) =>
  Math.round(
    ((s.fantasticSubscriptionUsd *
      (range.to.getTime() - range.from.getTime())) /
      (30 * DAY)) *
      1e6,
  ) / 1e6;

/** A monthly service the admin typed for Fantastic: the subscription setting replaces it, so it is never counted twice. */
export const isFantasticService = (name: string) => /fantastic/i.test(name);
