import type { ApiItem } from '../core/types';

// The line of a batch: up to `limit` jobs hold a tab at once. A slot frees as soon as its job stops holding it
// (sent, failed, or parked for the seeker at the end), so one long job never holds up the rest: the launcher waits for
// a job to be claimed and its tab opened, never for its whole run (owner, 24 Dec: 3 started, 1 parked, 2 long, 7 never
// started). A job being started counts as busy before the panel has its session, so two refreshes cannot open more tabs
// than the limit.
export interface LauncherDeps<S = unknown> {
  waiting(isStarting: (id: string) => boolean): ApiItem[]; // the jobs that may start now, in order
  limit(): number;
  busyIds(): string[]; // jobs holding a slot now (not parked, not waiting for the seeker)
  memoryLow(): Promise<boolean>;
  claim(item: ApiItem): Promise<S>; // the server lock; nothing is open yet if it throws
  open(item: ApiItem, claimed: S): Promise<(() => Promise<unknown>) | void>; // the tab + prepare; returns the job's run, if it goes on
  stopped(item: ApiItem, claimed: S, e: unknown): Promise<void> | void; // open threw after the claim: park it for the seeker (Try again), so its slot frees
  transient(e: unknown): boolean; // a claim error worth another try (network, 5xx, 409)
  tried(item: ApiItem): void; // one try per job (and per set of answers from Plato)
  retry(item: ApiItem): void; // a transient claim error: the job may be picked again (after retryMs)
  failed(item: ApiItem, e: unknown, starting: boolean): void; // starting: the claim failed for good (record it as failed: the batch must still end)
  ended(): void; // a job's run ended: look at the line again
  log(text: string): void;
  tries?: number; // claim attempts per job before it counts as failed (default 3)
  retryMs?: number; // the least time before the next attempt (default 10 s; the panel looks again every 15 s)
  now?: () => number;
}

export function createLauncher<S>(d: LauncherDeps<S>) {
  let choosing = false;
  const starting = new Set<string>();
  const fails = new Map<string, { n: number; at: number }>(); // claim errors per job, and when the last one was
  const now = d.now ?? Date.now;
  const later = (id: string) => { const f = fails.get(id); return !!f && now() - f.at < (d.retryMs ?? 10_000); };
  const inUse = () => new Set([...d.busyIds(), ...starting]).size;
  async function run(): Promise<ApiItem[]> {
    if (choosing) return [];
    const waiting = d.waiting((id) => starting.has(id)).filter((i) => !starting.has(i.id) && !later(i.id));
    if (!waiting.length) return [];
    let slots = d.limit() - inUse();
    if (slots <= 0) return [];
    choosing = true; // only while choosing: two refreshes arriving together must not both pick the same slots
    let picked: ApiItem[];
    try {
      // memory running low: no new tab while another job is still running (one always goes); the next refresh tries again
      if (await d.memoryLow()) {
        if (inUse() > 0) {
          d.log('Memory is low on this computer: the next job waits for a running one to finish.');
          return [];
        }
        slots = 1;
      }
      picked = waiting.slice(0, Math.max(0, Math.min(slots, d.limit() - inUse()))); // a slot may have been taken meanwhile
      for (const i of picked) {
        starting.add(i.id);
        d.tried(i);
      }
    } finally {
      choosing = false;
    }
    await Promise.all(picked.map(async (i) => {
      let claimed: S;
      try {
        claimed = await d.claim(i);
      } catch (e) {
        // The server did not lock it: the job is still in line. A passing error gets another try on a later refresh (the
        // same item: a new batch would refuse it as already queued); after `tries`, or a lasting refusal, it is failed.
        starting.delete(i.id);
        const n = (fails.get(i.id)?.n ?? 0) + 1;
        fails.set(i.id, { n, at: now() });
        if (d.transient(e) && n < (d.tries ?? 3)) {
          d.log(`A job could not start (try ${n}): it is tried again shortly.`);
          d.retry(i);
        } else d.failed(i, e, true);
        return;
      }
      fails.delete(i.id);
      try {
        const go = await d.open(i, claimed);
        starting.delete(i.id);
        if (go) void go().catch((e: unknown) => d.failed(i, e, false)).finally(d.ended); // not awaited: the run takes minutes
      } catch (e) {
        starting.delete(i.id);
        try {
          await d.stopped(i, claimed, e); // claimed, tab or page failed: a needs-you stop frees the slot, the batch can end
        } finally {
          d.ended();
        }
      }
    }));
    return picked;
  }
  return { run, inUse, isStarting: (id: string) => starting.has(id), reset: () => fails.clear() }; // reset: a new batch tries every job afresh
}
export type Launcher = ReturnType<typeof createLauncher>;

/**
 * At most `limit` jobs worked on at once, however each one got going: the launcher starts new jobs, but Try again, an
 * answer to several jobs and Submit for me set a stopped job going again directly. The rest wait here, first come first
 * served. A job already running or waiting is not taken twice.
 */
export function createGate(limit: () => number) {
  const active = new Set<string>();
  const line: { id: string; go: () => void }[] = [];
  const next = () => {
    while (line.length && active.size < limit()) {
      const w = line.shift()!;
      active.add(w.id);
      w.go();
    }
  };
  const ids = () => [...active, ...line.map((w) => w.id)];
  return {
    ids, // running or waiting for a place
    async run(id: string, job: () => Promise<void>, onWait?: () => void) {
      if (ids().includes(id)) return;
      await new Promise<void>((go) => {
        line.push({ id, go });
        next();
        if (!active.has(id)) onWait?.();
      });
      try {
        await job();
      } finally {
        active.delete(id);
        next();
      }
    },
  };
}
