import {
  anyOf,
  ARAB_COUNTRIES,
  FOREIGN_COUNTRIES,
  monthlyJobCap,
  onlyIn,
  PULLS,
  requestParams,
} from './ingest-scope';

const ARAB =
  "'Saudi Arabia' | 'United Arab Emirates' | Qatar | Kuwait | Oman | Bahrain";
const KEYS = [
  'egypt',
  'remote-anywhere',
  'arab-remote',
  'foreign-remote:germany',
  'foreign-remote:netherlands',
  'foreign-remote:united-kingdom',
  'foreign-remote:ireland',
  'foreign-remote:canada',
  'foreign-remote:united-states',
];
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

describe('ingest scope', () => {
  it('anyOf builds the OR string', () => {
    expect(anyOf(['Egypt'])).toBe('"Egypt"');
    expect(anyOf(['Saudi Arabia', 'Qatar'])).toBe('"Saudi Arabia" OR "Qatar"');
  });

  it('onlyIn builds the Boolean string, quoting names with a space', () => {
    expect(onlyIn(ARAB_COUNTRIES, ['Egypt'])).toBe(`(${ARAB}) & !Egypt`);
    expect(onlyIn(['United Kingdom'], ['Egypt', 'Saudi Arabia'])).toBe(
      "'United Kingdom' & !(Egypt | 'Saudi Arabia')",
    );
  });

  it('writes the tier 3-4 filters as the owner gave them', () => {
    expect(pull('arab-remote', 'JB').params.location_advanced).toBe(
      `(${ARAB}) & !Egypt`,
    );
    expect(pull('foreign-remote:germany', 'JB').params.location_advanced).toBe(
      `Germany & !(Egypt | ${ARAB})`,
    );
    expect(
      pull('foreign-remote:netherlands', 'ATS').params.location_advanced,
    ).toBe(`Netherlands & !(Egypt | ${ARAB} | Germany)`);
    expect(
      pull('foreign-remote:united-states', 'ATS').params.location_advanced,
    ).toBe(
      `'United States' & !(Egypt | ${ARAB} | Germany | Netherlands | 'United Kingdom' | Ireland | Canada)`,
    );
  });

  it('lists the pulls in priority order, JB before ATS in every key, all enabled', () => {
    expect(FOREIGN_COUNTRIES).toEqual([
      'Germany',
      'Netherlands',
      'United Kingdom',
      'Ireland',
      'Canada',
      'United States',
    ]);
    expect(PULLS.map((p) => `${p.key} ${p.feed}`)).toEqual(
      KEYS.flatMap((k) => [`${k} JB`, `${k} ATS`]),
    );
    for (const p of PULLS) expect(p.enabled).toBe(true);
  });

  it('no job can match two pulls', () => {
    for (const feed of ['ATS', 'JB'] as const) {
      const taken: string[] = ['Egypt']; // countries of the pulls so far
      for (const p of PULLS.filter((p) => p.feed === feed)) {
        if (p.key === 'egypt') {
          expect(p.params).toEqual({ location: '"Egypt"' });
        } else if (p.key === 'remote-anywhere') {
          // No location of any kind, so it cannot meet a country pull.
          expect(p.params).toEqual({
            has_no_location: 'true',
            ai_work_arrangement: 'Remote Solely,Remote OK',
          });
        } else {
          expect(p.params.location).toBeUndefined(); // advanced would win anyway; send one
          expect(p.params.has_no_location).toBeUndefined();
          expect(p.params.ai_work_arrangement).toBe('Remote Solely,Remote OK');
          const { include, exclude } = split(p.params.location_advanced);
          expect(exclude).toEqual(taken); // Egypt and every earlier country
          for (const c of include) expect(taken).not.toContain(c);
          taken.push(...include);
        }
      }
      expect(taken).toEqual(['Egypt', ...ARAB_COUNTRIES, ...FOREIGN_COUNTRIES]);
    }
  });

  it('leftover is true exactly on the foreign pulls', () => {
    for (const p of PULLS)
      expect(p.leftover === true).toBe(p.key.startsWith('foreign-remote:'));
    expect(PULLS.filter((p) => p.leftover)).toHaveLength(12);
  });

  it('carries the measured monthly counts and the caps', () => {
    const row = (key: string, feed: 'ATS' | 'JB') => {
      const p = pull(key, feed);
      return [p.monthly, p.nightlyCap];
    };
    expect(row('egypt', 'JB')).toEqual([19_065, 1300]);
    expect(row('egypt', 'ATS')).toEqual([4_134, 300]);
    expect(row('remote-anywhere', 'JB')).toEqual([1_042, 100]);
    expect(row('remote-anywhere', 'ATS')).toEqual([9_623, 650]);
    expect(row('arab-remote', 'JB')).toEqual([10_499, 700]);
    expect(row('arab-remote', 'ATS')).toEqual([987, 100]);
    expect(row('foreign-remote:germany', 'JB')).toEqual([38_725, 1000]);
    expect(row('foreign-remote:germany', 'ATS')).toEqual([8_397, 560]);
    expect(row('foreign-remote:ireland', 'ATS')).toEqual([1_409, 94]);
    expect(row('foreign-remote:united-states', 'ATS')).toEqual([122_536, 1000]);
    for (const p of PULLS.filter((p) => p.leftover))
      expect(p.nightlyCap).toBe(
        Math.min(1000, Math.ceil((p.monthly / 30) * 2)),
      );
    const guaranteed = PULLS.filter((p) => !p.leftover);
    expect(guaranteed.reduce((n, p) => n + p.monthly, 0)).toBe(45_350);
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
    const p = pull('arab-remote', 'JB');
    const first = requestParams(p, { timeFrame: '24h' });
    expect(first).toEqual({
      location_advanced: `(${ARAB}) & !Egypt`,
      ai_work_arrangement: 'Remote Solely,Remote OK',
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

  it('backfills only the last 31 days of remote-anywhere ATS; every other pull reads all of 6m', () => {
    for (const p of PULLS)
      expect(p.backfillDays).toBe(
        p.key === 'remote-anywhere' && p.feed === 'ATS' ? 31 : undefined,
      );
  });
});
