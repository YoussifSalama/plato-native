import {
  DAY,
  HOUR,
  RESERVE_FACTOR,
  apiDate,
  budgetLeft,
  cycleEnd,
  cycleStart,
  expiredFrameFor,
  leftoverAllowance,
  leftoverBackfillAllowance,
  nightsLeft,
  parseUtc,
  shareOf,
  timeFrameFor,
  windowEnd,
} from './ingest-budget';

const utc = (s: string) => new Date(`${s}Z`);
const now = utc('2026-12-14T01:30:00');
const quota = (
  jobsRemaining: number | null,
  nextBillingDate = '2027-01-05',
) => ({
  jobsRemaining,
  jobsLimit: 100_000,
  nextBillingDate,
});

describe('budgetLeft', () => {
  const base = { cap: 100_000, margin: 3000, now };

  it('is the cap minus our own count minus the margin when there are no headers', () => {
    expect(budgetLeft({ ...base, fetchedThisCycle: 20_000, quota: null })).toBe(
      77_000,
    );
  });
  it('trusts the headers when they say more was used than we counted', () => {
    expect(
      budgetLeft({ ...base, fetchedThisCycle: 20_000, quota: quota(50_000) }),
    ).toBe(47_000);
  });
  it('trusts our own count when the headers lag behind it', () => {
    expect(
      budgetLeft({ ...base, fetchedThisCycle: 60_000, quota: quota(50_000) }),
    ).toBe(37_000);
  });
  it('never goes above what Fantastic says is left, whatever the cap', () => {
    expect(
      budgetLeft({
        ...base,
        cap: 500_000,
        fetchedThisCycle: 0,
        quota: quota(10_000),
      }),
    ).toBe(7000);
  });
  it('is 0, never negative, inside the margin or past the plan', () => {
    expect(
      budgetLeft({ ...base, fetchedThisCycle: 0, quota: quota(2500) }),
    ).toBe(0);
    expect(
      budgetLeft({ ...base, fetchedThisCycle: 0, quota: quota(-400) }),
    ).toBe(0);
    expect(budgetLeft({ ...base, fetchedThisCycle: 99_000, quota: null })).toBe(
      0,
    );
  });
  it('ignores headers from a cycle that has ended', () => {
    expect(
      budgetLeft({
        ...base,
        fetchedThisCycle: 1000,
        quota: quota(200, '2026-12-05'),
      }),
    ).toBe(96_000);
  });
});

describe('billing cycle', () => {
  it('starts one month before the next billing date', () => {
    expect(cycleStart(utc('2027-01-05T00:00:00'), now)).toEqual(
      utc('2026-12-05T00:00:00'),
    );
    expect(cycleEnd(utc('2027-01-05T00:00:00'), now)).toEqual(
      utc('2027-01-05T00:00:00'),
    );
  });
  it('keeps the month end when the day does not exist a month earlier', () => {
    expect(
      cycleStart(utc('2027-03-31T00:00:00'), utc('2027-03-10T00:00:00')),
    ).toEqual(utc('2027-02-28T00:00:00'));
  });
  it('starts on a billing date that already passed', () => {
    expect(cycleStart(utc('2026-12-05T00:00:00'), now)).toEqual(
      utc('2026-12-05T00:00:00'),
    );
    expect(cycleEnd(utc('2026-12-05T00:00:00'), now)).toEqual(
      utc('2027-01-05T00:00:00'),
    );
    expect(cycleStart(utc('2026-10-05T00:00:00'), now)).toEqual(
      utc('2026-12-05T00:00:00'),
    );
  });
  it('falls back to the first day of the UTC month', () => {
    expect(cycleStart(null, now)).toEqual(utc('2026-12-01T00:00:00'));
    expect(cycleEnd(null, now)).toEqual(utc('2027-01-01T00:00:00'));
  });
  it('counts the nights left, tonight included', () => {
    expect(nightsLeft(now, utc('2027-01-05T00:00:00'))).toBe(22);
    expect(nightsLeft(now, utc('2026-12-14T02:00:00'))).toBe(1);
    expect(nightsLeft(now, utc('2026-12-01T00:00:00'))).toBe(1);
  });
});

