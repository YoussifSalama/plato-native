import { BatchError, MAX_BATCH_JOBS, type BatchRun, type JobMeta } from '../core/batch-runner';
import type { ApiItem, ConsentBody, RunSettings } from '../core/types';
import type { SubmitMode } from '../v3/contract';

// A batch begins here, from what the seeker chose on Plato: the jobs queued there, each with the CV choice the web set
// on it (tailored or their own), and the submit mode chosen in Plato's apply modal, carried on each job's batch. The
// saved setting (the seeker's last choice) counts only for an old batch made without a mode. The panel asks nothing and
// saves no setting: the web's choices win (owner, 24 + 26 Dec). "Run it again" adds the jobs of the last batch that did not go.
export interface StartDeps {
  api: {
    settings(): Promise<RunSettings>;
    createBatch(jobIds: string[], searchId?: string, reapply?: boolean, submitMode?: SubmitMode, covered?: boolean): Promise<{ items: ApiItem[]; rejected: { job_id: string; reason: string }[] }>;
    consent(body: ConsentBody): Promise<unknown>;
  };
  runner: { isActive(): boolean; start(items: { itemId: string; meta: JobMeta }[], label: string, autoSubmit: boolean, max?: number): BatchRun };
  meta(i: ApiItem): JobMeta;
  autoSubmit: boolean; // this build may press Submit at all (off in a --submit=off test build)
  tabs: number; // jobs at once on this computer
}
export interface StartPlan {
  queued: ApiItem[]; // PENDING items from Plato
  again?: string[]; // job ids to queue anew ("Run it again")
  covered?: boolean; // told that the tokens cover only part of them, and pressed again
  label: string;
  open: number; // jobs of the last batch still waiting for the seeker or being sent
  mode?: SubmitMode | null; // "Run it again": the submit mode of the batch those jobs came from
}

/** The submit mode chosen on Plato for these jobs' batches: 'review' if any batch says so (never auto-sent by a mix-up),
 *  'auto' if one says auto, null when none carries a mode (old batches). */
export function batchMode(items: { batch?: ApiItem['batch'] }[]): SubmitMode | null {
  const modes = items.map((i) => i.batch?.submit_mode);
  return modes.includes('review') ? 'review' : modes.includes('auto') ? 'auto' : null;
}

export async function beginBatch(d: StartDeps, p: StartPlan) {
  if (d.runner.isActive()) throw new BatchError('active', 'Plato is already applying. Wait for this round to finish.');
  if (p.open) throw new BatchError('active', `Answer or skip the ${p.open} job${p.open === 1 ? '' : 's'} from your last batch first.`);
  const settings = await d.api.settings().catch(() => null); // read now: the seeker may have changed it on Plato
  const mode: SubmitMode = batchMode(p.queued) ?? p.mode ?? settings?.submitMode ?? 'review'; // the batch's own choice first
  const created = p.again?.length ? await d.api.createBatch(p.again, undefined, false, mode, p.covered) : null;
  const all = [...(created?.items ?? []), ...p.queued];
  if (!all.length) throw new BatchError('empty', created?.rejected.length ? 'None of these jobs can be queued again (already queued, applied, or not available).' : 'Nothing to apply to.');
  const run = d.runner.start(all.map((i) => ({ itemId: i.id, meta: d.meta(i) })), p.label, d.autoSubmit, Math.max(MAX_BATCH_JOBS, all.length)); // everything sent from Plato goes in one batch
  await d.api.consent({ decision: 'allow', jobs: all.length, tabs: Math.min(all.length, d.tabs), auto_submit: d.autoSubmit && mode === 'auto', submit_mode: mode }).catch(() => undefined); // the audit log of the go-ahead given on Plato
  return { run, settings, mode, all, rejected: created?.rejected ?? [] };
}
