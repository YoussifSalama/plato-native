import { describe, expect, it, vi, afterEach } from 'vitest';
import { keepLive, wanted } from '../src/core/live';
import { createApi } from '../src/core/api';

afterEach(() => vi.useRealTimers());

const queue = JSON.stringify({ step: 'queue', status: 'CANCELLED', itemId: 'i1' });
const filling = JSON.stringify({ step: 'filling', status: 'IN_PROGRESS' });
const sent = JSON.stringify({ step: 'submitted', status: 'SUBMITTED' });

describe('real-time sync: the panel wakes on a live event', () => {
  it('queue changes and settled applications wake it; a step of a job still filling does not', () => {
    expect(wanted(queue)).toBe(true);
    expect(wanted(sent)).toBe(true);
    expect(wanted(filling)).toBe(false);
    expect(wanted('not json')).toBe(false);
  });

  it('an event re-reads at once (debounced), a burst reads once, a filling step never', async () => {
    vi.useFakeTimers();
    let push: (d: string) => void = () => undefined;
    const stream = (onData: (d: string) => void) => {
      push = onData;
      return new Promise<void>(() => undefined); // stays open
    };
    const refresh = vi.fn(async () => undefined);
    const stop = keepLive(stream, refresh, { debounceMs: 100 });
    await vi.advanceTimersByTimeAsync(0);
    push(filling);
    await vi.advanceTimersByTimeAsync(500);
    expect(refresh).not.toHaveBeenCalled();
    push(queue);
    push(queue);
    push(sent);
    await vi.advanceTimersByTimeAsync(150);
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
  });

  it('a dropped stream reopens and catches up once', async () => {
    vi.useFakeTimers();
    let opened = 0;
    const stream = () => {
      opened++;
      return opened === 1 ? Promise.reject(new Error('network')) : new Promise<void>(() => undefined);
    };
    const refresh = vi.fn(async () => undefined);
    const stop = keepLive(stream, refresh, { debounceMs: 10, retryMs: 50 });
    await vi.advanceTimersByTimeAsync(200);
    expect(opened).toBe(2);
    expect(refresh).toHaveBeenCalledTimes(1); // what happened while it was closed
    stop();
  });

  it('re-reads never overlap: one more after the running one, however many events came', async () => {
    vi.useFakeTimers();
    let push: (d: string) => void = () => undefined;
    const stream = (onData: (d: string) => void) => ((push = onData), new Promise<void>(() => undefined));
    let release: () => void = () => undefined;
    const refresh = vi.fn(() => new Promise<void>((r) => (release = r)));
    const stop = keepLive(stream, refresh, { debounceMs: 10, minGapMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    push(queue);
    await vi.advanceTimersByTimeAsync(20);
    push(queue);
    await vi.advanceTimersByTimeAsync(20);
    push(queue);
    await vi.advanceTimersByTimeAsync(20);
    expect(refresh).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(20);
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });

  it('api.stream reads SSE data with the Bearer token', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        const enc = new TextEncoder();
        c.enqueue(enc.encode(`data: ${queue}\n\ndata: ${sent.slice(0, 5)}`));
        c.enqueue(enc.encode(`${sent.slice(5)}\n\n`));
        c.close();
      },
    });
    const fetch = vi.fn(async () => new Response(body, { status: 200 }));
    const api = createApi({ base: 'http://api', getToken: async () => 't0k', fetch: fetch as unknown as typeof globalThis.fetch });
    const got: string[] = [];
    await api.stream((d) => got.push(d), new AbortController().signal);
    expect(got).toEqual([queue, sent]);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://api/extension/v1/events');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t0k');
  });
});

describe('the panel sync starts once, from any way of linking, and stops on unlink', () => {
  it('start is idempotent; stop closes it; linking again starts it again', async () => {
    const { syncControl } = await import('../src/core/live');
    const stops: number[] = [];
    let started = 0;
    const sync = syncControl(() => {
      const n = ++started;
      return () => stops.push(n);
    });
    sync.start(); // boot
    sync.start(); // plato:linked arrives too
    expect(started).toBe(1);
    sync.stop(); // unlink
    expect(stops).toEqual([1]);
    expect(sync.on).toBe(false);
    sync.start(); // paired again while the panel is open
    expect(started).toBe(2);
    expect(sync.on).toBe(true);
  });
});

describe('heartbeat and backoff', () => {
  it('the server heartbeat never wakes the panel', () => {
    expect(wanted(JSON.stringify({ step: 'heartbeat', status: 'HEARTBEAT' }))).toBe(false);
  });

  it('a stream that opened and was cut while quiet reopens after the short wait, not a doubled one', async () => {
    vi.useFakeTimers();
    let opened = 0;
    const stream = (_d: (d: string) => void, _s: AbortSignal, onOpen?: () => void) => {
      opened++;
      onOpen?.();
      return opened < 4 ? Promise.resolve() : new Promise<void>(() => undefined); // cut quietly 3 times
    };
    const stop = keepLive(stream, async () => undefined, { debounceMs: 10, retryMs: 50 });
    await vi.advanceTimersByTimeAsync(160); // 3 reopens at 50 ms each; doubling would need 50+100+200
    expect(opened).toBe(4);
    stop();
  });
});

describe('a busy batch does not flood the server', () => {
  it('re-reads start at least 2 s apart however many events come', async () => {
    vi.useFakeTimers();
    let push: (d: string) => void = () => undefined;
    const stream = (onData: (d: string) => void) => ((push = onData), new Promise<void>(() => undefined));
    const refresh = vi.fn(async () => undefined);
    const stop = keepLive(stream, refresh, { debounceMs: 100 });
    await vi.advanceTimersByTimeAsync(0);
    for (let t = 0; t < 10; t++) {
      push(queue); // an event every 500 ms for 5 s
      await vi.advanceTimersByTimeAsync(500);
    }
    await vi.advanceTimersByTimeAsync(2_000);
    expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(4); // 7 s / 2 s, never one per event
    stop();
  });
});
