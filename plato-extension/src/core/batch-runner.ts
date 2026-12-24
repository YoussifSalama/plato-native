import type { ApiItem } from './types';
import type { SessionStep } from '../panel/view';

// The batch: which items this panel is applying to right now, and what became of each. One batch at a time,
// at most MAX_BATCH_JOBS jobs. The guards live HERE (start throws), not in the buttons that call it.
// Persisted in chrome.storage.session by the caller's store: a reloaded panel picks the batch back up; a browser
// restart loses it (the server's lease sweep then settles the open items; see docs/REDESIGN_SPEC_2026-10-29.md §9.3).
// The server lists only items that still need attention, so terminal outcomes are recorded here when this panel
// causes them; an item that vanishes without a recorded outcome is "gone" (settled elsewhere).
export const MAX_BATCH_JOBS = 10;

export type OutcomeKind = 'submitted' | 'failed' | 'skipped' | 'cancelled' | 'gone';
export interface Outcome {
  kind: OutcomeKind;
  note: string;
  at: number;
  ms?: number; // how long the job ran (start to outcome), for the estimate
}
export interface JobMeta {
  jobId: string;
  title: string;
  company: string;
  provider: string | null;
  logo?: string | null; // the company's logo, else its website's icon (both given by Plato)
  icon?: string | null;
}
export interface BatchRun {
  id: string;
  label: string;
  itemIds: string[];
  meta: Record<string, JobMeta>; // the job behind each item, kept so finished rows still have a name
  autoSubmit: boolean;
  startedAt: number;
  finishedAt: number | null;
  status: 'running' | 'finished';
  paused?: boolean; // the seeker pressed Pause: jobs already open finish, no new one starts
  started: Record<string, number>; // item id -> when this panel opened it
  outcomes: Record<string, Outcome>;
}
export class BatchError extends Error {
  constructor(
    public code: 'active' | 'cap' | 'empty' | 'dup',
    message: string,
  ) {
    super(message);
  }
}

export type RowStatus = 'queued' | 'running' | 'needs' | 'verify' | 'interrupted' | 'elsewhere' | OutcomeKind;
export interface Row {
  itemId: string;
  meta: JobMeta;
  status: RowStatus;
  item?: ApiItem; // the server's view, while it still lists the item
  outcome?: Outcome;
  startedAt?: number;
}
/** What this panel knows beyond the server: which items it holds a session for, and whose tab is still open. */
export interface Live {
  sessions: Record<string, { step: SessionStep; message?: string } | undefined>;
  tabsAlive: Set<string>;
  busy?: Set<string>; // a run of this panel is on it right now: the server dropping it is this run's own doing, its outcome comes next
}
export interface RunStore {
  get(): Promise<BatchRun | null>;
  set(run: BatchRun | null): Promise<void>;
}

// What keeps the batch going. A job waiting for the seeker (needs, verify) has been looped: the batch is finished
// once every job was looped, and what waits is asked at the end (owner, 23 Dec). An interrupted job whose tab is
// still open is picked back up by the panel, so it is still open; one whose tab is gone waits like the rest.
const OPEN: RowStatus[] = ['queued', 'running', 'elsewhere'];

/** The selection before a batch exists: toggling past the cap is refused (false), never silently truncated. */
export function pickToggle<K extends string>(picked: K[], key: K, max = MAX_BATCH_JOBS): { picked: K[]; refused: boolean } {
  if (picked.includes(key)) return { picked: picked.filter((k) => k !== key), refused: false };
  if (picked.length >= max) return { picked, refused: true };
  return { picked: [...picked, key], refused: false };
}

/** Jobs waiting for the seeker: looped, asked at the end of the batch (the panel's WAITING). */
export const WAITING_ROWS: RowStatus[] = ['needs', 'verify', 'interrupted'];
/**
 * Jobs that still belong to this batch, so a new one may not replace it: waiting for the seeker, being sent, or back
 * in the queue holding answers from Plato. A started job back in the queue without answers (its lease ran out while
 * the panel was closed) does not count: it may be picked again in a new batch.
 */
export const openRows = (rows: Row[], o: WebTries) => rows.filter((r) => WAITING_ROWS.includes(r.status) || r.status === 'running' || (r.status === 'queued' && !!r.item && webStartable(r.item, o))).length;
/**
 * A job of this batch that started, then went back to the queue (lease ran out): picked again, it starts over. Also any
 * job still queued once the batch finished (a claim the server took but whose reply was lost never reached markStarted),
 * except a CV the seeker still has to OK on Plato.
 */
export const backInLine = (r: Row, run: BatchRun | null) =>
  r.status === 'queued' && (!!run?.started[r.itemId] || (run?.status === 'finished' && r.item?.held !== 'review')) && !r.item?.web_answer?.answers?.length && !r.item?.web_answer?.go;

