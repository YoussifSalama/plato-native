// 2026-12-04 audit, batch 2: places read wrong, so valid jobs were dropped.
import { resolveCountry } from './countries';
import { fitsSearch } from './discovery-run.helpers';
import { matchesQuery } from './adapters/public-boards.adapter';

describe('resolveCountry', () => {
  it.each([
    ['Berlin, DE', 'DE'],
    ['Amsterdam, NL', 'NL'],
    ['Bengaluru, KA, IN', 'IN'],
    ['Tel Aviv, IL', 'IL'],
    ['Cambridge, MA', 'US'],
    ['Atlanta, GA', 'US'],
    ['Indianapolis, IN', 'US'],
    ['Seattle, WA, US', 'US'],
    ['Toronto, ON', 'CA'],
    ['Jeddah', 'SA'],
    ['Doha', 'QA'],
    ['Kuwait City', 'KW'],
    ['Abu Dhabi Emirate', 'AE'],
    ['Riyadh Province', 'SA'],
    ['Giza Governorate', 'EG'],
    ['Greater Cairo Area', 'EG'],
    ['Nasr City', 'EG'],
  ])('%s → %s', (where, code) => {
    expect(resolveCountry(where)).toBe(code);
  });
});

describe('fitsSearch places', () => {
  const job = (location: string, remote_type = 'ONSITE') => ({
    title: 'Accountant',
    location,
    remote_type: remote_type as 'ONSITE',
    description: null,
  });
  it('a multi-place posting fits when any place is a target', () => {
    const q = { remoteTypes: ['onsite' as const], countries: ['US'] };
    expect(fitsSearch(job('New York, NY; London, UK'), q)).toBe(true);
    expect(fitsSearch(job('Berlin, DE; London, UK'), q)).toBe(false);
  });
  it('a remote job in a Gulf city is placed, not dropped as unknown', () => {
    const q = { remoteTypes: ['remote' as const], countries: ['SA'] };
    expect(fitsSearch(job('Jeddah Region', 'REMOTE'), q)).toBe(true);
    expect(fitsSearch(job('Work from home', 'REMOTE'), q)).toBe(true);
  });
});

describe('public boards with chosen countries', () => {
  it('a Cairo seeker searching Egypt + UAE keeps a Dubai job', () => {
    const query = {
      titles: ['Accountant'],
      locations: ['Cairo, Egypt'],
      countries: ['EG', 'AE'],
      remoteTypes: ['onsite'],
      willingToRelocate: false,
    } as never;
    const job = {
      title: 'Senior Accountant',
      location: 'Dubai, United Arab Emirates',
      remote_type: 'ONSITE',
    } as never;
    expect(matchesQuery(job, query)).toBe(true);
  });
});
