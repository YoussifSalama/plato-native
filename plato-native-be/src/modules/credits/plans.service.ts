import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import {
  ejDate,
  num,
  type Range,
  round,
  str,
  sumBy,
  tokensSpentBy,
  FANTASTIC_FEATURES,
  HIDDEN_FEATURES,
  usageGroups,
} from '../usage/usage-stats';
import { searchItems, summarize } from '../usage/search-stats';
import { costSettings, isFantasticService } from '../costs/cost-settings';
import {
  APPLY_PARTS,
  applicationCost,
  featureSums,
  v3Rows,
} from '../costs/system-cost.service';
import {
  allPlans,
  allTopups,
  DEFAULT_PLANS,
  DEFAULT_TOPUPS,
  setCatalog,
  USD_PER_TOKEN,
} from './credit-prices';
import { job } from '../health/jobs';

// the defaults as rows, for the one-time seed
const defaultRows = () => [
  ...Object.entries(DEFAULT_PLANS).map(([key, p]) => ({
    key,
    kind: 'plan',
    label: p.label,
    tokens: p.monthly,
    price_usd: p.priceUsd,
    price_quarter_usd: p.priceQuarterUsd ?? null,
    price_year_usd: null,
    active: true,
    description: p.description ?? null,
    badge: p.badge ?? null,
  })),
  ...Object.entries(DEFAULT_TOPUPS).map(([key, t]) => ({
    key,
    kind: 'topup',
    label: t.label,
    tokens: t.tokens,
    price_usd: t.priceUsd,
    active: true,
  })),
];

export const planCreateSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]{2,20}$/),
  kind: z.enum(['plan', 'topup']),
  label: z.string().trim().min(1).max(40),
  tokens: z.number().finite().min(0).max(10_000_000),
  priceUsd: z.number().finite().min(0).max(100_000),
  // a plan paid for 3 months or a year at once: the whole price; null = not sold that way
  priceQuarterUsd: z.number().finite().positive().max(100_000).nullish(),
  priceYearUsd: z.number().finite().positive().max(100_000).nullish(),
  active: z.boolean().default(true),
  // the seeker's plan card: one line under the price, and a short tag ("" clears it)
  description: z.string().trim().max(120).optional(),
  badge: z.string().trim().max(24).optional(),
});
export const planPatchSchema = planCreateSchema
  .pick({
    label: true,
    tokens: true,
    priceUsd: true,
    priceQuarterUsd: true,
    priceYearUsd: true,
    active: true,
    description: true,
    badge: true,
  })
  .partial();

type Row = {
  key: string;
  kind: string;
  label: string;
  tokens: number;
  price_usd: number;
  price_quarter_usd?: number | null;
  price_year_usd?: number | null;
  active: boolean;
  description?: string | null;
  badge?: string | null;
  created_at: Date;
  updated_at: Date;
};

const percentile = (sorted: number[], p: number) =>
  sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
    : 0;