type WebTries = { webTried: Set<string>; used: Map<string, string> };
/** Queued with answers from Plato that no run used and no start tried yet (one try per set of answers). */
const webStartable = (i: ApiItem, o: WebTries) => !!webAnswersOf(i, o.used) && !o.webTried.has(`${i.id}:${i.web_answer!.at}`);
/** Answers (or a Try again) given on Plato that no run here used yet, not a skip: the job goes on. */
export const webAnswersOf = (i: ApiItem, used: Map<string, string>) => ((i.web_answer?.answers?.length || i.web_answer?.go) && !i.web_answer.skip && used.get(i.id) !== i.web_answer.at ? i.web_answer : null);

/**
 * The queued jobs that may start now: the running batch's jobs not tried yet, and any job answered on Plato that no
 * run here used (its lease ran out while the panel or Chrome was closed, so it is back in the queue), once per set
 * of answers, whatever this panel remembers of its batch: the server is the source of truth. Nothing while paused.
 */
export function startable(run: BatchRun | null, items: ApiItem[], o: { tried: Set<string>; webTried: Set<string>; used: Map<string, string>; ok: (i: ApiItem) => boolean; busy: (id: string) => boolean }): ApiItem[] {
  if (run?.paused) return [];
  return items.filter((i) => i.state === 'PENDING' && !o.busy(i.id) && o.ok(i) && ((run?.status === 'running' && run.itemIds.includes(i.id) && !o.tried.has(i.id)) || webStartable(i, o)));
}

