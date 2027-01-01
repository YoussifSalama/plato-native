import { expect, it } from 'vitest';
import { priceFor, saving } from './periods';

it('a longer period has its own whole price, and says what it saves', () => {
  const p = { priceUsd: 9, priceQuarterUsd: 24, priceYearUsd: null };
  expect([priceFor(p, 'month'), priceFor(p, 'quarter'), priceFor(p, 'year')]).toEqual([9, 24, null]);
  expect(saving(9, 24, 'quarter')).toBeCloseTo(0.111, 3);
  expect(saving(9, 30, 'quarter')).toBeLessThan(0);
  expect(saving(0, 24, 'quarter')).toBe(0);
});
