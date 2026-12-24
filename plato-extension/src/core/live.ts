// Real-time sync: the panel reads its batches again the moment something changes on the web or the server (a job
// removed or skipped on Plato, answers given there, a CV approved, a job queued), not on its next 15 s poll. The
// poll stays as the fallback. One stream per panel; it reopens by itself when the network or the server drops it.

/** Events worth a re-read: queue changes, and an application that settled. A step of a job still filling is not. */
export function wanted(data: string): boolean {
  try {
    const e = JSON.parse(data) as { step?: string; status?: string };
    if (e.step === 'heartbeat') return false; // the server keeping a quiet stream open
    return e.step === 'queue' || e.status !== 'IN_PROGRESS';
  } catch {
    return false;
  }
}

export interface LiveOptions {
  debounceMs?: number; // a burst of events reads once
  minGapMs?: number; // re-reads start at least this far apart (a busy batch sends many events; the server limits requests)
  retryMs?: number; // first wait before reopening; doubles to maxRetryMs while it keeps failing
  maxRetryMs?: number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
}

/**
 * Keep the live stream open and call `onChange` (one at a time, coalesced) when it says something changed, and once
 * after a reopen (what happened while it was closed). Returns stop().
 */
export function keepLive(
  stream: (onData: (data: string) => void, signal: AbortSignal, onOpen?: () => void) => Promise<void>,
  onChange: () => Promise<unknown> | void,
  o: LiveOptions = {},
): () => void {
  const later = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.clearTimeout ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const debounceMs = o.debounceMs ?? 500;
  const maxRetry = o.maxRetryMs ?? 60_000;
  let alive = true;
  let ctrl: AbortController | null = null;
  let timer: unknown = null;
  const minGap = o.minGapMs ?? 2_000;
  let busy = false;
  let again = false;
  let lastStart = -Infinity;

  // At most one re-read running and one waiting; each starts minGap after the one before.
  const run = async () => {
    if (busy) return void (again = true);
    busy = true;
    lastStart = Date.now();
    try {
      await onChange();
    } catch {
      /* the poll catches up */
    } finally {
      busy = false;
      if (again && alive) {
        again = false;
        soon();
      }
    }
  };
  const soon = () => {
    if (timer !== null) return; // one is already waiting: it reads everything up to then
    timer = later(
      () => {
        timer = null;
        if (alive) void run();
      },
      Math.max(debounceMs, lastStart + minGap - Date.now()),
    );
  };

  void (async () => {
    let wait = o.retryMs ?? 3_000;
    let first = true;
    while (alive) {
      ctrl = new AbortController();
      let opened = false;
      try {
        if (!first) soon(); // reopened: catch up on what was missed
        first = false;
        await stream(
          (d) => {
            opened = true;
            if (wanted(d)) soon();
          },
          ctrl.signal,
          () => (opened = true), // the server answered: a later idle cut is not a failure to back off from
        );
      } catch {
        /* closed or refused: wait and reopen */
      }
      if (!alive) break;
      wait = opened ? (o.retryMs ?? 3_000) : Math.min(wait * 2, maxRetry);
      await new Promise<void>((r) => later(r, wait));
    }
  })();

  return () => {
    alive = false;
    ctrl?.abort();
    if (timer !== null) cancel(timer);
  };
}

/**
 * Start the panel's sync (poll, live stream, focus re-reads) once, from wherever the panel becomes linked: at boot, after
 * pairing, or linked from the web while open. stop() on unlink closes it, so the old account's stream never stays.
 */
export function syncControl(start: () => () => void) {
  let stop: (() => void) | null = null;
  return {
    start() {
      stop ??= start();
    },
    stop() {
      stop?.();
      stop = null;
    },
    get on() {
      return stop !== null;
    },
  };
}
