import { pickRun, tableCost } from './apify-cost-check.service';

jest.mock('apify-client', () => ({ ApifyClient: jest.fn() }));
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));

const LI = 'curious_coder~linkedin-jobs-scraper';
const at = new Date('2026-11-20T10:00:00Z');
const run = (id: string, secsBefore: number, items?: number, actor = LI) => ({
  id,
  actor,
  finishedAt: at.getTime() - secsBefore * 1000,
  usd: 0.025,
  datasetId: `d-${id}`,
  items,
});
const row = (meta: Record<string, unknown>, model = LI) => ({
  model,
  created_at: at,
  meta,
});

describe('pickRun: which Apify run a cost row belongs to', () => {
  it('a row that names its run gets that run', () => {
    const runs = [run('a', 5, 10), run('b', 400, 10)];
    expect(pickRun(row({ apify_run: 'b' }), runs, new Set())?.id).toBe('b');
  });

  it('same actor, ended shortly before the row, same job count; the closest wins', () => {
    const runs = [
      run('far', 100, 10),
      run('near', 8, 10),
      run('other-count', 2, 25),
      run('other-actor', 1, 10, 'goat255~bayt-scraper'),
      run('too-old', 400, 10),
      run('after', -60, 10),
    ];
    expect(pickRun(row({ results: 10 }), runs, new Set())?.id).toBe('near');
  });

  it('each run is used once: two rows from parallel runs get one each', () => {
    const runs = [run('a', 4, 10), run('b', 9, 10)];
    const used = new Set<string>();
    const first = pickRun(row({ results: 10 }), runs, used)!;
    used.add(first.id);
    const second = pickRun(row({ results: 10 }), runs, used)!;
    expect([first.id, second.id]).toEqual(['a', 'b']);
    used.add(second.id);
    expect(pickRun(row({ results: 10 }), runs, used)).toBeUndefined();
  });

  it('no run in the window: none', () => {
    expect(
      pickRun(row({ results: 10 }), [run('old', 600, 10)], new Set()),
    ).toBeUndefined();
  });
});

describe('tableCost: the price table, for runs Apify no longer keeps', () => {
  it('start fee + price per job; unknown actor = null', () => {
    expect(tableCost(LI, 25)).toBeCloseTo(0.00005 + 25 * 0.001, 6);
    expect(
      tableCost('fantastic-jobs~career-site-job-listing-api', 26),
    ).toBeCloseTo(0.0001 + 26 * 0.012, 6);
    expect(tableCost('someone~unknown', 10)).toBeNull();
    expect(tableCost(null, 10)).toBeNull();
  });
});
