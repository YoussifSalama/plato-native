import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { costSettings } from '../costs/cost-settings';
import {
  ejDate,
  ejId,
  FANTASTIC_FEATURES,
  HIDDEN_FEATURES,
  num,
  str,
} from '../usage/usage-stats';
import { allPlans, USD_PER_TOKEN } from './credit-prices';

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
type Line = { costUsd: number; calls: number; tokens: number };
const blank = (): Line => ({ costUsd: 0, calls: 0, tokens: 0 });

// Internal margin view: what we paid (usage_events) against the tokens charged
// (credit_ledger), per feature and for the top seekers by cost (all rows, summed and ordered in
// Mongo). Admin only.
@Injectable()
export class CreditsReportService {
  constructor(private readonly prisma: PrismaService) {}

  async report(days: number) {
    const n = Math.min(days || 30, 365);
    const since = new Date(Date.now() - n * 86_400_000);
    const at = { $gte: ejDate(since) };
    // every row in the range, summed in Mongo (no row cap); Apify and Career rows hidden, Fantastic apart
    const usageMatch = {
      created_at: at,
      feature: { $nin: [...HIDDEN_FEATURES, ...FANTASTIC_FEATURES] },
    };
    type G = {
      _id: unknown;
      cost?: unknown;
      calls?: unknown;
      tokens?: unknown;
    };
    const agg = (
      model: { aggregateRaw: (a: { pipeline: object[] }) => Promise<unknown> },
      pipeline: object[],
    ) => model.aggregateRaw({ pipeline }) as Promise<G[]>;
    const costGroup = (id: string) => ({
      $group: {
        _id: id,
        cost: { $sum: { $ifNull: ['$cost_usd', 0] } },
        calls: { $sum: 1 },
      },
    });
    const [
      featureUsage,
      topUsage,
      unattributed,
      featureTokens,
      fantastic,
      settings,
      requests,
    ] = await Promise.all([
      agg(this.prisma.usageEvent, [
        { $match: usageMatch },
        costGroup('$feature'),
      ]),
      agg(this.prisma.usageEvent, [
        { $match: { ...usageMatch, user_id: { $ne: null } } },
        costGroup('$user_id'),
        { $sort: { cost: -1, _id: 1 } },
        { $limit: 50 },
      ]),
      agg(this.prisma.usageEvent, [
        { $match: { ...usageMatch, user_id: null } },
        costGroup('all'),
      ]),
      agg(this.prisma.creditLedger, [
        {
          $match: {
            kind: 'consume',
            created_at: at,
            feature: { $nin: HIDDEN_FEATURES },
          },
        },
        { $group: { _id: '$feature', tokens: { $sum: '$amount' } } },
      ]),
      agg(this.prisma.usageEvent, [
        { $match: { created_at: at, feature: { $in: FANTASTIC_FEATURES } } },
        costGroup('all'),
      ]),
      costSettings(this.prisma),
      // plan and top-up requests made while payments are closed: set them up by hand
      this.prisma.planRequest.findMany({
        where: { created_at: { gte: since } },
        select: {
          id: true,
          user_id: true,
          kind: true,
          key: true,
          label: true,
          price_usd: true,
          status: true,
          created_at: true,
        },
        orderBy: { created_at: 'desc' },
        take: 200,
      }),
    ]);
    const topIds = topUsage.map((r) => str(r._id) ?? '');
    const userTokens = topIds.length
      ? await agg(this.prisma.creditLedger, [
          {
            $match: {
              kind: 'consume',
              created_at: at,
              feature: { $nin: HIDDEN_FEATURES },
              user_id: { $in: topIds.map(ejId) },
            },
          },
          { $group: { _id: '$user_id', tokens: { $sum: '$amount' } } },
        ])
      : [];
    const byFeature = new Map<string, Line>();
    for (const r of featureUsage)
      byFeature.set(str(r._id) ?? '?', {
        costUsd: num(r.cost),
        calls: num(r.calls),
        tokens: 0,
      });
    for (const r of featureTokens) {
      const k = str(r._id) ?? '?';
      const f = byFeature.get(k) ?? blank();
      f.tokens += -num(r.tokens);
      byFeature.set(k, f);
    }
    const tokensOf = new Map(
      userTokens.map((r) => [str(r._id) ?? '', -num(r.tokens)]),
    );
    const topUsers: [string, Line][] = topUsage.map((r) => {
      const id = str(r._id) ?? '';
      return [
        id,
        {
          costUsd: num(r.cost),
          calls: num(r.calls),
          tokens: tokensOf.get(id) ?? 0,
        },
      ];
    });
    const unattributedUsd = num(unattributed[0]?.cost);
    // tokens are priced at cost: charged x USD_PER_TOKEN vs what we paid shows
    // what the rates miss (exempt auto apply, unpriced models, board price gaps)
    const line = (l: Line) => ({
      calls: l.calls,
      costUsd: round(l.costUsd),
      tokens: round(l.tokens, 1),
      tokensAtCostUsd: round(l.tokens * USD_PER_TOKEN),
    });
    const [users, accounts] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          id: {
            in: [
              ...topUsers.map(([id]) => id),
              ...requests.map((r) => r.user_id),
            ],
          },
        },
        select: { id: true, email: true },
      }),
      this.prisma.creditAccount.findMany({
        where: { user_id: { in: topUsers.map(([id]) => id) } },
        select: { user_id: true, plan: true, balance: true },
      }),
    ]);
    const email = new Map(users.map((u) => [u.id, u.email]));
    const account = new Map(accounts.map((a) => [a.user_id, a]));
    return {
      days: n,
      usdPerToken: USD_PER_TOKEN,
      plans: allPlans(),
      unattributedCostUsd: round(unattributedUsd),
      // counted once: the subscription is the cost; the jobs pulled are its value, not in `features`
      fantastic: {
        subscriptionUsd: settings.fantasticSubscriptionUsd,
        jobsPulledValueUsd: round(num(fantastic[0]?.cost)),
        pulls: num(fantastic[0]?.calls),
      },
      requests: requests.map((r) => ({
        id: r.id,
        userId: r.user_id,
        email: email.get(r.user_id) ?? null,
        item: r.kind === 'topup' ? { pack: r.key } : { plan: r.key },
        label: r.label,
        priceUsd: r.price_usd,
        status: r.status,
        at: r.created_at,
      })),
      features: [...byFeature.entries()]
        .map(([feature, l]) => ({ feature, ...line(l) }))
        .sort((a, b) => b.costUsd - a.costUsd),
      users: topUsers.map(([id, l]) => {
        const a = account.get(id);
        return {
          userId: id,
          email: email.get(id) ?? null,
          plan: a?.plan ?? null,
          balance: a ? round(a.balance, 1) : null,
          ...line(l),
        };
      }),
    };
  }
}
