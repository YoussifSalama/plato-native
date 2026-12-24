import { describe, expect, it, vi } from 'vitest';
import type { ApiItem } from '../src/core/types';
import { createLauncher, type LauncherDeps } from '../src/panel/launcher';

const item = (id: string) => ({ id, state: 'PENDING' }) as ApiItem;
const tick = () => new Promise((r) => setTimeout(r, 0));

// A line of jobs; each started job holds a slot until it ends or parks. Runs end only when the test says so.
function line(n: number, limit = 3, o: { memoryLow?: boolean } = {}) {
  const items = Array.from({ length: n }, (_, k) => item(`j${k + 1}`));
  const busy = new Set<string>(); // what the panel's sessions say holds a slot
  const tried = new Set<string>();
  const runs = new Map<string, () => void>(); // end a job's run
  const started: string[] = [];
  const d: LauncherDeps = {
    waiting: (isStarting) => items.filter((i) => !tried.has(i.id) && !busy.has(i.id) && !isStarting(i.id)),
    limit: () => limit,
    busyIds: () => [...busy],
    memoryLow: async () => !!o.memoryLow,
    setup: async (i) => {
      await tick(); // the claim and the tab take a moment
      started.push(i.id);
      busy.add(i.id);
      return () => new Promise<void>((done) => runs.set(i.id, done));
    },
    tried: (i) => void tried.add(i.id),
    failed: vi.fn(),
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
  return { launcher, started, stop, busy };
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
});
