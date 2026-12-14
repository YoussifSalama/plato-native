import {
  activeJobs,
  countJobs,
  expiredIds,
  FantasticError,
  modifiedJobs,
} from './fantastic.client';

const res = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => new Response(JSON.stringify(body), { status, headers });

describe('fantastic client', () => {
  const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
  const failed = (p: Promise<unknown>) =>
    p.then(
      () => {
        throw new Error('expected a failure');
      },
      (e: FantasticError) => e,
    );
  let waits: number[];

  beforeEach(() => {
    process.env.FANTASTIC_JOBS_API_KEY = 'test-key';
    fetchMock.mockReset();
    global.fetch = fetchMock;
    // Backoff sleeps run at once; the asked delays are kept to assert on.
    waits = [];
    jest.spyOn(global, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms: number,
    ) => {
      waits.push(ms);
      fn();
      return 0;
    }) as unknown as typeof setTimeout);
  });
  afterEach(() => jest.restoreAllMocks());

  it('builds the URL and the auth header, and returns the page', async () => {
    fetchMock.mockResolvedValueOnce(res(200, [{ id: 1 }, { id: 2 }]));
    const out = await activeJobs('ATS', {
      time_frame: '24h',
      location: '"Egypt" OR "Saudi Arabia"',
      ai_work_arrangement: 'Remote Solely,Remote OK',
    });
    expect(out.data).toEqual([{ id: 1 }, { id: 2 }]);
    const [url, init] = fetchMock.mock.calls[0];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe(
      'https://data.fantastic.jobs/v1/active-ats',
    );
    expect(u.searchParams.get('location')).toBe('"Egypt" OR "Saudi Arabia"');
    expect(u.searchParams.get('ai_work_arrangement')).toBe(
      'Remote Solely,Remote OK',
    );
    expect(init.headers).toEqual({ Authorization: 'Bearer test-key' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('maps each call to its endpoint', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(res(200, url.includes('count') ? { count: 42 } : [7, 8])),
    );
    await activeJobs('JB', { time_frame: '24h' });
    expect((await expiredIds('ATS', '1d')).data).toEqual([7, 8]);
    await expiredIds('JB', '1m');
    await modifiedJobs({ limit: '1000' });
    expect((await countJobs('ATS', { time_frame: '1m' })).data).toBe(42);
    await countJobs('JB', {});
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      'https://data.fantastic.jobs/v1/active-jb?time_frame=24h',
      'https://data.fantastic.jobs/v1/expired-ats?time_frame=1d',
      'https://data.fantastic.jobs/v1/expired-jb?time_frame=1m',
      'https://data.fantastic.jobs/v1/modified-ats?limit=1000',
      'https://data.fantastic.jobs/v1/active-ats-count?time_frame=1m',
      'https://data.fantastic.jobs/v1/active-jb-count',
    ]);
  });

  it('parses the usage headers', async () => {
    fetchMock.mockResolvedValueOnce(
      res(200, [], {
        'x-api-jobs-this-request': '1000',
        'x-api-jobs-remaining': '-250',
        'x-api-jobs-limit': '100000',
        'x-api-requests-remaining': '49990',
        'x-api-requests-limit': '50000',
        'x-api-next-billing-date': '2027-01-01T00:00:00Z',
      }),
    );
    expect((await activeJobs('ATS', {})).usage).toEqual({
      jobsThisRequest: 1000,
      jobsRemaining: -250,
      jobsLimit: 100000,
      requestsRemaining: 49990,
      requestsLimit: 50000,
      nextBillingDate: '2027-01-01T00:00:00Z',
    });
  });

  it('gives null for missing usage headers', async () => {
    fetchMock.mockResolvedValueOnce(res(200, []));
    const { usage } = await activeJobs('ATS', {});
    expect(usage.jobsRemaining).toBeNull();
    expect(usage.nextBillingDate).toBeNull();
  });

  it('retries a 429 after Retry-After, then succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(
        res(429, { title: 'Too Many Requests' }, { 'retry-after': '7' }),
      )
      .mockResolvedValueOnce(res(200, [{ id: 1 }]));
    expect((await activeJobs('ATS', {})).data).toEqual([{ id: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([7000]);
  });

  it('retries 5xx and network errors with backoff, then throws a transient error', async () => {
    fetchMock
      .mockResolvedValueOnce(res(504, { detail: 'timed out' }))
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockRejectedValueOnce(new Error('socket hang up'));
    const err = await failed(activeJobs('ATS', {}));
    expect(err).toBeInstanceOf(FantasticError);
    expect(err.status).toBe(0);
    expect(err.transient).toBe(true);
    expect(err.quotaExhausted).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([2000, 4000]);
  });

  it.each([400, 401, 403])('does not retry a %i', async (status) => {
    fetchMock.mockResolvedValueOnce(res(status, { detail: 'nope' }));
    const err = await failed(activeJobs('ATS', {}));
    expect(err).toBeInstanceOf(FantasticError);
    expect(err.status).toBe(status);
    expect(err.quotaExhausted).toBe(status === 403);
    expect(err.transient).toBe(false);
    expect(err.body).toContain('nope');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('does not retry a body that broke after the headers came (it may be billed)', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('[{"id": 1}, {"id"', { status: 200 }),
    );
    const err = await failed(activeJobs('ATS', {}));
    expect(err).toBeInstanceOf(FantasticError);
    expect(err.status).toBe(200);
    expect(err.transient).toBe(false);
    expect(err.message).toContain('body read failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('fails clearly without a key, before any request', async () => {
    delete process.env.FANTASTIC_JOBS_API_KEY;
    await expect(activeJobs('ATS', {})).rejects.toThrow(
      'FANTASTIC_JOBS_API_KEY is not set',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
