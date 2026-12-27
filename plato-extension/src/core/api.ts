import type { Decision } from './types';
import type { ClientError } from './error-report';
import type { EmailCode } from '../v3/email-step';
import type { SubmitMode, TurnRequest, TurnResponse } from '../v3/contract';
import { firstTurn } from '../v3/replay';
import type { AnswerQuestion, ApiItem, Board, Candidate, ConsentBody, JobFilters, JobsPage, OrchestratorEvent, OrchestratorRequest, PolicyMap, RunSettings, SearchCard, TransitionBody } from './types';

export class ApiError extends Error {
  constructor(
    public status: number, // 0 = network failure
    message: string,
  ) {
    super(message);
  }
}

export interface ApiConfig {
  base: string; // the one Plato API origin the CSP allows
  getToken: () => Promise<string | null>;
  fetch?: typeof fetch;
  timeoutMs?: number; // a hung request (the AI on a bad network) must not hold a job forever
  sleep?: (ms: number) => Promise<void>; // tests skip the real waits between 429 retries
}

// A 429 is waited out, not turned into a stop: 10 parallel jobs can briefly pass a per-device limit. Every 429 the
// API sends is refused before anything is done (the guard, or a limiter at the top of the handler), so the same
// request can be sent again. Retry-After (the server's seconds until its fixed window resets) when given, else
// 1 s, 2 s, 4 s plus up to 50% jitter; at most 3 retries. Waiting in all: up to 60 s for a job's own calls
// (/items/...: turn, file, transition, stops, answers, heartbeat; the lease is 90 s), 15 s for the rest; past that
// the 429 is thrown as before. Unauthenticated calls (pairing) are never retried: the seeker sees the limit at once.
const RETRY_429_BASE_MS = [1000, 2000, 4000];
const RETRY_429_BUDGET_MS = 15_000;
const RETRY_429_ITEM_BUDGET_MS = 60_000;

