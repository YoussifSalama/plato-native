import { describe, expect, it } from 'vitest';
import { calculate } from './calculator';

// recorded cost: pro seekers cost $4.20 for 3,500 tokens used = $0.0012 a token (free and exempt work in it)
const data = {
  usdPerToken: 0.001,
  rangeDays: 30,
  fixedMonthlyUsd: 300,
  paymentFee: { pct: 2.9, fixedUsd: 0.3, assumed: true },
  plans: [
    { key: 'free', users: 100, avgTokensUsed: 500, p50TokensUsed: 400, p90TokensUsed: 1000, avgCostUsd: 0.6 },
    { key: 'pro', users: 10, avgTokensUsed: 3500, p50TokensUsed: 3000, p90TokensUsed: 6300, avgCostUsd: 4.2 },
  ],
  bundles: [
    { key: 'application', label: 'Applications sent', n: 40, tokensEach: 450, costUsdEach: 0.5 },
    { key: 'search', label: 'Job searches', n: 200, tokensEach: 5, costUsdEach: 0.006 },
    { key: 'none', label: 'Nothing yet', n: 0, tokensEach: null, costUsdEach: null },
  ],
};
const grants = { free: 1000, pro: 7000 };
const fee19 = 19 * 0.029 + 0.3;

describe('calculate', () => {
  it('prices from recorded USD per token used, not the token price, and takes off the payment fee', () => {
    const r = calculate(data, grants, { priceUsd: 19, tokens: 7000, compareKeys: ['pro'] });
    expect(r.rateFromUsage).toBe(true);
    expect(r.usdPerTokenUsed).toBeCloseTo(0.0012);
    expect(r.fullCost.costUsd).toBeCloseTo(8.4);
    expect(r.paymentFeeUsd).toBeCloseTo(fee19);
    expect(r.fullCost.marginUsd).toBeCloseTo(19 - 8.4 - fee19);
    expect(r.avgShare).toBeCloseTo(0.5);
    expect(r.avgCost!.costUsd).toBeCloseTo(4.2);
    expect(r.p90Cost!.costUsd).toBeCloseTo(7.56);
  });

  it('weights usage share by users across plans, caps it at the grant, scales the range to 30 days', () => {
    const r = calculate(data, grants, { priceUsd: 10, tokens: 2000 });
    expect(r.avgShare).toBeCloseTo(0.5);
    expect(r.p90Share).toBeCloseTo(109 / 110);
    const half = calculate({ ...data, rangeDays: 15 }, grants, { priceUsd: 10, tokens: 2000 });
    expect(half.avgShare).toBeCloseTo(1);
  });

  it('what T tokens buy: whole applications and searches, skipping bundles with no data', () => {
    const r = calculate(data, grants, { priceUsd: 0, tokens: 1000 });
    expect(r.buys.map((b) => [b.key, b.count])).toEqual([
      ['application', 2],
      ['search', 200],
    ]);
    expect(r.fullCost.marginPct).toBeNull();
    expect(r.paymentFeeUsd).toBe(0);
  });

  it('break-even covers the server fixed cost (services + Fantastic + free users) unless overridden', () => {
    const r = calculate(data, grants, { priceUsd: 19, tokens: 7000, compareKeys: ['pro'] });
    expect(r.fixedMonthlyUsd).toBe(300);
    expect(r.breakEvenUsers).toBe(Math.ceil(300 / (19 - 4.2 - fee19)));
    const o = calculate(data, grants, { priceUsd: 19, tokens: 7000, compareKeys: ['pro'], fixedMonthlyUsd: 0 });
    expect(o.breakEvenUsers).toBeNull();
  });

  it('no comparable usage → no avg/p90 numbers, cost at the token price', () => {
    const r = calculate(data, grants, { priceUsd: 5, tokens: 100, compareKeys: ['max'] });
    expect(r.avgCost).toBeNull();
    expect(r.breakEvenUsers).toBeNull();
    expect(r.rateFromUsage).toBe(false);
    expect(r.fullCost.costUsd).toBeCloseTo(0.1);
  });
});
