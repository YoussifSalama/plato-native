import type { Every, Plan } from './types';

/** How a plan can be paid. The tokens come every month either way. */
export const PERIODS: { value: Every; label: string; months: number; per: string }[] = [
  { value: 'month', label: 'Monthly', months: 1, per: 'a month' },
  { value: 'quarter', label: '3 months', months: 3, per: 'for 3 months' },
  { value: 'year', label: 'Yearly', months: 12, per: 'a year' },
];
export const periodOf = (e: Every | null | undefined) => PERIODS.find((p) => p.value === e) ?? PERIODS[0];

/** One payment for the plan, paid this way; null when it is not sold that way. */
export const priceFor = (p: Pick<Plan, 'priceUsd' | 'priceQuarterUsd' | 'priceYearUsd'>, e: Every) =>
  (e === 'month' ? p.priceUsd : e === 'quarter' ? p.priceQuarterUsd : p.priceYearUsd) ?? null;

/** Share saved against paying month by month (0.11 = 11% off; negative = dearer). */
export const saving = (monthly: number, price: number, e: Every) => (monthly > 0 ? 1 - price / (monthly * periodOf(e).months) : 0);
