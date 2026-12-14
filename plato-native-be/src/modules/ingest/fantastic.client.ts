// Fantastic Jobs REST client for the nightly ingest (reference: docs/search-index/fantastic-api.md).
// Only active-ats / active-jb spend the jobs quota (1 per job returned); the rest cost one request.
const BASE = 'https://data.fantastic.jobs';
const LIST_TIMEOUT_MS = 60_000; // a page of 1000 jobs with html descriptions is large
const COUNT_TIMEOUT_MS = 70_000; // their side gives up at 60s
const ATTEMPTS = 3;
const BACKOFF_MS = 2000; // 2s, then 4s

export type Feed = 'ATS' | 'JB';
export type Params = Record<string, string>;

/** Quota left, from the response headers. null = the header was missing. */
export interface Usage {
  jobsThisRequest: number | null; // exact; count spend from this (remaining lags a few seconds)
  jobsRemaining: number | null; // goes negative past the quota (overage is billed, not blocked)
  jobsLimit: number | null;
  requestsRemaining: number | null;
  requestsLimit: number | null;
  nextBillingDate: string | null;
}
export interface Result<T> {
  data: T;
  usage: Usage;
}

/** status 0 = no HTTP answer (network error or timeout) after every retry. */
export class FantasticError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly body: string,
  ) {
    super(`fantastic ${path} ${status || 'network'}: ${body.slice(0, 300)}`);
    this.name = 'FantasticError';
  }
  /** 403 = a monthly quota is used up (the requests quota is a hard stop). Stop until the billing date. */
  get quotaExhausted() {
    return this.status === 403;
  }
  /** Worth trying again later: rate limit, their server, or the network. */
  get transient() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

const num = (h: Headers, name: string) => {
  const v = h.get(name);
  return v === null || v === '' || isNaN(Number(v)) ? null : Number(v);
};
export const parseUsage = (h: Headers): Usage => ({
  jobsThisRequest: num(h, 'x-api-jobs-this-request'),
  jobsRemaining: num(h, 'x-api-jobs-remaining'),
  jobsLimit: num(h, 'x-api-jobs-limit'),
  requestsRemaining: num(h, 'x-api-requests-remaining'),
  requestsLimit: num(h, 'x-api-requests-limit'),
  nextBillingDate: h.get('x-api-next-billing-date'),
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Retry-After is seconds; capped so one bad header cannot stall the night.
function waitMs(res: Response | null, attempt: number) {
  const after = Number(res?.headers.get('retry-after'));
  return after > 0 ? Math.min(after, 120) * 1000 : BACKOFF_MS * 2 ** attempt;
}

async function get<T>(
  path: string,
  params: Params,
  timeoutMs: number,
): Promise<Result<T>> {
  const key = process.env.FANTASTIC_JOBS_API_KEY;
  if (!key) throw new Error('FANTASTIC_JOBS_API_KEY is not set');
  const qs = new URLSearchParams(params).toString();
  const url = `${BASE}${path}${qs ? `?${qs}` : ''}`;
  let last = new FantasticError(0, path, 'no attempt');
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok)
        return {
          data: (await res.json()) as T,
          usage: parseUsage(res.headers),
        };
      last = new FantasticError(res.status, path, await res.text());
    } catch (e) {
      // The headers came back, then the body broke mid-read: the page may already be
      // billed, so it is not asked for again.
      if (res)
        throw new FantasticError(
          res.status,
          path,
          `body read failed: ${(e as Error).message}`,
        );
      // Network error or timeout: no answer at all.
      last = new FantasticError(0, path, (e as Error).message);
    }
    if (!last.transient) break; // 400 / 401 / 403: the same request fails the same way
    if (attempt < ATTEMPTS - 1) await sleep(waitMs(res, attempt));
  }
  throw last;
}

const feedPath = (feed: Feed) => (feed === 'ATS' ? 'ats' : 'jb');

/** One page of open jobs. Spends 1 job credit per row returned, every time. */
export const activeJobs = (feed: Feed, params: Params) =>
  get<Record<string, unknown>[]>(
    `/v1/active-${feedPath(feed)}`,
    params,
    LIST_TIMEOUT_MS,
  );

/** Ids of jobs that closed. '1d' = the whole previous UTC day (ready 01:00 UTC), not the last 24h. JB = LinkedIn only. */
export const expiredIds = (feed: Feed, timeFrame: '1h' | '1d' | '1m' | '6m') =>
  get<number[]>(
    `/v1/expired-${feedPath(feed)}`,
    { time_frame: timeFrame },
    LIST_TIMEOUT_MS,
  );

/** ATS jobs changed in the last 24h, full rows, free. No time_frame; there is no JB version. */
export const modifiedJobs = (params: Params) =>
  get<Record<string, unknown>[]>('/v1/modified-ats', params, LIST_TIMEOUT_MS);

/** How many jobs match, without pulling them. Slow, not for frequent use. */
export async function countJobs(
  feed: Feed,
  params: Params,
): Promise<Result<number>> {
  const r = await get<{ count: number }>(
    `/v1/active-${feedPath(feed)}-count`,
    params,
    COUNT_TIMEOUT_MS,
  );
  return { data: r.data.count, usage: r.usage };
}
