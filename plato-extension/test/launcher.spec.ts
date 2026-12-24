import { describe, expect, it, vi } from 'vitest';
import type { ApiItem } from '../src/core/types';
import { createBatchRunner } from '../src/core/batch-runner';
import { createGate, createLauncher, type LauncherDeps } from '../src/panel/launcher';

const item = (id: string) => ({ id, state: 'PENDING' }) as ApiItem;
const tick = () => new Promise((r) => setTimeout(r, 0));

// A line of jobs; each started job holds a slot until it ends or parks. Runs end only when the test says so.
class Transient extends Error {}
function line(n: number, limit = 3, o: { memoryLow?: boolean; claim?: (id: string) => void; open?: (id: string) => void } = {}) {
  const items = Array.from({ length: n }, (_, k) => item(`j${k + 1}`));
  const busy = new Set<string>(); // what the panel's sessions say holds a slot
  const tried = new Set<string>();
  const runs = new Map<string, () => void>(); // end a job's run
  const started: string[] = [];
  let t = 0; // the clock: retries wait retryMs
  const failed: string[] = [];
  const stopped: string[] = [];
  const d: LauncherDeps<string> = {
    waiting: (isStarting) => items.filter((i) => !tried.has(i.id) && !busy.has(i.id) && !isStarting(i.id)),
    limit: () => limit,
    busyIds: () => [...busy],
    memoryLow: async () => !!o.memoryLow,
    claim: async (i) => {
      await tick(); // the server lock takes a moment
      o.claim?.(i.id);
      return i.id;
    },
    open: async (i) => {
      busy.add(i.id); // the panel's session says 'preparing' from here on
      await tick(); // the tab takes a moment
      o.open?.(i.id);
      started.push(i.id);
      return () => new Promise<void>((done) => runs.set(i.id, done));
    },
    stopped: (i) => {
      busy.delete(i.id); // as the panel: a needs-you stop (Try again) holds no slot
      stopped.push(i.id);
    },
    transient: (e) => e instanceof Transient,
    tried: (i) => void tried.add(i.id),
    retry: (i) => void tried.delete(i.id),
    failed: (i, _e, starting) => void (starting && failed.push(i.id)),
    now: () => t,
    retryMs: 1000,
    ended: () => void launcher.run(), // as the panel: a run ended, refresh, the line runs again
    log: vi.fn(),
  };
  const launcher = createLauncher(d);
  // a job parks for the seeker (or is sent): its slot frees, its run returns
  const stop = async (id: string) => {
    busy.delete(id);
    runs.get(id)!();
    for (let k = 0; k < 5; k++) await tick();
  };
  const later = (ms: number) => void (t += ms);
  return { launcher, started, stop, busy, failed, stopped, later };
}

