// 2026-12-04 audit, batch 1: valid jobs that vanished from results.
import { settledFlat, searchMiss } from './discovery-run.helpers';
import { listingGone } from './job-freshness.service';

describe('employment kinds', () => {
  const q = { remoteTypes: [], countries: [], jobTypes: ['full_time'] };
  const job = (title: string, job_type: string | null = null) => ({
    title,
    job_type,
    location: null,
    remote_type: 'UNKNOWN' as const,
    description: null,
  });
  it('"Internal Auditor" is not an internship', () => {
    expect(searchMiss(job('Internal Auditor'), q)).toBeNull();
    expect(searchMiss(job('International Sales Executive'), q)).toBeNull();
    expect(searchMiss(job('Marketing Intern'), q)).toBe('employment');
  });
  it('a posting that states several kinds fits any of them', () => {
    expect(searchMiss(job('Accountant', 'Full-time, Part-time'), q)).toBeNull();
    expect(searchMiss(job('Accountant', 'Part-time'), q)).toBe('employment');
  });
});

describe('settledFlat', () => {
  it('keeps the calls that worked when one fails', async () => {
    await expect(
      settledFlat([Promise.resolve([1]), Promise.reject(new Error('429'))]),
    ).resolves.toEqual([1]);
  });
  it('fails only when every call failed', async () => {
    await expect(
      settledFlat([Promise.reject(new Error('429'))]),
    ).rejects.toThrow('429');
  });
});

describe('closed-page words', () => {
  it('an open page that mentions agencies is not closed', () => {
    expect(
      listingGone(
        200,
        'Apply now. We are not accepting applications from agencies.',
      ),
    ).toBe(false);
    expect(
      listingGone(200, 'This job is no longer accepting applications'),
    ).toBe(true);
  });
});