describe('time frames', () => {
  it('picks the smallest active window that covers the gap', () => {
    expect(timeFrameFor(3 * HOUR)).toBe('24h');
    expect(timeFrameFor(DAY)).toBe('24h');
    expect(timeFrameFor(DAY + 1)).toBe('7d');
    expect(timeFrameFor(7 * DAY)).toBe('7d');
    expect(timeFrameFor(7 * DAY + 1)).toBe('6m');
  });
  it('picks the expired list that covers every day since the last run', () => {
    expect(expiredFrameFor(null, now)).toBe('1m');
    expect(expiredFrameFor(utc('2026-12-13T01:30:00'), now)).toBe('1d');
    expect(expiredFrameFor(utc('2026-12-14T01:10:00'), now)).toBe('1d');
    // ran before yesterday's list was rebuilt at 01:00, so it read the day before's
    expect(expiredFrameFor(utc('2026-12-13T00:30:00'), now)).toBe('1m');
    expect(expiredFrameFor(utc('2026-12-11T01:30:00'), now)).toBe('1m');
    expect(expiredFrameFor(utc('2026-10-01T01:30:00'), now)).toBe('6m');
  });
  it('stops the nightly read two hours before the start of this hour', () => {
    expect(windowEnd(now)).toEqual(utc('2026-12-13T23:00:00'));
    expect(apiDate(windowEnd(now))).toBe('2026-12-13T23:00:00');
  });
  it('reads their zoneless timestamps as UTC', () => {
    expect(parseUtc('2027-01-05T10:00:00')).toEqual(utc('2027-01-05T10:00:00'));
    expect(parseUtc('2027-01-05')).toEqual(utc('2027-01-05T00:00:00'));
    expect(parseUtc('2027-01-05T10:00:00+02:00')).toEqual(
      utc('2027-01-05T08:00:00'),
    );
    expect(parseUtc('soon')).toBeNull();
    expect(parseUtc(null)).toBeNull();
  });
});

describe('leftover pulls', () => {
  it('reserves exactly what the guaranteed pulls still need (factor 1.0)', () => {
    expect(RESERVE_FACTOR).toBe(1);
    // reserve = 45,000 / 30 x 20 nights = 30,000; (60,000 - 30,000) / 20 = 1,500
    expect(
      leftoverAllowance({
        budget: 60_000,
        guaranteedMonthly: 45_000,
        nights: 20,
        backfillsDone: true,
      }),
    ).toBe(1500);
  });
  it('gives nothing when the budget does not cover the reserve', () => {
    expect(
      leftoverAllowance({
        budget: 25_000,
        guaranteedMonthly: 45_000,
        nights: 20,
        backfillsDone: true,
      }),
    ).toBe(0);
  });
  it('releases unused reserve as the cycle goes on', () => {
    // same budget, fewer nights left: the guaranteed pulls need less of it
    expect(
      leftoverAllowance({
        budget: 25_000,
        guaranteedMonthly: 45_000,
        nights: 10,
        backfillsDone: true,
      }),
    ).toBe(1000);
  });
  it('gives the one-time leftover backfill the budget minus the reserve, not spread over the nights', () => {
    // Month 1, day 1, after the guaranteed backfills (about 30,600 of the 97,000 spendable):
    // reserve = 45,350 / 30 x 31 nights = 46,861.67; 66,400 - 46,861.67 = 19,538
    const day1 = { budget: 66_400, guaranteedMonthly: 45_350 };
    expect(leftoverBackfillAllowance({ ...day1, nights: 31 })).toBe(19_538);
    expect(leftoverBackfillAllowance({ ...day1, nights: 30 })).toBe(21_050);
    expect(
      leftoverBackfillAllowance({
        budget: 10_000,
        guaranteedMonthly: 45_350,
        nights: 30,
      }),
    ).toBe(0);
  });
  it('gives nothing while a guaranteed backfill is not done', () => {
    expect(
      leftoverAllowance({
        budget: 90_000,
        guaranteedMonthly: 45_000,
        nights: 20,
        backfillsDone: false,
      }),
    ).toBe(0);
  });
  it('passes what a pull did not use down to the next ones', () => {
    // 900 for three pulls: the first uses 100 of its 300, the second all of its 400
    let left = 900;
    const first = shareOf(left, 3);
    left -= 100;
    const second = shareOf(left, 2);
    left -= second;
    const third = shareOf(left, 1);
    expect([first, second, third]).toEqual([300, 400, 400]);
    expect(shareOf(-5, 2)).toBe(0);
    expect(shareOf(10, 0)).toBe(0);
  });
});
