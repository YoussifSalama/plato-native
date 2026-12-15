import {
  boardJobTypesOf,
  boardLevelOf,
  boardStyleOf,
  boardWhere,
  keepJob,
  levelWhere,
  placeWhere,
  type ListJob,
} from './job-list.filters';

const job = (over: Partial<ListJob> = {}): ListJob => ({
  title: 'Business Development Associate',
  job_type: 'Full-time',
  location: 'Cairo, Egypt',
  remote_type: 'ONSITE',
  easy_apply: false,
  ...over,
});

describe('board level buckets', () => {
  it('reads the title first', () => {
    expect(boardLevelOf({ title: 'Director of Sales' })).toBe('director');
    expect(boardLevelOf({ title: 'Head of Partnerships' })).toBe('director');
    expect(boardLevelOf({ title: 'VP of Sales' })).toBe('director');
    expect(boardLevelOf({ title: 'VPN Engineer' })).toBe('mid');
    expect(boardLevelOf({ title: 'Partnerships Manager' })).toBe('lead');
    expect(boardLevelOf({ title: 'Senior Accountant' })).toBe('senior');
    expect(boardLevelOf({ title: 'Junior Designer' })).toBe('entry');
    expect(boardLevelOf({ title: 'Marketing Intern' })).toBe('entry');
    expect(boardLevelOf({ title: 'Internal Auditor' })).toBe('mid');
    expect(boardLevelOf({ title: 'Sales Executive' })).toBe('mid');
  });
  it("takes the index's years band when the title says nothing", () => {
    expect(boardLevelOf({ title: 'Analyst', experience_level: '0-2' })).toBe(
      'entry',
    );
    expect(boardLevelOf({ title: 'Analyst', experience_level: '2-5' })).toBe(
      'mid',
    );
    expect(boardLevelOf({ title: 'Analyst', experience_level: '5-10' })).toBe(
      'senior',
    );
    expect(boardLevelOf({ title: 'Analyst', experience_level: '10+' })).toBe(
      'senior',
    );
    // The title's word wins over the band.
    expect(
      boardLevelOf({ title: 'Junior Analyst', experience_level: '5-10' }),
    ).toBe('entry');
  });
});

describe('work style and job type', () => {
  it('reads remote_type (the index maps work_arrangement into it)', () => {
    expect(boardStyleOf({ remote_type: 'HYBRID' })).toBe('HYBRID');
    expect(boardStyleOf({ remote_type: 'UNKNOWN' })).toBeNull();
  });
  it('finds freelance and the usual kinds', () => {
    expect(
      boardJobTypesOf({ title: 'Writer', job_type: 'Freelance, Part-time' }),
    ).toEqual(expect.arrayContaining(['freelance', 'part']));
    expect(
      boardJobTypesOf({
        title: 'Dev',
        job_type: 'CONTRACTOR',
        employment_types: ['CONTRACTOR', 'FULL_TIME'],
      }),
    ).toEqual(['full', 'contract']);
    expect(
      boardJobTypesOf({
        title: 'Finance Intern',
        job_type: 'FULL_TIME',
        employment_types: ['FULL_TIME'],
      }),
    ).toEqual(['intern']);
  });
});

describe('keepJob', () => {
  it('ORs inside a group and ANDs across groups', () => {
    const j = job({ remote_type: 'HYBRID' });
    expect(keepJob(j, { styles: ['REMOTE', 'HYBRID'] })).toBe(true);
    expect(keepJob(j, { styles: ['REMOTE'] })).toBe(false);
    expect(keepJob(j, { places: ['Riyadh', 'Cairo'], levels: ['mid'] })).toBe(
      true,
    );
    expect(keepJob(j, { places: ['Cairo'], levels: ['senior'] })).toBe(false);
    expect(keepJob(j, { jobTypes: ['part', 'full'] })).toBe(true);
  });
  it('keeps easy apply only when asked', () => {
    expect(keepJob(job(), { easyApply: true })).toBe(false);
    expect(keepJob(job({ easy_apply: true }), { easyApply: true })).toBe(true);
  });
  it('matches a place by city list and by country', () => {
    expect(
      keepJob(job({ location: null, cities: ['Dubai'] }), {
        places: ['dubai'],
      }),
    ).toBe(true);
    expect(
      keepJob(
        job({ location: 'Riyadh, Saudi Arabia', country_codes: ['SA', 'EG'] }),
        {
          places: ['Egypt'],
        },
      ),
    ).toBe(true);
  });
});

describe('boardWhere (database conditions)', () => {
  it('adds nothing when no board filter is set', () => {
    expect(boardWhere({})).toEqual([]);
    expect(boardWhere({ places: [], levels: [] })).toEqual([]);
  });
  it('one condition per group, values ORed inside it', () => {
    const w = boardWhere({
      styles: ['REMOTE', 'HYBRID'],
      levels: ['lead', 'director'],
      jobTypes: ['full'],
      easyApply: true,
    });
    expect(w).toContainEqual({ easy_apply: true });
    expect(w).toContainEqual({ remote_type: { in: ['REMOTE', 'HYBRID'] } });
    expect(w).toContainEqual({
      OR: [levelWhere('lead'), levelWhere('director')],
    });
    expect(w).toHaveLength(4);
  });
  it('a country place also matches country_codes', () => {
    expect(JSON.stringify(placeWhere('Egypt'))).toContain(
      '"country_codes":{"has":"EG"}',
    );
    expect(JSON.stringify(placeWhere('Cairo'))).not.toContain('country_codes');
  });
  it('the senior level takes the 5-10 and 10+ bands for titles that say nothing', () => {
    expect(JSON.stringify(levelWhere('senior'))).toContain(
      '"experience_level":{"in":["5-10","10+"]}',
    );
  });
});