describe('the batch line: a slot frees when its job stops, never waiting for the whole wave', () => {
  it('limit 3: one job parks early while two still run -> the 4th starts; the 5th waits for the next free slot', async () => {
    const { launcher, started, stop } = line(5);
    await launcher.run();
    expect(started).toEqual(['j1', 'j2', 'j3']);
    await stop('j1'); // parked at the end of its form; j2 and j3 are still running
    expect(started).toEqual(['j1', 'j2', 'j3', 'j4']);
    await stop('j3');
    expect(started).toEqual(['j1', 'j2', 'j3', 'j4', 'j5']);
  });

  it('two refreshes at once never open more tabs than the limit (a job being started counts as busy)', async () => {
    const { launcher, started } = line(6);
    await Promise.all([launcher.run(), launcher.run(), launcher.run()]);
    expect(started).toEqual(['j1', 'j2', 'j3']);
    await launcher.run(); // the three hold their slots
    expect(started.length).toBe(3);
  });

  it('memory low: no new tab while one runs; with none running, one goes', async () => {
    const low = line(4, 3, { memoryLow: true });
    await low.launcher.run();
    expect(low.started).toEqual(['j1']);
    await low.launcher.run();
    expect(low.started).toEqual(['j1']);
  });

  it('a claim that fails once (a passing server error) is tried again on a later refresh, the same item, and runs', async () => {
    let first = true;
    const l = line(1, 3, { claim: () => { if (first) { first = false; throw new Transient('503'); } } });
    await l.launcher.run();
    expect(l.started).toEqual([]);
    await l.launcher.run(); // too soon: it waits retryMs
    expect(l.started).toEqual([]);
    l.later(1000);
    await l.launcher.run();
    expect(l.started).toEqual(['j1']);
    expect(l.failed).toEqual([]);
  });

  it('a claim that always fails is failed after 3 tries, and the batch still finishes (the end questions show)', async () => {
    const runner = createBatchRunner({ get: async () => null, set: async () => undefined });
    const items = [item('j1'), item('j2')];
    runner.start(items.map((i) => ({ itemId: i.id, meta: { jobId: i.id, title: i.id, company: 'Acme', provider: 'fx' } })), 'Picked on Plato', false);
    const l = line(2, 3, { claim: (id) => { if (id === 'j1') throw new Transient('network'); } });
    for (let k = 0; k < 3; k++) {
      await l.launcher.run();
      l.later(1000);
    }
    expect(l.failed).toEqual(['j1']);
    for (const id of l.failed) runner.record(id, 'failed', 'Plato could not start it'); // what the panel's failed() does
    runner.record('j2', 'submitted', 'Sent');
    // j1 is still PENDING on the server: without the record it would stay "queued" and hold the batch open forever
    runner.settle([{ ...item('j1') }], { sessions: {}, tabsAlive: new Set() });
    expect(runner.current()!.status).toBe('finished');
    await l.launcher.run();
    expect(l.failed).toEqual(['j1']); // no fourth try
  });

  it('a lasting refusal (not a passing error) is failed at once', async () => {
    const l = line(1, 3, { claim: () => { throw new Error('blocked'); } });
    await l.launcher.run();
    expect(l.failed).toEqual(['j1']);
  });

  it('a throw after the claim (the tab or the page) parks the job for the seeker and frees its slot', async () => {
    const l = line(4, 3, { open: (id) => { if (id === 'j1') throw new Error('tab closed'); } });
    await l.launcher.run();
    expect(l.stopped).toEqual(['j1']);
    expect(l.busy.has('j1')).toBe(false);
    for (let k = 0; k < 5; k++) await tick();
    expect(l.started).toEqual(['j2', 'j3', 'j4']); // the freed slot went to j4 (ended() looked at the line again)
  });
});

describe('gate: reruns count too (owner, 24 Dec: at most 5 jobs in parallel)', () => {
  it('ten stopped jobs set going together: five run, the rest follow in order, one per freed place, none twice', async () => {
    const gate = createGate(() => 5);
    const started: string[] = [];
    const waited: string[] = [];
    const end = new Map<string, (e?: Error) => void>();
    const go = (id: string) => gate.run(id, () => new Promise<void>((ok, no) => { started.push(id); end.set(id, (e) => (e ? no(e) : ok())); }), () => waited.push(id));
    const ids = Array.from({ length: 10 }, (_, k) => `j${k + 1}`);
    const runs = ids.map((id) => go(id).catch(() => undefined));
    await tick();
    expect(started).toEqual(ids.slice(0, 5));
    expect(waited).toEqual(ids.slice(5));
    await go('j1'); // pressed again while running, and while waiting
    await go('j9');
    expect(gate.ids()).toHaveLength(10);
    end.get('j3')!();
    end.get('j1')!(new Error('tab closed')); // a failed run frees its place too
    await tick();
    expect(started).toEqual([...ids.slice(0, 5), 'j6', 'j7']);
    for (let k = 0; k < 5; k++) { for (const f of end.values()) f(); await tick(); }
    await Promise.all(runs);
    expect(started).toEqual(ids);
    expect(gate.ids()).toEqual([]);
  });
});
