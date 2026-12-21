/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- mocked Prisma */
import { DiscoveryService, sortOrder } from './discovery.service';
import { postedDay, postedDayIfDated } from './posted-day';

type Page = (...a: unknown[]) => Promise<[{ id: string }[], number]>;
const newestPage = (
  DiscoveryService.prototype as unknown as { newestPage: Page }
).newestPage;

// Newest first is one database page and one count (it used to read every match and sort them in memory):
// by the stored posted day, newest first; inside one day the best-fit order (which ends on id, so pages never overlap).
it('newestPage pages in the database by posted day, then best fit', async () => {
  const findMany = jest.fn().mockResolvedValue([{ id: 'c' }, { id: 'b' }]);
  const count = jest.fn().mockResolvedValue(4);
  const self = { prisma: { jobSeekerJobMatch: { findMany, count } } };
  const where = { job_seeker_id: 's1', shortlisted: true };
  const include = { job: true };

  const [rows, total] = await newestPage.call(self, where, include, 6, 3);

  expect(rows.map((r) => r.id)).toEqual(['c', 'b']);
  expect(total).toBe(4);
  expect(findMany).toHaveBeenCalledTimes(1);
  expect(findMany).toHaveBeenCalledWith({
    where,
    include,
    orderBy: [{ job: { posted_day: 'desc' } }, ...sortOrder('best')],
    skip: 6,
    take: 3,
  });
  expect(count).toHaveBeenCalledWith({ where });
});

// The default list order: the job asked for before near ones, then match %, newest as the tie-break, id last.
it('best sorts by how it was found, then match %, then newest posted day', () => {
  const o = sortOrder('best');
  expect(o[0]).toEqual({ found_rank: 'asc' });
  expect(o[1]).toEqual({ fit_score: 'desc' });
  expect(o[2]).toEqual({ job: { posted_day: 'desc' } });
  expect(o[o.length - 1]).toEqual({ id: 'desc' });
});

// The stored key is the old in-memory one: the UTC day of posted_at, else of when the job was stored.
describe('postedDay', () => {
  const d = (s: string) => new Date(s);
  it('is the UTC day of the posted date', () => {
    expect(postedDay(d('2026-12-10T23:59:59Z'))).toBe(
      postedDay(d('2026-12-10T00:00:00Z')),
    );
    expect(postedDay(d('2026-12-11T00:00:00Z'))).toBe(
      postedDay(d('2026-12-10T08:00:00Z')) + 1,
    );
    expect(postedDay(d('1970-01-02T05:00:00Z'))).toBe(1);
  });
  it('falls back to the stored day without a posted date', () => {
    expect(postedDay(null, d('2026-12-13T05:00:00Z'))).toBe(
      postedDay(d('2026-12-13T00:00:00Z')),
    );
  });
  it('leaves an update alone when the source gives no date', () => {
    expect(postedDayIfDated(null)).toBeUndefined();
    expect(postedDayIfDated(undefined)).toBeUndefined();
    expect(postedDayIfDated(d('2026-12-10T08:00:00Z'))).toBe(
      postedDay(d('2026-12-10T08:00:00Z')),
    );
  });
});
