import { DiscoveryService } from './discovery.service';

// Newest first: by posted day (else stored day), newest day first; one day's jobs keep the best-fit order.
it('newestPage sorts by posted day and keeps fit order within a day', async () => {
  const d = (s: string) => new Date(s);
  // Best-fit order, as sortOrder('best') returns it.
  const all = [
    {
      id: 'a',
      job: {
        posted_at: d('2026-12-01T09:00Z'),
        created_at: d('2026-12-13T00:00Z'),
      },
    },
    {
      id: 'b',
      job: {
        posted_at: d('2026-12-10T08:00Z'),
        created_at: d('2026-12-13T00:00Z'),
      },
    },
    { id: 'c', job: { posted_at: null, created_at: d('2026-12-13T05:00Z') } },
    {
      id: 'd',
      job: {
        posted_at: d('2026-12-10T20:00Z'),
        created_at: d('2026-12-13T00:00Z'),
      },
    },
  ];
  const findMany = jest
    .fn()
    .mockResolvedValueOnce(all)
    .mockImplementationOnce(({ where }: { where: { id: { in: string[] } } }) =>
      Promise.resolve(where.id.in.map((id) => ({ id })).reverse()),
    );
  const self = { prisma: { jobSeekerJobMatch: { findMany } } };
  const page = (
    DiscoveryService.prototype as unknown as {
      newestPage: (...a: unknown[]) => Promise<[{ id: string }[], number]>;
    }
  ).newestPage;
  const [rows, total] = (await page.call(self, {}, {}, 0, 3)) as [
    { id: string }[],
    number,
  ];
  expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'd']);
  expect(total).toBe(4);
});
