jest.mock('@nestjs/config', () => ({ ConfigService: class {} })); // ESM-only
import {
  fantasticShareUsd,
  paymentFeeUsd,
  settingsFrom,
} from '../costs/cost-settings';
import { isLoss } from '../admin-users/admin-insights.service';
import { claudeCost, llmCost, priceOf } from './pricing';
import {
  fantasticSplit,
  mergeGroups,
  providerOf,
  PROVIDERS,
  unpricedModels,
  usageOverview,
  type UsageGroup,
} from './usage-stats';

const g = (p: Partial<UsageGroup>): UsageGroup => ({
  model: null,
  provider: 'other',
  costUsd: 0,
  events: 1,
  inputTokens: 0,
  outputTokens: 0,
  ...p,
});
const range = {
  from: new Date('2026-12-01T00:00:00+02:00'),
  to: new Date('2026-12-31T00:00:00+02:00'),
}; // 30 days

describe('provider fantastic', () => {
  it('is a provider, and model-less ingest rows belong to it by feature', () => {
    expect(PROVIDERS).toContain('fantastic');
    expect(providerOf({ model: null, feature: 'discovery.ingest' })).toBe(
      'fantastic',
    );
    expect(providerOf({ model: null, feature: 'discovery.source' })).toBe(
      'other',
    );
    expect(
      providerOf({ model: 'claude-sonnet-5-5', feature: 'extension.v3.turn' }),
    ).toBe('anthropic');
  });

  it('groups asked without the feature still keep fantastic apart from other', () => {
    const rows = mergeGroups(
      [
        g({ provider: 'fantastic', costUsd: 5 }),
        g({ provider: 'other', costUsd: 1 }),
        g({ provider: 'fantastic', costUsd: 2 }),
      ],
      [],
    );
    expect(rows.find((r) => r.provider === 'fantastic')?.costUsd).toBe(7);
    expect(rows.find((r) => r.provider === 'other')?.costUsd).toBe(1);
  });
});

describe('Fantastic counted once', () => {
  const rows = [
    g({
      day: '2026-12-02',
      feature: 'discovery.ingest',
      provider: 'fantastic',
      costUsd: 40,
    }),
    g({
      day: '2026-12-02',
      feature: 'extension.v3.turn',
      model: 'claude-sonnet-5-5',
      provider: 'anthropic',
      costUsd: 10,
    }),
  ];
  const fixed = { fantasticSubscriptionUsd: 250 };

  it('the total is AI + the subscription share, never the jobs pulled on top', () => {
    const o = usageOverview(rows, range, fixed);
    expect(o.totalCostUsd).toBeCloseTo(260);
    expect(
      o.byProvider.find((p) => p.provider === 'fantastic')?.costUsd,
    ).toBeCloseTo(250);
    expect(o.byFeature.map((f) => f.feature)).toEqual(['extension.v3.turn']);
    expect(o.fantastic).toMatchObject({
      subscriptionUsd: 250,
      inRangeUsd: 250,
      jobsPulledValueUsd: 40,
    });
    const dayTotal = o.byDay.reduce((s, d) => s + d.costUsd, 0);
    expect(dayTotal).toBeCloseTo(260, 2);
  });

  it('without the subscription (one seeker) the jobs value is still left out', () => {
    expect(usageOverview(rows, range).totalCostUsd).toBeCloseTo(10);
    expect(fantasticSplit(rows, range).fantastic).toBeNull();
  });

  it('the share follows the range: 7 days of $250 a month', () => {
    const week = {
      from: range.from,
      to: new Date(range.from.getTime() + 7 * 86_400_000),
    };
    expect(fantasticShareUsd(fixed, week)).toBeCloseTo((250 * 7) / 30);
  });
});

describe('cost settings', () => {
  it('stored values over defaults; defaults are flagged as assumptions', () => {
    const s = settingsFrom([{ key: 'fantasticSubscriptionUsd', value: 300 }]);
    expect(s.fantasticSubscriptionUsd).toBe(300);
    expect(s.paymentFeePct).toBe(2.9);
    expect(s.defaults).toEqual(['paymentFeePct', 'paymentFeeFixedUsd']);
    expect(paymentFeeUsd(s, 19)).toBeCloseTo(19 * 0.029 + 0.3);
    expect(paymentFeeUsd(s, 0)).toBe(0);
  });
});

describe('loss rule', () => {
  it('30-day cost above max(plan price, $1)', () => {
    expect(isLoss(0.9, 0)).toBe(false);
    expect(isLoss(1.2, 0)).toBe(true);
    expect(isLoss(18, 19)).toBe(false);
    expect(isLoss(20, 19)).toBe(true);
    expect(isLoss(2, null)).toBe(true);
  });
});

describe('one AI price table, unpriced models', () => {
  it('prices gpt-4o-mini and the 5.6 Claude models; dated snapshots price as their base', () => {
    expect(llmCost('gpt-4o-mini', 1_000_000, 1_000_000)).toBeCloseTo(0.75);
    expect(llmCost('gpt-4o-mini-2024-07-18', 1_000_000, 0)).toBeCloseTo(0.15);
    expect(priceOf('claude-opus-5-6')).toMatchObject({ in: 4, out: 20 });
    expect(
      claudeCost('claude-sonnet-5-6', {
        input_tokens: 1_000_000,
        output_tokens: 100_000,
        cache_read_input_tokens: 1_000_000,
        cache_creation_input_tokens: 1_000_000,
      }),
    ).toBeCloseTo(2 + 1 + 0.1 + 2.5);
  });

  it('an unknown model is null (never Sonnet, never $0)', () => {
    expect(priceOf('claude-mystery-9')).toBeNull();
    expect(claudeCost('claude-mystery-9', { input_tokens: 10 })).toBeNull();
    expect(llmCost('gpt-9', 10, 10)).toBeNull();
  });

  it('lists the models recorded with no cost, with counts', async () => {
    const aggregateRaw = jest.fn().mockResolvedValue([
      {
        _id: 'claude-mystery-9',
        events: { $numberInt: '3' },
        features: ['extension.v3.turn'],
      },
      // priced since: its old null rows are not a missing price
      {
        _id: 'gpt-4o-mini-2024-07-18',
        events: 96,
        features: ['resume_v2.cover_letter'],
      },
    ]);
    const prisma = { usageEvent: { aggregateRaw } } as never;
    expect(await unpricedModels(prisma, range)).toEqual([
      { model: 'claude-mystery-9', events: 3, features: ['extension.v3.turn'] },
    ]);
    type Call = [
      { pipeline: { $match: Record<string, { $nin?: string[] } | null> }[] },
    ];
    const [[arg]] = aggregateRaw.mock.calls as Call[];
    const match = arg.pipeline[0].$match;
    expect(match.cost_usd).toBeNull();
    expect(match.feature?.$nin).toContain('discovery.apify');
  });
});