/** Retry-After as milliseconds (delta-seconds or an HTTP date); null when missing or unreadable. */
export function retryAfterMs(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

// The only network path of the extension. Bearer token, no cookies, only the
// Plato API origin, only /extension/* paths.
export function createApi(cfg: ApiConfig) {
  const doFetch = cfg.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = cfg.timeoutMs ?? 90_000; // one AI decision on a slow network can take a minute
  const sleep = cfg.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function call<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    if (!path.startsWith('/extension/')) throw new Error('Refusing non-extension path');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) {
      const token = await cfg.getToken();
      if (!token) throw new ApiError(401, 'Not paired');
      headers.Authorization = `Bearer ${token}`;
    }
    let res: Response;
    let waited = 0;
    const budget = !auth ? 0 : path.startsWith('/extension/v1/items/') ? RETRY_429_ITEM_BUDGET_MS : RETRY_429_BUDGET_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await doFetch(cfg.base + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        throw new ApiError(0, (e as Error)?.name === 'TimeoutError' ? 'Plato did not answer in time' : 'Network error');
      }
      const base = RETRY_429_BASE_MS[attempt]; // undefined once the retries are used up
      if (res.status !== 429 || base === undefined) break;
      const hinted = retryAfterMs(res.headers?.get?.('Retry-After'));
      const wait = hinted ?? Math.round(base * (1 + Math.random() * 0.5));
      if (waited + wait > budget) break; // longer than this call may wait (or not retried at all): fail as before
      waited += wait;
      await sleep(wait);
    }
    if (!res.ok) {
      let msg = res.statusText;
      try {
        msg = ((await res.json()) as { message?: string }).message ?? msg;
      } catch {
        /* not json */
      }
      throw new ApiError(res.status, msg);
    }
    return (await res.json()) as T;
  }

  // The seeker's live events, read as Server-Sent Events over fetch (EventSource cannot send the Bearer header).
  // Calls onData with each event's data; resolves when the server ends the stream, throws when it cannot open.
  async function stream(onData: (data: string) => void, signal: AbortSignal, onOpen?: () => void): Promise<void> {
    const token = await cfg.getToken();
    if (!token) throw new ApiError(401, 'Not paired');
    const res = await doFetch(cfg.base + '/extension/v1/events', {
      headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    });
    if (!res.ok || !res.body) throw new ApiError(res.status, 'Live events refused');
    onOpen?.();
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += value.replace(/\r\n?/g, '\n');
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const data = buf
          .slice(0, i)
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        buf = buf.slice(i + 2);
        if (data) onData(data);
      }
    }
  }

  return {
    stream,
    exchange: (code: string, device_label: string, ext_version: string) =>
      call<{ token: string; device_id: string; scopes: string[]; expires_at: string }>(
        'POST',
        '/extension/pairing/exchange',
        { code, device_label, ext_version },
        false,
      ),
    me: () => call<{ device_id: string; scopes: string[] }>('GET', '/extension/v1/me'),
    policy: () => call<{ providers: PolicyMap; matches: string[]; auto_submit?: string[] }>('GET', '/extension/v1/policy'),
    searches: () => call<SearchCard[]>('GET', '/extension/v1/searches'),
    searchJobs: (id: string, f: JobFilters & { skip?: number; take?: number } = {}) => {
      const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
      return call<JobsPage>('GET', `/extension/v1/searches/${encodeURIComponent(id)}/jobs${qs ? `?${qs}` : ''}`);
    },
    createBatch: (jobIds: string[], searchId?: string, reapply?: boolean, submitMode?: SubmitMode, covered?: boolean) => call<{ batch_id: string | null; items: ApiItem[]; rejected: { job_id: string; reason: string }[] }>('POST', '/extension/v1/apply-batches', { jobIds, ...(searchId && { searchId }), ...(reapply && { reapply }), ...(submitMode && { submitMode }), ...(covered && { covered }) }),
    orchestrate: (body: OrchestratorRequest) => call<{ reply: string; events: OrchestratorEvent[] }>('POST', '/extension/v1/orchestrator', body),
    decide: (itemId: string, body: unknown) => call<Decision>('POST', `/extension/v1/items/${encodeURIComponent(itemId)}/decide`, body),
    // engine v3: one model turn (the backend holds the conversation and the key)
    v3Turn: (itemId: string, body: TurnRequest) => call<TurnResponse>('POST', `/extension/v1/items/${encodeURIComponent(itemId)}/v3/turn`, firstTurn(itemId, body)), // a reopened tab's first turn is a replay (v3/replay.ts)
    // the code or link a job site emailed, from the seeker's connected mailbox; a backend without the route: not connected
    emailCode: (itemId: string, url: string, since: string) =>
      call<EmailCode>('POST', `/extension/v1/items/${encodeURIComponent(itemId)}/v3/email-code`, { url, since }).catch((e): EmailCode => {
        if (e instanceof ApiError && e.status === 404) return { status: 'not_connected' };
        throw e;
      }),
    resumeChoice: (itemId: string, choice: 'profile' | 'tailored') => call<{ resume_choice: 'profile' | 'tailored' }>('POST', `/extension/v1/items/${encodeURIComponent(itemId)}/resume`, { choice }),
    file: (itemId: string) => call<{ name: string; mime: string; data: string }>('GET', `/extension/v1/items/${encodeURIComponent(itemId)}/file`),
    coverLetterFile: (itemId: string) => call<{ name: string; mime: string; data: string }>('GET', `/extension/v1/items/${encodeURIComponent(itemId)}/cover-letter-file`), // the cover letter as a PDF, for a cover-letter upload field
    priorApplication: (itemId: string) => call<{ applied: boolean; at?: string; same_posting?: boolean }>('GET', `/extension/v1/items/${encodeURIComponent(itemId)}/prior-application`),
    remember: (entries: { question: string; value: string }[]) => call<{ remembered: number }>('POST', '/extension/v1/answers/remember', { entries }),
    // the finished batch: what waits may be asked on Plato now; one answer for every form of the round that asked it
    looped: (itemIds: string[]) => call<{ looped: number }>('POST', '/extension/v1/round/looped', { itemIds }),
    answerQuestion: (key: string, value: string) => call<{ done: string[] }>('POST', '/extension/v1/questions/answer', { key, value }),
    itemState: (itemId: string) => call<{ state: string }>('GET', `/extension/v1/items/${encodeURIComponent(itemId)}/state`),
    usedWebAnswer: (itemId: string, at: string) => call<{ used: boolean }>('POST', `/extension/v1/items/${encodeURIComponent(itemId)}/web-answer/used`, { at }),
    stop: (itemId: string, body: { reason: string; message: string; code?: string; detail?: string; states?: string[] }) => call<{ ok: true }>('POST', `/extension/v1/items/${encodeURIComponent(itemId)}/stops`, body),
    answers: (itemId: string, body: { questions: AnswerQuestion[] }) => call<{ answers: { id: string; value: string | null }[]; aiFailed?: boolean }>('POST', `/extension/v1/items/${encodeURIComponent(itemId)}/answers`, body),
    verifyMapping: (provider: string, formKey: string, version: number) => call<{ verified: boolean }>('POST', `/extension/v1/mappings/${encodeURIComponent(provider)}/${encodeURIComponent(formKey)}/verify`, { version }),
    settings: () => call<RunSettings>('GET', '/extension/v1/settings'),
    saveSettings: (patch: Partial<Pick<RunSettings, 'autoSubmit' | 'coverLetter' | 'speed' | 'customMessage' | 'resumeMode' | 'submitMode'>>) => call<RunSettings>('POST', '/extension/v1/settings', patch),
    siteAccount: (body: { ref: string; host: string; browser: string }) => call<{ ok: true }>('POST', '/extension/v1/site-accounts', body), // a reference only: the password stays in core/vault.ts
    queue: () => call<{ id: string; company: string; title: string; match: number }[]>('GET', '/extension/v1/queue'),
    dropFromQueue: (itemIds: string[]) => call<{ dropped: number }>('POST', '/extension/v1/queue/drop', { itemIds }),
    clearQueue: () => call<{ cleared: number }>('POST', '/extension/v1/queue/clear', {}),
    consent: (body: ConsentBody) => call<{ ok: true }>('POST', '/extension/v1/consent', body),
    batches: () => call<ApiItem[]>('GET', '/extension/v1/batches'),
    applications: (take = 6) => call<Board>('GET', `/extension/v1/applications?take=${take}`),
    claim: (id: string) => call<ApiItem>('POST', `/extension/v1/items/${id}/claim`, {}),
    heartbeat: (id: string, attempt_id: string) =>
      call<{ ok: true }>('POST', `/extension/v1/items/${id}/heartbeat`, { attempt_id }),
    transition: (id: string, body: TransitionBody) =>
      call<ApiItem>('POST', `/extension/v1/items/${id}/transition`, body),
    // Proof of apply: the screenshot of the submitted page (base64 JPEG/PNG, <= 5 MB), right after the submit is recorded.
    proof: (id: string, body: { image: string; url?: string; capturedAt?: string }) =>
      call<{ ok: true; screenshotKey: string }>('POST', `/extension/v1/items/${encodeURIComponent(id)}/proof`, body),
    // The seeker's identity details for this item (only while this device holds it).
    candidate: (id: string) => call<Candidate>('GET', `/extension/v1/items/${id}/candidate`),
    unpair: () => call<{ revoked: boolean }>('DELETE', '/extension/v1/device'),
    // A client error for the admin error log (core/error-report.ts throttles and caps it).
    reportError: (body: ClientError) => call<unknown>('POST', '/extension/v1/errors', body),
  };
}
export type Api = ReturnType<typeof createApi>;
