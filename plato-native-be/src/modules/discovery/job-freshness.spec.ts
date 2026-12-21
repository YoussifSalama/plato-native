import {
  canProbe,
  JobFreshnessService,
  listingGone,
  lostItsJob,
} from './job-freshness.service';

it('closed means gone or says so; blocked or errored means unknown', () => {
  expect(listingGone(404, '')).toBe(true);
  expect(listingGone(410, '')).toBe(true);
  expect(listingGone(200, 'Sorry, this position has been filled.')).toBe(true);
  expect(
    listingGone(200, 'The job you are looking for is no longer open'),
  ).toBe(true);
  // Lever's page for a posting taken down still answers 200 sometimes
  expect(listingGone(200, "Sorry, we couldn't find anything here")).toBe(true);
  expect(listingGone(200, 'Sorry, we couldn’t find anything here')).toBe(true);
  expect(listingGone(200, 'Apply now for Backend Engineer at Acme')).toBe(
    false,
  );
  // a block page must not close the job
  expect(listingGone(403, 'Access denied')).toBeNull();
  expect(listingGone(429, '')).toBeNull();
  expect(listingGone(500, '')).toBeNull();
});

it('a closed Greenhouse or Workable link lands on the company page without its job id', () => {
  const gh = 'https://boards.greenhouse.io/figma/jobs/123456';
  expect(lostItsJob(gh, 'https://www.figma.com/careers/')).toBe(true);
  expect(
    lostItsJob(gh, 'https://careers.figma.com/positions/123456/?gh_jid=123456'),
  ).toBe(false);
  const wk = 'https://apply.workable.com/acme/j/81B46579FE';
  expect(
    lostItsJob(wk, 'https://apply.workable.com/acme/?not_found=true'),
  ).toBe(true);
  expect(lostItsJob(wk, wk + '/')).toBe(false);
  // no id we know how to read: no claim
  expect(lostItsJob('https://acme.com/careers/x', 'https://acme.com/')).toBe(
    false,
  );
});

it('only sites that answer honestly are looked at', () => {
  expect(canProbe('https://jobs.ashbyhq.com/acme/1')).toBe(true);
  expect(canProbe('https://www.linkedin.com/jobs/view/1')).toBe(false);
  expect(canProbe('https://greenhouse.io.evil.test/jobs/1')).toBe(false);
  expect(canProbe('not a url')).toBe(false);
});

it('checkSeen: looks at the open, checkable, not-checked-today jobs of this seeker and stamps the closed ones', async () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const url = (n: number) => `https://jobs.lever.co/acme/${n}`;
  const job = (id: string, over = {}) => ({
    id,
    url: url(+id),
    apply_url: null,
    expired_at: null,
    checked_at: null,
    ...over,
  });
  const jobs = [
    job('1'), // taken down
    job('2'), // still open
    job('3', { expired_at: now }), // known closed: no request
    job('4', { checked_at: new Date(+now - 3_600_000) }), // looked at an hour ago
    job('5', { url: 'https://www.linkedin.com/jobs/view/5' }), // never polled
    job('6'), // the site blocks: no claim
  ];
  const update = jest.fn().mockResolvedValue({});
  const prisma = {
    jobSeekerJobMatch: {
      findMany: jest
        .fn()
        .mockResolvedValue(jobs.map((j) => ({ job_id: j.id }))),
    },
    job: { findMany: jest.fn().mockResolvedValue(jobs), update },
  };
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation((u) =>
    Promise.resolve(
      new Response('', {
        status: { [url(1)]: 404, [url(6)]: 403 }[u as string] ?? 200,
      }),
    ),
  );
  const r = await new JobFreshnessService(prisma as never).checkSeen(
    's1',
    jobs.map((j) => j.id),
    now,
  );
  expect(r.closed.sort()).toEqual(['1', '3']);
  expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
    url(1),
    url(2),
    url(6),
  ]);
  expect(update).toHaveBeenCalledWith({
    where: { id: '1' },
    data: { checked_at: now, expired_at: now },
  });
  expect(update).toHaveBeenCalledWith({
    where: { id: '6' },
    data: { checked_at: now },
  });
  fetchMock.mockRestore();
});

it('mayBeClosed: only old jobs nobody checks; an index row counts once the nightly closed list stops arriving', async () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const job = (id: string, over = {}) => ({
    id,
    url: `https://www.linkedin.com/jobs/view/${id}`,
    apply_url: null,
    posted_at: new Date(+now - 40 * 86_400_000),
    expired_at: null,
    feed: null,
    ...over,
  });
  const jobs = [
    job('1'), // old, no way to check
    job('2', { posted_at: new Date(+now - 10 * 86_400_000) }),
    job('3', { expired_at: now }), // known closed
    job('4', { url: 'https://jobs.lever.co/acme/4' }), // Plato looks at it itself
    job('5', { feed: 'JB' }), // the feed's closed list arrived
    job('6', { feed: 'ATS' }), // it did not
    job('7', { posted_at: null }), // no date to state
  ];
  const findMany = jest.fn().mockResolvedValue([{ feed: 'JB' }]);
  const svc = new JobFreshnessService({ ingestRun: { findMany } } as never);
  expect([...(await svc.mayBeClosed(jobs as never, now))]).toEqual(['1', '6']);
});