export function createBatchRunner(store: RunStore, now: () => number = () => Date.now()) {
  let run: BatchRun | null = null;
  const save = () => store.set(run).catch(() => undefined);

  function rowStatus(id: string, items: ApiItem[], live: Live, autoSubmit: boolean): Pick<Row, 'status' | 'item' | 'outcome'> {
    const outcome = run!.outcomes[id];
    if (outcome) return { status: outcome.kind, outcome };
    const item = items.find((i) => i.id === id);
    if (!item) return { status: live.busy?.has(id) ? 'running' : 'gone' };
    const sess = live.sessions[id];
    // VERIFY waits for the person's word, whichever browser armed it: any linked browser may settle it.
    if (item.state === 'VERIFY') return { status: 'verify', item };
    if (item.mine === false) return { status: 'elsewhere', item };
    if (item.state === 'PENDING') return { status: 'queued', item };
    if (!sess) return { status: 'interrupted', item }; // open on the server, not in this panel: a reload or a lost tab
    if (item.state === 'NEEDS_USER' || sess.step === 'needs-user') return { status: 'needs', item };
    if (item.state === 'AWAITING_SUBMIT') return { status: autoSubmit && sess.step !== 'armed' && sess.message !== 'submit_failed' ? 'running' : 'needs', item }; // Plato is pressing Submit (or fixing a field); 'armed': it stopped for the seeker (a review, or auto-submit off), or could not press it
    return { status: 'running', item };
  }

  const api = {
    current: () => run,
    async restore() {
      run = await store.get().catch(() => null);
      return run;
    },
    isActive: () => !!run && run.status === 'running',
    /** Refused while a batch is active, above the cap (jobs already queued on Plato pass their own), empty, or with a repeated job. */
    start(items: { itemId: string; meta: JobMeta }[], label: string, autoSubmit: boolean, max = MAX_BATCH_JOBS): BatchRun {
      if (run && run.status === 'running') {
        const left = run.itemIds.filter((id) => !run!.outcomes[id]).length;
        throw new BatchError('active', `A batch is already running (${left} of ${run.itemIds.length} still to go). Wait for it to finish.`);
      }
      if (!items.length) throw new BatchError('empty', 'Pick at least one job.');
      if (items.length > max) throw new BatchError('cap', `A batch holds at most ${max} jobs.`);
      if (new Set(items.map((i) => i.itemId)).size !== items.length || new Set(items.map((i) => i.meta.jobId)).size !== items.length) throw new BatchError('dup', 'A job can only be in a batch once.');
      run = { id: `run-${now().toString(36)}`, label, itemIds: items.map((i) => i.itemId), meta: Object.fromEntries(items.map((i) => [i.itemId, i.meta])), autoSubmit, startedAt: now(), finishedAt: null, status: 'running', started: {}, outcomes: {} };
      void save();
      return run;
    },
    /**
     * The batch record is gone (a browser restart) but the server still lists open items: show them as the batch,
     * so nothing runs unseen. No guards: this is what already exists, not a new batch.
     */
    adopt(items: { itemId: string; meta: JobMeta }[], label: string, autoSubmit: boolean): BatchRun | null {
      if (run || !items.length) return run;
      run = { id: `run-${now().toString(36)}`, label, itemIds: items.map((i) => i.itemId), meta: Object.fromEntries(items.map((i) => [i.itemId, i.meta])), autoSubmit, startedAt: now(), finishedAt: null, status: 'running', started: {}, outcomes: {} };
      void save();
      return run;
    },
    /** Jobs sent from Plato while a batch runs join it: one line, one batch. Returns how many were new. */
    add(items: { itemId: string; meta: JobMeta }[], answered = false): number {
      // answered: jobs answered on Plato that start now; a finished batch takes them in too (a row, looped, the badge)
      if (!run || (run.status !== 'running' && !(answered && run.status === 'finished'))) return 0;
      const jobs = new Set(run.itemIds.filter((id) => !run!.outcomes[id]).map((id) => run!.meta[id]!.jobId)); // a job that ended here may be tried again as a new item
      const fresh = items.filter((i) => !run!.itemIds.includes(i.itemId) && !jobs.has(i.meta.jobId));
      for (const i of fresh) {
        run.itemIds.push(i.itemId);
        run.meta[i.itemId] = i.meta;
      }
      if (fresh.length) void save();
      return fresh.length;
    },
    pause(on: boolean) {
      if (!run || run.status !== 'running') return;
      run.paused = on;
      void save();
    },
    has: (id: string) => !!run && run.itemIds.includes(id),
    markStarted(id: string) {
      if (!run || !run.itemIds.includes(id) || run.started[id]) return;
      run.started[id] = now();
      void save();
    },
    /**
     * An outcome this panel caused (or saw). The first one wins: an item never changes its mind. Only "gone", a guess made
     * when a refresh sees the item missing before this panel wrote down why, gives way to what really happened.
     */
    record(id: string, kind: OutcomeKind, note: string) {
      if (!run || !run.itemIds.includes(id) || (run.outcomes[id] && (run.outcomes[id].kind !== 'gone' || kind === 'gone'))) return;
      const st = run.started[id];
      run.outcomes[id] = { kind, note: note.slice(0, 300), at: now(), ...(st && { ms: now() - st }) };
      void save();
    },
    /** Every row of the batch from what the server lists now and what this panel holds. Pure. */
    rows(items: ApiItem[], live: Live): Row[] {
      if (!run) return [];
      return run.itemIds.map((id) => ({ itemId: id, meta: run!.meta[id]!, startedAt: run!.started[id], ...rowStatus(id, items, live, run!.autoSubmit) }));
    },
    /**
     * After every refresh: an item the server no longer lists and this panel never settled is "gone"; the batch is
     * finished once every job was looped: none in line, none running. What waits for the seeker does not hold it open.
     */
    settle(items: ApiItem[], live: Live): Row[] {
      if (!run) return [];
      for (const id of run.itemIds) if (!run.outcomes[id] && !live.busy?.has(id) && !items.some((i) => i.id === id)) api.record(id, 'gone', 'Settled outside this panel (another browser, or the Plato web app).');
      const rows = api.rows(items, live);
      if (run.status === 'running' && !rows.some((r) => (OPEN.includes(r.status) && !(r.status === 'queued' && r.item?.held === 'review')) || (r.status === 'interrupted' && live.tabsAlive.has(r.itemId)))) { // a CV the seeker wants to check first waits for the end too
        run.status = 'finished';
        run.finishedAt = now();
        void save();
      }
      return rows;
    },
    /** The queued rows' ids: what "Stop batch" asks the server to drop. */
    queued: (rows: Row[]) => rows.filter((r) => r.status === 'queued').map((r) => r.itemId),
    /** The estimate: the median of this batch's finished runs, over what is still queued or running, `slots` at a time. */
    eta(rows: Row[], slots: number): { ms: number; basis: number } | 'first' | null {
      const done = rows.flatMap((r) => (r.outcome?.ms && r.outcome.kind !== 'cancelled' && r.outcome.kind !== 'gone' ? [r.outcome.ms] : [])).sort((a, b) => a - b);
      const left = rows.filter((r) => r.status === 'queued' || r.status === 'running');
      if (!left.length) return null;
      if (!done.length) return 'first';
      const median = done[Math.floor(done.length / 2)]!;
      const t = now();
      const running = left.filter((r) => r.status === 'running').map((r) => Math.max(0, median - (t - (r.startedAt ?? t))));
      const queued = left.length - running.length;
      return { ms: Math.max(0, ...running) + Math.ceil(queued / Math.max(1, slots)) * median, basis: done.length };
    },
    clear() {
      run = null;
      void save();
    },
  };
  return api;
}
export type BatchRunner = ReturnType<typeof createBatchRunner>;
