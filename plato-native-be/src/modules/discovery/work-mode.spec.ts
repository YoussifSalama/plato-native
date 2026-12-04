import { workModeFromText, workModeOf } from './work-mode';
import { fitsSearch } from './discovery-run.helpers';

describe('workModeFromText', () => {
  it.each([
    [
      'This is a fully remote position open to candidates in the GCC.',
      'REMOTE',
    ],
    ['<p>Location: Remote</p><p>We are a remote-first company.</p>', 'REMOTE'],
    ['You will work from home with flexible hours.', 'REMOTE'],
    ['Senior ERP Consultant (Remote)', 'REMOTE'],
    ['Hybrid working: 3 days a week in the office in Dubai.', 'HYBRID'],
    ['Work model: Hybrid', 'HYBRID'],
    ['2 days in office, the rest from home', 'HYBRID'],
    ['This is an on-site role at our Riyadh headquarters.', 'ONSITE'],
    ['Please note this is not a remote position.', 'ONSITE'],
    ['Workplace type: On-site', 'ONSITE'],
    ['Must be willing to work from the office in Doha.', 'ONSITE'],
  ])('%s → %s', (text, mode) => {
    expect(workModeFromText(text)).toBe(mode);
  });

  it.each([
    'Experience managing remote teams across time zones.',
    'Design hybrid cloud architectures on AWS and Azure.',
    'Support on-site visits to client warehouses when needed.',
    'Remote monitoring of IoT devices.',
    '',
  ])('says nothing for: %s', (text) => {
    expect(workModeFromText(text)).toBeNull();
  });

  it("never overrides the source's own field", () => {
    expect(
      workModeOf({ remote_type: 'ONSITE', description: 'fully remote' }),
    ).toBe('ONSITE');
    expect(
      workModeOf({ remote_type: 'UNKNOWN', description: 'fully remote' }),
    ).toBe('REMOTE');
  });

  // 2026-12-04: a remote-only search dropped every posting whose fields did not say remote.
  it('a remote search keeps a posting whose description says remote, drops one that says on-site', () => {
    const q = { remoteTypes: ['remote' as const], countries: ['AE'] };
    const job = (description: string) => ({
      title: 'ERP Consultant',
      location: 'Dubai, United Arab Emirates',
      remote_type: 'UNKNOWN' as const,
      description,
    });
    expect(fitsSearch(job('This is a fully remote role.'), q)).toBe(true);
    expect(fitsSearch(job('This is an on-site role in Dubai.'), q)).toBe(false);
  });
});
