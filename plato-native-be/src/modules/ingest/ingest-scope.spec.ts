import {
  anyOf,
  COUNTRIES,
  monthlyJobCap,
  onlyIn,
  PULLS,
  requestParams,
} from './ingest-scope';

const pull = (key: string, feed: 'ATS' | 'JB') =>
  PULLS.find((p) => p.key === key && p.feed === feed)!;
// 'A & !(B | C)' → what it takes and what it leaves out, as plain names.
const names = (s: string) =>
  s
    .replace(/[()'!]/g, '')
    .split(' | ')
    .map((n) => n.trim());
const split = (advanced: string) => {
  const [include, exclude] = advanced.split(' & ');
  return { include: names(include), exclude: names(exclude) };
};

// Owner, 23 Dec 2026: three countries, every kind of job: Egypt, Saudi Arabia, the UAE.
describe('ingest scope', () => {
  it('anyOf builds the OR string', () => {
    expect(anyOf(['Egypt'])).toBe('"Egypt"');
    expect(anyOf(['Saudi Arabia', 'Qatar'])).toBe('"Saudi Arabia" OR "Qatar"');
  });

  it('onlyIn builds the Boolean string, quoting names with a space', () => {
    expect(onlyIn(['Saudi Arabia'], ['Egypt'])).toBe("'Saudi Arabia' & !Egypt");
    expect(onlyIn(['United Arab Emirates'], ['Egypt', 'Saudi Arabia'])).toBe(
      "'United Arab Emirates' & !(Egypt | 'Saudi Arabia')",
    );
  });

  it('pulls Egypt, then Saudi Arabia, then the UAE, on both feeds, all enabled', () => {
    expect(COUNTRIES).toEqual([
      'Egypt',
      'Saudi Arabia',
      'United Arab Emirates',
    ]);
    expect(PULLS.map((p) => `${p.key} ${p.feed}`)).toEqual([
      'egypt JB',
      'egypt ATS',
      'saudi-arabia ATS',
      'saudi-arabia JB',
      'united-arab-emirates ATS',
      'united-arab-emirates JB',
    ]);
    for (const p of PULLS) expect(p.enabled).toBe(true);
  });

  it('takes every kind of job: no work-arrangement filter, no remote-only pull', () => {
    for (const p of PULLS) {
      expect(p.params.ai_work_arrangement).toBeUndefined();
      expect(p.params.has_no_location).toBeUndefined();
    }
  });

  it('no job can match two pulls', () => {
    for (const feed of ['ATS', 'JB'] as const) {
      const taken: string[] = ['Egypt'];
      for (const p of PULLS.filter((p) => p.feed === feed)) {
        if (p.key === 'egypt') {
          expect(p.params).toEqual({ location: '"Egypt"' });
          continue;
        }
        expect(p.params.location).toBeUndefined(); // advanced would win anyway; send one
        const { include, exclude } = split(p.params.location_advanced);
        expect(exclude).toEqual(taken); // every earlier country
        for (const c of include) expect(taken).not.toContain(c);
        taken.push(...include);
      }
      expect(taken).toEqual(COUNTRIES);
    }
  });

  it('Egypt is guaranteed; Saudi Arabia and the UAE share what is left', () => {
    for (const p of PULLS) expect(p.leftover === true).toBe(p.key !== 'egypt');
  });

  it('carries the measured monthly counts and the caps', () => {
    const row = (key: string, feed: 'ATS' | 'JB') => {
      const p = pull(key, feed);
      return [p.monthly, p.nightlyCap];
    };
    expect(row('egypt', 'JB')).toEqual([18_953, 1300]);
    expect(row('egypt', 'ATS')).toEqual([4_384, 300]);
    expect(row('saudi-arabia', 'ATS')).toEqual([5_929, 396]);
    expect(row('united-arab-emirates', 'JB')).toEqual([35_111, 2341]);
    for (const p of PULLS.filter((p) => p.leftover))
      expect(p.nightlyCap).toBe(Math.ceil((p.monthly / 30) * 2));
    expect(PULLS.reduce((n, p) => n + p.monthly, 0)).toBe(91_105);
  });

  it('requestParams for an ATS pull, without and with a cursor', () => {
    const first = requestParams(pull('egypt', 'ATS'), { timeFrame: '24h' });
    expect(first).toEqual({
      location: '"Egypt"',
      time_frame: '24h',
      limit: '1000',
      description_format: 'html',
      include_basic_organization_details: 'true',
    });
    expect(
      requestParams(pull('egypt', 'ATS'), { timeFrame: '6m', cursor: '987' }),
    ).toEqual({ ...first, time_frame: '6m', cursor: '987' });
  });

  it('requestParams for a JB pull, without and with a cursor', () => {
    const p = pull('saudi-arabia', 'JB');
    const first = requestParams(p, { timeFrame: '24h' });
    expect(first).toEqual({
      location_advanced: "'Saudi Arabia' & !Egypt",
      time_frame: '24h',
      limit: '1000',
      description_format: 'html',
      source: 'linkedin',
      exclude_ats_duplicate: 'true',
    });
    expect(requestParams(p, { timeFrame: '24h', cursor: '5' })).toEqual({
      ...first,
      cursor: '5',
    });
  });

  it('requestParams leaves the pull untouched', () => {
    const p = pull('egypt', 'JB');
    const before = JSON.stringify(p);
    requestParams(p, { timeFrame: '24h', cursor: '1' });
    expect(JSON.stringify(p)).toBe(before);
  });

  it('monthlyJobCap reads the env, 100,000 by default, and "0" means 0', () => {
    delete process.env.FANTASTIC_MONTHLY_JOB_CAP;
    expect(monthlyJobCap()).toBe(100_000);
    process.env.FANTASTIC_MONTHLY_JOB_CAP = '50000';
    expect(monthlyJobCap()).toBe(50_000);
    process.env.FANTASTIC_MONTHLY_JOB_CAP = '0';
    expect(monthlyJobCap()).toBe(0);
    for (const v of ['', ' ', 'abc', '-5']) {
      process.env.FANTASTIC_MONTHLY_JOB_CAP = v;
      expect(monthlyJobCap()).toBe(100_000);
    }
    delete process.env.FANTASTIC_MONTHLY_JOB_CAP;
  });

  it('every pull backfills all of 6m (none is limited to recent days)', () => {
    for (const p of PULLS) expect(p.backfillDays).toBeUndefined();
  });
});
