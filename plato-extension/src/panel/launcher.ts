import type { ApiItem } from '../core/types';

// The line of a batch: up to `limit` jobs hold a tab at once. A slot frees as soon as its job stops holding it
// (sent, failed, or parked for the seeker at the end), so one long job never holds up the rest: the launcher waits for
// a job to be claimed and its tab opened, never for its whole run (owner, 24 Dec: 3 started, 1 parked, 2 long, 7 never
// started). A job being started counts as busy before the panel has its session, so two refreshes cannot open more tabs
// than the limit.
export interface LauncherDeps {
  waiting(isStarting: (id: string) => boolean): ApiItem[]; // the jobs that may start now, in order
  limit(): number;
  busyIds(): string[]; // jobs holding a slot now (not parked, not waiting for the seeker)
  memoryLow(): Promise<boolean>;
  setup(item: ApiItem): Promise<(() => Promise<unknown>) | void>; // claim + open the tab; returns the job's run, if it goes on
  tried(item: ApiItem): void; // one try per job (and per set of answers from Plato)
  failed(item: ApiItem, e: unknown, starting: boolean): void;
  ended(): void; // a job's run ended: look at the line again
  log(text: string): void;
}

export function createLauncher(d: LauncherDeps) {
  let choosing = false;
  const starting = new Set<string>();
  const inUse = () => new Set([...d.busyIds(), ...starting]).size;
  async function run(): Promise<ApiItem[]> {
    if (choosing) return [];
    const waiting = d.waiting((id) => starting.has(id)).filter((i) => !starting.has(i.id));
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
      try {
        const go = await d.setup(i);
        starting.delete(i.id);
        if (go) void go().catch((e: unknown) => d.failed(i, e, false)).finally(d.ended); // not awaited: the run takes minutes
      } catch (e) {
        starting.delete(i.id);
        d.failed(i, e, true);
      }
    }));
    return picked;
  }
  return { run, inUse, isStarting: (id: string) => starting.has(id) };
}
export type Launcher = ReturnType<typeof createLauncher>;
