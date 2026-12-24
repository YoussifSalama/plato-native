// The closed-tab replay (owner 2026-12-23): a job whose tab was closed (or the browser restarted) before the
// application finished gets a new tab at its apply URL, and its next turn is a `replay`: the backend reopens the
// form's own saved links and refills the recorded pages by script, the model only from the first mismatch. A replay
// without a saved session on the server is an ordinary start.
import type { ApiItem } from '../core/types';
import type { TurnRequest } from './contract';

const pending = new Set<string>();

/** Called where a re-claimed job with a gone tab got a new tab at its apply URL (panel startItem). */
export async function replayIfSaved(item: ApiItem, tabId: number | undefined): Promise<void> {
  if (tabId !== undefined) pending.add(item.id);
}

/** The run's first turn for such a job becomes the replay, once; the seeker's answers ride along. */
export function firstTurn(itemId: string, req: TurnRequest): TurnRequest {
  return (req.event === 'start' || req.event === 'seeker_answer') && pending.delete(itemId) ? { ...req, event: 'replay' } : req;
}

export interface TabDeps {
  alive: (tabId: number) => Promise<boolean>;
  open: (url: string) => Promise<number | undefined>; // a new background tab at the job's page
  adopt: (tabId: number) => Promise<void>; // Plato's own tab: remembered for the job, put in the Plato group
}
/** The job's tab: the one it had if it is still open, else a new one at `url`, whose next run is a replay (a server
 * with no saved pages for the job treats it as a plain start). Shared by a new job and Try again / Continue. */
export async function jobTab(d: TabDeps, item: ApiItem, prior: number | undefined, url: string): Promise<{ tabId: number | undefined; reopened: boolean }> {
  if (prior !== undefined && (await d.alive(prior))) return { tabId: prior, reopened: false };
  const tabId = await d.open(url);
  if (tabId !== undefined) await d.adopt(tabId);
  await replayIfSaved(item, tabId);
  return { tabId, reopened: true };
}

/** Try again / Continue: how the run picks up. NEEDS_USER / CLAIMED go back through prepare (its transitions); a job
 * past it (REVIEW, the usual stop) whose tab was reopened only waits for the new tab to load (no transitions: REVIEW
 * may not go back to PREPARING); otherwise the run resumes in place. */
export const rerunPlan = (state: string, reopened: boolean): 'prepare' | 'load' | 'run' =>
  state === 'NEEDS_USER' || state === 'CLAIMED' ? 'prepare' : reopened ? 'load' : 'run';
