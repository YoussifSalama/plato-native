/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- private method */
import { DiscoveryService } from './discovery.service';

// The Jobs page filters on the engine's own results: match % at least N, and only jobs the searched role's
// name found (rows from before found_rank existed have no key and count as found by name).
it('matchWhere turns minFit and roleOnly into match conditions', () => {
  const self = Object.create(DiscoveryService.prototype) as any;
  const where = self.matchWhere('s1', { tab: 'discover', minFit: 70, roleOnly: true }, false);
  expect(where.fit_score).toEqual({ gte: 70 });
  expect(where.NOT).toEqual([{ found_rank: { gt: 0 } }]);
  const plain = self.matchWhere('s1', { tab: 'discover' }, false);
  expect(plain.fit_score).toBeUndefined();
  expect(plain.NOT).toBeUndefined();
});
