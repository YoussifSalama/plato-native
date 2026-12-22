/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- private method */
import { DiscoveryService, sortOrder } from './discovery.service';

// The Jobs page filters on the engine's own results: match % at least N, and only jobs the searched role's
// name found (rows from before found_rank existed have no key and count as found by name).
it('matchWhere turns minFit and roleOnly into match conditions', () => {
  const self = Object.create(DiscoveryService.prototype);
  const where = self.matchWhere(
    's1',
    { tab: 'discover', minFit: 70, roleOnly: true },
    false,
  );
  expect(where.fit_score).toEqual({ gte: 70 });
  expect(where.NOT).toEqual([{ found_rank: { gt: 0 } }]);
  const plain = self.matchWhere('s1', { tab: 'discover' }, false);
  expect(plain.fit_score).toBeUndefined();
  expect(plain.NOT).toBeUndefined();
});

it("sort 'best' ranks by match % alone; 'role' puts the searched role first", () => {
  expect(sortOrder('best')[0]).toEqual({ fit_score: 'desc' });
  expect(sortOrder('role')[0]).toEqual({ found_rank: 'asc' });
  expect(sortOrder('role')[1]).toEqual({ fit_score: 'desc' });
});
