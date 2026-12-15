/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- mocked Prisma */
import { DiscoveryService } from './discovery.service';

// The search's number in the Jobs sidebar is the total its list opens with: the Discover rules plus, as the
// list and Home open, only jobs that take applicants from the seeker's country (it used to skip that rule).
it('openMatchCounts leaves out jobs closed to the seeker country, like the list', async () => {
  const usOnly = {
    id: 'job-us',
    title: 'Backend Developer',
    description: '',
    location: 'Remote',
    remote_type: 'REMOTE',
    country_codes: ['US'],
    remote_locations: ['United States'],
    location_requirements: ['United States'],
  };
  const open = {
    ...usOnly,
    id: 'job-eg',
    remote_locations: ['Egypt'],
    location_requirements: ['Egypt'],
  };
  const count = jest.fn().mockResolvedValue(1);
  const self = Object.assign(Object.create(DiscoveryService.prototype), {
    prisma: {
      jobSeeker: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ location: { country: 'Egypt' } }),
      },
      discoveryRun: { findMany: jest.fn().mockResolvedValue([{ id: 'r1' }]) },
      jobSeekerJobMatch: {
        findMany: jest.fn().mockResolvedValue([{ job: usOnly }, { job: open }]),
        count,
      },
    },
    referenceScore: jest.fn().mockResolvedValue(null),
  }) as DiscoveryService;

  const counts = await self.openMatchCounts('s1', ['t1']);

  expect(counts.get('t1')).toBe(1);
  const where = count.mock.calls[0][0].where;
  expect(where.job.id).toEqual({ notIn: ['job-us'] });
  expect(where.shortlisted).toBe(true);
  expect(where.hidden).toBe(false);
});
