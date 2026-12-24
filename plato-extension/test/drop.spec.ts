import { describe, expect, it } from 'vitest';
import { dropOne } from '../src/panel/drop';

describe('Skip on a job this panel does not hold', () => {
  it('says skipped only when the server let it go', async () => {
    const ids: string[][] = [];
    const api = (dropped: number) => ({ dropFromQueue: async (i: string[]) => (ids.push(i), { dropped }) });
    expect(await dropOne(api(1), 'i1')).toBe(true);
    expect(await dropOne(api(0), 'i2')).toBe(false); // armed in another browser: refused, nothing to claim
    expect(ids).toEqual([['i1'], ['i2']]);
  });
});
