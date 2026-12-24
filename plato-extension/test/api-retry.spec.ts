import { describe, expect, it, vi } from 'vitest';
import { createApi, retryAfterMs } from '../src/core/api';

// A 429 (10 parallel jobs over the per-device limit) is waited out and sent again, not turned into a stop.
describe('api client: 429 retry', () => {
  const tooMany = (retryAfter?: string) =>
    ({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      headers: new Headers(retryAfter ? { 'Retry-After': retryAfter } : {}),
      json: async () => ({ message: 'Too many requests' }),
    }) as unknown as Response;
  const okRes = (data: unknown) => ({ ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => data }) as unknown as Response;

  const setup = (...responses: Response[]) => {
    const f = vi.fn(async () => responses.shift() ?? okRes({}));
    const waits: number[] = [];
    const api = createApi({
      base: 'https://api.plato.test',
      getToken: async () => 'plx_T',
      fetch: f as unknown as typeof fetch,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    return { f, api, waits };
  };

  it('429 then 200: succeeds after one wait, the same request sent once more', async () => {
    const { f, api, waits } = setup(tooMany(), okRes([{ id: 'i1' }]));
    await expect(api.batches()).resolves.toEqual([{ id: 'i1' }]);
    expect(f).toHaveBeenCalledTimes(2);
    const sent = f.mock.calls.map((c) => {
      const [url, init] = c as unknown as [string, RequestInit];
      return { url, method: init.method, headers: init.headers, body: init.body };
    });
    expect(sent[1]).toEqual(sent[0]);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(1000);
    expect(waits[0]).toBeLessThanOrEqual(1500);
  });

  it('a POST body is sent again unchanged', async () => {
    const { f, api } = setup(tooMany(), okRes({ ok: true }));
    await api.stop('it1', { reason: 'x', message: 'y' });
    const bodies = f.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].body);
    expect(bodies).toEqual([JSON.stringify({ reason: 'x', message: 'y' }), JSON.stringify({ reason: 'x', message: 'y' })]);
  });

  it('429 four times: throws the 429 as before, after 3 retries with growing waits under 15 s', async () => {
    const { f, api, waits } = setup(tooMany(), tooMany(), tooMany(), tooMany());
    await expect(api.batches()).rejects.toMatchObject({ status: 429, message: 'Too many requests' });
    expect(f).toHaveBeenCalledTimes(4);
    expect(waits).toHaveLength(3);
    const [w1 = 0, w2 = 0, w3 = 0] = waits;
    expect(w1).toBeLessThan(w2);
    expect(w2).toBeLessThan(w3);
    expect(waits.reduce((a, b) => a + b, 0)).toBeLessThan(15_000);
  });

  it('honours Retry-After; one longer than the budget fails at once', async () => {
    const a = setup(tooMany('3'), okRes({}));
    await a.api.batches();
    expect(a.waits).toEqual([3000]);
    const b = setup(tooMany('60'), okRes({}));
    await expect(b.api.batches()).rejects.toMatchObject({ status: 429 });
    expect(b.f).toHaveBeenCalledTimes(1);
    expect(b.waits).toEqual([]);
  });

  it("a job's own calls (/items/...) wait out a fixed window of up to 60 s; other calls keep the 15 s cap", async () => {
    const turn = setup(tooMany('45'), okRes({ name: 'cv.pdf', mime: 'application/pdf', data: '' }));
    await expect(turn.api.file('it1')).resolves.toMatchObject({ name: 'cv.pdf' });
    expect(turn.waits).toEqual([45_000]);
    const full = setup(tooMany('60'), okRes({}));
    await full.api.transition('it1', { seq: 1 } as never);
    expect(full.waits).toEqual([60_000]);
    const over = setup(tooMany('61'), okRes({}));
    await expect(over.api.stop('it1', { reason: 'x', message: 'y' })).rejects.toMatchObject({ status: 429 });
    expect(over.f).toHaveBeenCalledTimes(1);
    const other = setup(tooMany('45'), okRes({}));
    await expect(other.api.settings()).rejects.toMatchObject({ status: 429 });
    expect(other.waits).toEqual([]);
  });

  it('an unauthenticated call (pairing) is never retried: the seeker sees the limit at once', async () => {
    for (const ra of [undefined, '2']) {
      const { f, api, waits } = setup(tooMany(ra), okRes({ token: 't' }));
      await expect(api.exchange('ABCD-EFGH', 'Laptop', '0.1.0')).rejects.toMatchObject({ status: 429 });
      expect(f).toHaveBeenCalledTimes(1);
      expect(waits).toEqual([]);
    }
  });

  it('other errors are not retried', async () => {
    const { f, api, waits } = setup({ ...tooMany(), status: 500, statusText: 'Server Error' } as Response);
    await expect(api.batches()).rejects.toMatchObject({ status: 500 });
    expect(f).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('reads Retry-After as seconds or an HTTP date', () => {
    expect(retryAfterMs('2')).toBe(2000);
    expect(retryAfterMs(new Date(10_000).toUTCString(), 4000)).toBe(6000);
    expect(retryAfterMs('soon')).toBeNull();
    expect(retryAfterMs(null)).toBeNull();
  });
});