// Plans and top-ups: the plans collection, the one source of truth. At boot every default key
// in credit-prices.ts with no row gets one (seed: only adds, never changes a row the admin
// edited), so the admin panel and the seeker's Plans page show the same rows. The live catalog is an in-memory copy (credit-prices.ts setCatalog), loaded
// at boot and after every write here, so a charge or a checkout never reads the DB for it.
// Every instance reloads its copy each minute, so an edit on one reaches the others within a minute.
@Injectable()
export class PlansService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PlansService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.seed().catch((e: Error) =>
      this.logger.warn(`default plans not seeded: ${e.message}`),
    );
    await this.load().catch((e: Error) =>
      this.logger.warn(`plans not loaded, using the defaults: ${e.message}`),
    );
    // another API instance's edit reaches this one within a minute (each keeps its own copy)
    this.timer = setInterval(
      job('plans', 60_000, () => this.load()),
      60_000,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private rows(): Promise<Row[]> {
    return this.prisma.plan.findMany();
  }

  async load() {
    setCatalog(await this.rows());
  }

  /** Writes the default plans and packs whose key has no row yet. Never removes a row or changes what an admin set. */
  async seed() {
    const have = new Set(
      (await this.prisma.plan.findMany({ select: { key: true } })).map(
        (r) => r.key,
      ),
    );
    const missing = defaultRows().filter((r) => !have.has(r.key));
    let added = 0;
    for (const data of missing)
      try {
        await this.prisma.plan.create({ data });
        added++;
      } catch (e) {
        // another instance seeded it a moment ago
        if (!(
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ))
          throw e;
      }
    // Rows from before plans were sold for 3 months get that price once, when the admin never touched
    // their monthly one. A price the admin clears is stored as null, so it stays cleared.
    for (const [key, p] of Object.entries(DEFAULT_PLANS))
      if (p.priceQuarterUsd && have.has(key))
        await this.prisma.plan.updateMany({
          where: {
            key,
            price_usd: p.priceUsd,
            price_quarter_usd: { isSet: false },
          },
          data: { price_quarter_usd: p.priceQuarterUsd },
        });
    if (added) this.logger.log(`seeded ${added} default plans and packs`);
    return added;
  }

  /** Every plan and pack: a stored row, or its default (createdAt/updatedAt null). */
  async list() {
    const rows = await this.rows();
    setCatalog(rows);
    const stored = new Map(rows.map((r) => [r.key, r]));
    const plans = allPlans();
    const topups = allTopups();
    const out = [
      ...Object.entries(plans).map(([key, p]) => ({
        key,
        kind: 'plan',
        label: p.label,
        tokens: p.monthly,
        priceUsd: p.priceUsd,
        priceQuarterUsd: p.priceQuarterUsd,
        priceYearUsd: p.priceYearUsd,
        active: p.active,
        description: p.description,
        badge: p.badge,
      })),
      ...Object.entries(topups).map(([key, t]) => ({
        key,
        kind: 'topup',
        label: t.label,
        tokens: t.tokens,
        priceUsd: t.priceUsd,
        priceQuarterUsd: null,
        priceYearUsd: null,
        active: t.active,
        description: null,
        badge: null,
      })),
    ].map((p) => ({
      ...p,
      createdAt: stored.get(p.key)?.created_at ?? null,
      updatedAt: stored.get(p.key)?.updated_at ?? null,
    }));
    return { items: out, usdPerToken: USD_PER_TOKEN };
  }

  private async one(key: string) {
    const all = await this.list();
    const p = all.items.find((i) => i.key === key);
    if (!p) throw new NotFoundException('No such plan');
    return p;
  }

  async create(body: unknown) {
    const p = planCreateSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues);
    const d = p.data;
    if (d.key in allPlans() || d.key in allTopups())
      throw new ConflictException('A plan or pack with this key exists');
    try {
      await this.prisma.plan.create({
        data: {
          key: d.key,
          kind: d.kind,
          label: d.label,
          tokens: d.tokens,
          price_usd: d.priceUsd,
          price_quarter_usd:
            d.kind === 'plan' ? (d.priceQuarterUsd ?? null) : null,
          price_year_usd: d.kind === 'plan' ? (d.priceYearUsd ?? null) : null,
          active: d.active,
          description: d.description || null,
          badge: d.badge || null,
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        throw new ConflictException('A plan or pack with this key exists');
      throw e;
    }
    return this.one(d.key);
  }

  async update(key: string, body: unknown) {
    const p = planPatchSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues);
    const cur = await this.one(key);
    if (
      key === 'free' &&
      ((p.data.priceUsd ?? 0) !== 0 ||
        p.data.priceQuarterUsd ||
        p.data.priceYearUsd ||
        p.data.active === false)
    )
      throw new BadRequestException('Free stays free and on.');
    await this.write(key, cur, {
      ...(p.data.label !== undefined && { label: p.data.label }),
      ...(p.data.tokens !== undefined && { tokens: p.data.tokens }),
      ...(p.data.priceUsd !== undefined && { price_usd: p.data.priceUsd }),
      ...(cur.kind === 'plan' &&
        p.data.priceQuarterUsd !== undefined && {
          price_quarter_usd: p.data.priceQuarterUsd,
        }),
      ...(cur.kind === 'plan' &&
        p.data.priceYearUsd !== undefined && {
          price_year_usd: p.data.priceYearUsd,
        }),
      ...(p.data.active !== undefined && { active: p.data.active }),
      ...(p.data.description !== undefined && {
        description: p.data.description || null,
      }),
      ...(p.data.badge !== undefined && { badge: p.data.badge || null }),
    });
    return this.one(key);
  }

  /** Switched off, not removed: it can't be bought, accounts on it keep working. */
  async remove(key: string) {
    if (key === 'free')
      throw new BadRequestException('Free cannot be deleted.');
    const cur = await this.one(key);
    await this.write(key, cur, { active: false });
    return { ok: true };
  }

  // A default key gets its row on its first edit, starting from the default's values.
  private async write(
    key: string,
    cur: {
      kind: string;
      label: string;
      tokens: number;
      priceUsd: number;
      priceQuarterUsd: number | null;
      priceYearUsd: number | null;
      active: boolean;
      description: string | null;
      badge: string | null;
    },
    data: Partial<
      Pick<
        Row,
        | 'label'
        | 'tokens'
        | 'price_usd'
        | 'price_quarter_usd'
        | 'price_year_usd'
        | 'active'
        | 'description'
        | 'badge'
      >
    >,
  ) {
    await this.prisma.plan.upsert({
      where: { key },
      create: {
        key,
        kind: cur.kind,
        label: cur.label,
        tokens: cur.tokens,
        price_usd: cur.priceUsd,
        price_quarter_usd: cur.priceQuarterUsd,
        price_year_usd: cur.priceYearUsd,
        active: cur.active,
        description: cur.description,
        badge: cur.badge,
        ...data,
      },
      update: data,
    });
    await this.load();
  }

  /**
   * Real usage per plan and feature in the range: what the panel's price calculator works from.
   * Costs are recorded USD (usage_events), never tokens x usdPerToken: free features, exempt steps
   * and unpriced gaps are in them. Monthly figures are the range scaled to 30 days.
   */
  async calculator(range: Range) {
    const days = Math.max(
      1 / 24,
      (range.to.getTime() - range.from.getTime()) / 86_400_000,
    );
    const monthly = (usd: number) => (usd / days) * 30;
    const [
      accounts,
      spent,
      perUser,
      all,
      ledgerByFeature,
      settings,
      services,
      v3,
      searches,
    ] = await Promise.all([
      // ponytail: every account in memory; fine to ~100k seekers, then aggregate per plan in Mongo
      this.prisma.creditAccount.findMany({
        select: { user_id: true, plan: true },
      }),
      tokensSpentBy(this.prisma, range),
      usageGroups(this.prisma, range, ['user']),
      usageGroups(this.prisma, range, ['feature']),
      this.prisma.creditLedger.aggregateRaw({
        pipeline: [
          {
            $match: {
              kind: 'consume',
              created_at: { $gte: ejDate(range.from), $lt: ejDate(range.to) },
              feature: { $nin: HIDDEN_FEATURES },
            },
          },
          {
            $group: {
              _id: '$feature',
              tokens: { $sum: '$amount' },
              n: { $sum: 1 },
            },
          },
        ],
      }) as unknown as Promise<{ _id: unknown; tokens: unknown; n: unknown }[]>,
      costSettings(this.prisma),
      // the System cost page's monthly services
      this.prisma.monthlyService
        .findMany({ select: { name: true, usd_per_month: true } })
        .catch(() => [] as { name: string; usd_per_month: number }[]),
      v3Rows(this.prisma, range),
      searchItems(this.prisma, range).then(summarize),
    ]);
    const costOf = new Map<string, number>();
    let platformUsd = 0; // no seeker: guests, background work (embeddings, the old apply worker)
    for (const r of perUser) {
      if (r.provider === 'fantastic') continue; // in the subscription
      if (r.userId)
        costOf.set(r.userId, (costOf.get(r.userId) ?? 0) + r.costUsd);
      else platformUsd += r.costUsd;
    }
    const byPlan = new Map<string, string[]>();
    for (const a of accounts)
      byPlan.set(a.plan, [...(byPlan.get(a.plan) ?? []), a.user_id]);
    const keys = new Set([...Object.keys(allPlans()), ...byPlan.keys()]);
    const plans = [...keys].map((key) => {
      const users = byPlan.get(key) ?? [];
      const used = users.map((u) => spent.get(u) ?? 0).sort((a, b) => a - b);
      const costs = users.map((u) => costOf.get(u) ?? 0).sort((a, b) => a - b);
      const cost = costs.reduce((s, c) => s + c, 0);
      const tokens = used.reduce((s, n) => s + n, 0);
      return {
        key,
        users: users.length,
        avgTokensUsed: users.length ? round(tokens / users.length, 1) : 0,
        p50TokensUsed: round(percentile(used, 0.5), 1),
        p90TokensUsed: round(percentile(used, 0.9), 1),
        avgCostUsd: users.length ? round(cost / users.length) : 0,
        // the same, per 30 days, so it compares with a monthly price
        avgCostUsdMonthly: users.length
          ? round(monthly(cost) / users.length)
          : 0,
        p90CostUsdMonthly: round(monthly(percentile(costs, 0.9))),
        // recorded USD per token charged: above usdPerToken when free or exempt work is in the cost
        usdPerTokenSpent: tokens > 0 ? round(cost / tokens, 8) : null,
      };
    });
    // free users: free accounts and seekers with no account yet (they are on free)
    const paidUsers = new Set(
      accounts.filter((a) => a.plan !== 'free').map((a) => a.user_id),
    );
    let freeUsd = 0;
    for (const [u, c] of costOf) if (!paidUsers.has(u)) freeUsd += c;

    const charged = new Map(
      ledgerByFeature.map((r) => [
        str(r._id) ?? '',
        { tokens: -num(r.tokens), n: num(r.n) },
      ]),
    );
    const usage = new Map(
      sumBy(all, 'feature', (r) => r.feature ?? '').map((f) => [f.feature, f]),
    );
    const perFeature = [...new Set([...charged.keys(), ...usage.keys()])]
      .filter((f) => f && !FANTASTIC_FEATURES.includes(f))
      .map((feature) => {
        const c = charged.get(feature);
        const u = usage.get(feature);
        return {
          feature,
          avgTokensPerEvent: c?.n ? round(c.tokens / c.n, 2) : 0,
          avgCostUsdPerEvent: u?.events ? round(u.costUsd / u.events) : 0,
        };
      })
      .sort((a, b) => b.avgCostUsdPerEvent - a.avgCostUsdPerEvent);

    // what tokens buy: whole applications (every part, failed attempts carried by the sent ones)
    // and whole searches, not single steps
    const sums = featureSums(all);
    const { full } = await applicationCost(this.prisma, v3, sums);
    const applyTokens = APPLY_PARTS.reduce(
      (s, f) => s + (charged.get(f)?.tokens ?? 0),
      0,
    );
    const bundles = [
      {
        key: 'application',
        label: 'Applications sent',
        n: full.sent,
        tokensEach: full.sent ? round(applyTokens / full.sent, 1) : null,
        costUsdEach: full.perSentUsd,
      },
      {
        key: 'search',
        label: 'Job searches',
        n: searches.searches,
        tokensEach: searches.searches ? searches.avgTokens : null,
        costUsdEach: searches.searches ? searches.avgCostUsd : null,
      },
    ];

    const servicesUsd = services
      .filter((f) => !isFantasticService(f.name))
      .reduce((s, f) => s + f.usd_per_month, 0);
    const fixed = {
      servicesUsd: round(servicesUsd, 2),
      fantasticSubscriptionUsd: settings.fantasticSubscriptionUsd,
      freeUsersUsd: round(monthly(freeUsd), 2),
      platformUsd: round(monthly(platformUsd), 2),
    };
    const providers = sumBy(
      all.filter((r) => r.provider !== 'fantastic'),
      'provider',
      (r) => r.provider,
    );
    const total = providers.reduce((s, p) => s + p.costUsd, 0);
    return {
      usdPerToken: USD_PER_TOKEN,
      // monthly: services + Fantastic subscription + what free users and no-seeker work cost (30 days)
      fixedMonthlyUsd: round(
        fixed.servicesUsd +
          fixed.fantasticSubscriptionUsd +
          fixed.freeUsersUsd +
          fixed.platformUsd,
        2,
      ),
      fixed,
      fantasticListedAsService: services.some((f) =>
        isFantasticService(f.name),
      ),
      // ponytail: an assumption (Stripe's card price) until the owner sets the real one on System cost
      paymentFee: {
        pct: settings.paymentFeePct,
        fixedUsd: settings.paymentFeeFixedUsd,
        assumed:
          settings.defaults.includes('paymentFeePct') ||
          settings.defaults.includes('paymentFeeFixedUsd'),
      },
      rangeDays: round(days, 2),
      plans,
      bundles,
      perFeature,
      providerCostShare: providers.map((p) => ({
        provider: p.provider,
        share: total ? round(p.costUsd / total, 4) : 0,
      })),
    };
  }
}
