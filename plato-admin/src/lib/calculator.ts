import type { CalculatorData } from './types';

export type CalcInput = {
  /** Monthly price the seeker pays, USD. */
  priceUsd: number;
  /** Monthly token grant. */
  tokens: number;
  /** Plans whose usage we compare against (keys from the calculator data). Empty = all plans with users. */
  compareKeys?: string[];
  /** Fixed monthly cost to cover for break-even, USD. Default: the server's fixedMonthlyUsd. */
  fixedMonthlyUsd?: number;
};

export type Margin = { costUsd: number; feeUsd: number; marginUsd: number; marginPct: number | null };

export type CalcResult = {
  fullCost: Margin;
  /** Share of the grant a comparable seeker uses (avg / p90 of the comparable plans), 0..1. */
  avgShare: number | null;
  p90Share: number | null;
  avgCost: Margin | null;
  p90Cost: Margin | null;
  /** Recorded USD per token used by the comparable seekers (free and exempt work included). */
  usdPerTokenUsed: number;
  /** false = no comparable usage: the cost falls back to tokens x usdPerToken. */
  rateFromUsage: boolean;
  /** What the payment provider keeps of one month's price. */
  paymentFeeUsd: number;
  /** The fixed monthly cost the break-even covers. */
  fixedMonthlyUsd: number;
  /** Users needed to cover `fixedMonthlyUsd` at the avg margin; null when it can't be covered. */
  breakEvenUsers: number | null;
  /** Whole applications and whole searches the grant pays for. */
  buys: { key: string; label: string; count: number; tokensEach: number; costUsdEach: number | null }[];
};

const feeOf = (data: Pick<CalculatorData, 'paymentFee'>, price: number) =>
  price > 0 && data.paymentFee ? (price * data.paymentFee.pct) / 100 + data.paymentFee.fixedUsd : 0;

const margin = (price: number, cost: number, fee: number): Margin => ({
  costUsd: cost,
  feeUsd: fee,
  marginUsd: price - cost - fee,
  marginPct: price > 0 ? (price - cost - fee) / price : null,
});

/**
 * The plans page's live calculator. Usage of comparable plans is read as a share of their own
 * grant (a Pro seeker using 3,500 of 7,000 = 50%), then applied to the new grant T. Its cost is
 * the comparable seekers' recorded USD per token used, not T x usdPerToken, so free and exempt
 * work (reading a CV, the answer check) is in it. The margin also takes off the payment fee.
 */
export function calculate(
  data: Pick<CalculatorData, 'usdPerToken' | 'plans' | 'fixedMonthlyUsd' | 'paymentFee' | 'bundles' | 'rangeDays'>,
  grants: Record<string, number>,
  input: CalcInput,
): CalcResult {
  const P = Math.max(0, input.priceUsd || 0);
  const T = Math.max(0, input.tokens || 0);
  // tokens used in the range, per 30 days, so they compare with a monthly grant
  const perMonth = data.rangeDays && data.rangeDays > 0 ? 30 / data.rangeDays : 1;

  const pool = data.plans.filter(
    (p) =>
      p.users > 0 &&
      (grants[p.key] ?? 0) > 0 &&
      (input.compareKeys?.length ? input.compareKeys.includes(p.key) : true),
  );
  const users = pool.reduce((s, p) => s + p.users, 0);
  // user-weighted mean of each plan's usage share
  const share = (pick: (p: (typeof pool)[number]) => number) =>
    users > 0
      ? Math.min(1, pool.reduce((s, p) => s + ((pick(p) * perMonth) / grants[p.key]) * p.users, 0) / users)
      : null;
  const avgShare = share((p) => p.avgTokensUsed);
  const p90Share = share((p) => p.p90TokensUsed);

  const poolTokens = pool.reduce((s, p) => s + p.avgTokensUsed * p.users, 0);
  const poolCost = pool.reduce((s, p) => s + p.avgCostUsd * p.users, 0);
  const rateFromUsage = poolTokens > 0;
  const rate = rateFromUsage ? poolCost / poolTokens : data.usdPerToken;

  const fee = feeOf(data, P);
  const avgCost = avgShare === null ? null : margin(P, T * avgShare * rate, fee);
  const p90Cost = p90Share === null ? null : margin(P, T * p90Share * rate, fee);

  const fixed = input.fixedMonthlyUsd ?? data.fixedMonthlyUsd ?? 0;
  const perUser = avgCost?.marginUsd ?? null;
  const breakEvenUsers = fixed > 0 && perUser !== null && perUser > 0 ? Math.ceil(fixed / perUser) : null;

  const buys = (data.bundles ?? [])
    .filter((b): b is typeof b & { tokensEach: number } => !!b.tokensEach && b.tokensEach > 0)
    .map((b) => ({
      key: b.key,
      label: b.label,
      tokensEach: b.tokensEach,
      costUsdEach: b.costUsdEach,
      count: Math.floor(T / b.tokensEach),
    }));

  return {
    fullCost: margin(P, T * rate, fee),
    avgShare,
    p90Share,
    avgCost,
    p90Cost,
    usdPerTokenUsed: rate,
    rateFromUsage,
    paymentFeeUsd: fee,
    fixedMonthlyUsd: fixed,
    breakEvenUsers,
    buys,
  };
}
