// 2026-12-04 audit, batch 3: level words, region sentences and title cleaning that hid valid jobs.
import { searchMiss } from './discovery-run.helpers';
import { cleanTitle } from './title-planner';
import { regionRestrictions } from '../apply/eligibility';

const job = (title: string, description: string | null = null) => ({
  title,
  description,
  location: null,
  remote_type: 'UNKNOWN' as const,
});
const base = { remoteTypes: [], countries: [] };

describe('level', () => {
  it.each([
    'Staff Accountant',
    'Account Manager',
    'Lead Generation Specialist',
    'Product Manager',
  ])('entry keeps %s', (t) => {
    expect(searchMiss(job(t), { ...base, level: 'entry' })).toBeNull();
  });
  it.each([
    'Senior Accountant',
    'Engineering Manager',
    'Tech Lead',
    'Director of Sales',
  ])('entry drops %s', (t) => {
    expect(searchMiss(job(t), { ...base, level: 'entry' })).toBe('level');
  });
  it('mid keeps "Art Director", drops "Director of Engineering"', () => {
    expect(
      searchMiss(job('Art Director'), { ...base, level: 'mid' }),
    ).toBeNull();
    expect(
      searchMiss(job('Director of Engineering'), { ...base, level: 'mid' }),
    ).toBe('level');
  });
});

describe('region restrictions', () => {
  it.each([
    'Candidates must have strong knowledge of US GAAP.',
    'You must be able to work overlapping with US hours.',
    'You should have experience working with clients in Europe.',
  ])('none in: %s', (text) => {
    expect(regionRestrictions(text)).toEqual([]);
  });
  it.each([
    'Candidates must be based in the United States.',
    'This role is open to candidates in Europe only.',
    'Applicants must be authorized to work in the US.',
  ])('restricted: %s', (text) => {
    expect(regionRestrictions(text).length).toBeGreaterThan(0);
  });
});

describe('cleanTitle', () => {
  it.each([
    ['Lead Generation Specialist', 'Lead Generation Specialist'],
    ['Senior Manager - Finance', 'Manager Finance'],
    ['Staff Accountant', 'Staff Accountant'],
    ['Sr. Full-Stack  Developer (Remote)', 'Full-Stack Developer'],
    ['Software Engineer - Remote', 'Software Engineer'],
    ['Accountant - Cairo, Egypt', 'Accountant'],
  ])('%s → %s', (raw, clean) => {
    expect(cleanTitle(raw)).toBe(clean);
  });
});
