// The money rules of the ingest engine, as pure functions (no database, no network).
// The plan is 100,000 jobs a month; past it Fantastic keeps serving and bills, so every stop is ours.

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

// What the guaranteed pulls (Egypt, remote-anywhere, arab-remote) still need this cycle is
// held back from the leftover pulls, so the foreign pulls never spend what Egypt needs later.
// No extra on top (owner, 14 Dec 2026): a month busier than measured can run short at the end,
// but the guaranteed pulls are still served first every night. The allowance is worked out
// again every night from the real budget left, so reserve that was not needed is released
// to the foreign pulls as the cycle goes on.
export const RESERVE_FACTOR = 1.0;

/** The slice of the quota headers the budget needs (see Usage in fantastic.client.ts). */
export interface Quota {
  jobsRemaining: number | null;
  jobsLimit: number | null;
  nextBillingDate: string | null;
}

/** Fantastic's timestamps are UTC, often with no zone; without the Z, JS reads them as local time. */
export function parseUtc(s?: string | null): Date | null {
  if (!s) return null;
  const iso = /^\d{4}-\d\d-\d\d$/.test(s) ? `${s}T00:00:00Z` : s;
  const d = new Date(/(Z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso : `${iso}Z`);
  return isNaN(d.getTime()) ? null : d;
}

/** The format their date filters take: 2026-12-01T00:00:00 (UTC, no zone). */
export const apiDate = (d: Date) => d.toISOString().slice(0, 19);

// Same day of the month, n months away; the 31st lands on the month's last day.
function addMonths(d: Date, n: number): Date {
  const r = new Date(d);
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(
    Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0),
  ).getUTCDate();
  r.setUTCDate(Math.min(d.getUTCDate(), last));
  return r;
}

/**
 * When the billing cycle we are in began: the next billing date minus one month.
 * A billing date already behind us means the cycle rolled over since the last response,
 * so the cycle began on that date. Unknown = the first day of this UTC month.
 */
export function cycleStart(nextBilling: Date | null, now: Date): Date {
  if (!nextBilling)
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if (nextBilling > now) return addMonths(nextBilling, -1);
  let start = nextBilling;
  while (addMonths(start, 1) <= now) start = addMonths(start, 1);
  return start;
}
export const cycleEnd = (nextBilling: Date | null, now: Date) =>
  nextBilling && nextBilling > now
    ? nextBilling
    : addMonths(cycleStart(nextBilling, now), 1);

/**
 * Jobs we may still buy this cycle. Two counts of "used", the worse one wins:
 * Fantastic's own headers and our own sum of rows fetched since the cycle began.
 * Headers from a cycle that has ended say nothing about this one and are ignored.
 */
export function budgetLeft(a: {
  cap: number;
  margin: number;
  fetchedThisCycle: number;
  quota: Quota | null;
  now: Date;
}): number {
  const billing = parseUtc(a.quota?.nextBillingDate);
  const fresh = a.quota && !(billing && billing <= a.now) ? a.quota : null;
  const remaining = fresh?.jobsRemaining ?? null;
  const usedByHeaders =
    remaining !== null && fresh?.jobsLimit != null
      ? fresh.jobsLimit - remaining
      : 0;
  const used = Math.max(a.fetchedThisCycle, usedByHeaders);
  const left = Math.min(a.cap - used, remaining ?? Infinity) - a.margin;
  return Math.max(0, Math.floor(left));
}

/** The smallest time_frame whose window still holds everything from `gapMs` ago until now. */
export function timeFrameFor(gapMs: number): '24h' | '7d' | '6m' {
  if (gapMs <= DAY) return '24h';
  return gapMs <= 7 * DAY ? '7d' : '6m';
}

// The expired '1d' list is the whole previous UTC day and is rebuilt at 01:00 UTC,
// so a "list day" runs from 01:00 to 01:00.
const listDay = (d: Date) => Math.floor((d.getTime() - HOUR) / DAY);

/** The expired time_frame that covers everything since the last successful run. */
export function expiredFrameFor(
  lastDone: Date | null,
  now: Date,
): '1d' | '1m' | '6m' {
  if (!lastDone) return '1m';
  const missed = listDay(now) - listDay(lastDone);
  if (missed <= 1) return '1d';
  return missed <= 30 ? '1m' : '6m'; // '1m' is the last 31 days
}

/**
 * Where tonight's read stops: the start of this hour minus two hours. Fantastic shows a
 * job about an hour after its date_created (enrichment), so anything younger may not be
 * visible yet; it is read tomorrow instead of being missed.
 */
export const windowEnd = (now: Date) =>
  new Date(Math.floor(now.getTime() / HOUR) * HOUR - 2 * HOUR);

/** Nightly runs left in the cycle, tonight included. */
export const nightsLeft = (now: Date, end: Date) =>
  Math.max(1, Math.ceil((end.getTime() - now.getTime()) / DAY));

// What the guaranteed pulls still need for the rest of the cycle.
const reserveFor = (guaranteedMonthly: number, nights: number) =>
  (guaranteedMonthly / 30) * nights * RESERVE_FACTOR;

/**
 * What the leftover (foreign) pulls may take tonight, all together: the budget left, minus
 * what the guaranteed pulls still need this cycle, spread over the nights left.
 * Nothing at all while a guaranteed backfill is unfinished: it needs the quota first.
 */
export function leftoverAllowance(a: {
  budget: number;
  guaranteedMonthly: number; // sum of `monthly` over the enabled guaranteed pulls
  nights: number;
  backfillsDone: boolean;
}): number {
  if (!a.backfillsDone) return 0;
  const reserve = reserveFor(a.guaranteedMonthly, a.nights);
  return Math.max(0, Math.floor((a.budget - reserve) / a.nights));
}

/**
 * The one-time backfill of the leftover pulls, run once every guaranteed backfill is done:
 * the budget left minus the same reserve, all at once (not spread over the nights).
 */
export const leftoverBackfillAllowance = (a: {
  budget: number;
  guaranteedMonthly: number;
  nights: number;
}) =>
  Math.max(0, Math.floor(a.budget - reserveFor(a.guaranteedMonthly, a.nights)));

/**
 * One leftover pull's share: an equal split of what is left among the pulls still to run.
 * Walked in array order, so what a pull does not use passes down to the next ones.
 */
export const shareOf = (allowanceLeft: number, pullsLeft: number) =>
  pullsLeft > 0 ? Math.max(0, Math.floor(allowanceLeft / pullsLeft)) : 0;
