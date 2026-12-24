import { backInLine, WAITING_ROWS, type Row, type RowStatus } from '../core/batch-runner';
import type { ApiItem } from '../core/types';
import type { Registry } from '../providers/registry';
import type { AskQuestion } from '../v3/contract';
import { icon } from './icons';
import { avatar, btn, h, tabsOf, type Actions, type PanelState } from './view';

import { renderAskForm } from './ask-form';
import { renderReviewCard } from './review-card';
import { ALREADY_APPLIED, askFallback, type StopKind } from '../v3/run';

// The Applying view, the owner's board "Plato Apply panel" (23 Dec): a quiet tool. While a batch runs, a feed: what
// was sent or skipped, one compact card per job Plato is on (several at once), what is still in line; nothing is asked
// mid-batch. When every job has been looped the batch is finished: what waits for the seeker is asked then, each
// question once for every form that asked it, then the end list. Every stop the engine can make keeps its own card
// on the finished screen (review before Submit, human checks, sign-ins, errors, the resume choice, verify).
// Nothing here is a button that submits by itself: "Submit for me" and "Looks right, submit" are the seeker's go-ahead.
// The words a job seeker reads: what happened to the job, not the engine's state names.
const LABEL: Record<RowStatus, string> = { queued: 'Waiting', running: 'Applying', needs: 'Needs you', verify: 'Check if it went', interrupted: 'Paused', elsewhere: 'In your other browser', submitted: 'Sent', failed: 'Didn’t go through', skipped: 'Skipped', cancelled: 'Removed', gone: 'Done elsewhere' };
const NEEDS_TEXT: Record<string, string> = {
  login: 'Log in on the site yourself, then continue.',
  mfa: 'Complete the site’s verification yourself, then continue.',
  captcha: 'Complete the human check yourself, then continue.',
  questions: 'The form asks something Plato cannot answer.',
};
/** Jobs waiting for the seeker: looped, asked at the end of the batch. */
export const WAITING: RowStatus[] = WAITING_ROWS;
export const fmtDur = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
};
const isHumanStep = (why: string) => /captcha|human check|sign in|log in|verification|solve it/i.test(why);
// A stop from the start of a job (the provider's prepare) carries a reason, not a stop kind: one that is not a question
// draws its own card, never an answer box.
const REASON_STOP: Record<string, StopKind> = { site_access: 'access', page_not_ready: 'blocked' };
type Sess = PanelState['sessions'][string];
/** The kind of stop decides the card: an older engine or backend gives only words, so the words are classified. */
const stopOf = (sess: Sess | undefined, why: string): StopKind =>
  sess?.stop ?? (sess?.ask ? 'ask' : REASON_STOP[sess?.message ?? ''] ?? (isHumanStep(why) ? 'captcha' : /lost the page|could not be reached|internal server error|network error/i.test(why) ? 'error' : ALREADY_APPLIED.test(why) ? 'duplicate' : /refused|did not accept/i.test(why) ? 'refused' : 'ask'));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const short = (company: string) => company.split(' · ')[0]!;
const names = (xs: string[]) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// ---- the questions of the batch, grouped: the same question on three forms is asked once ----
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The same question on two forms: the same words, the same kind, the same options (as the server's round-questions.ts). */
// ponytail: label regex; a work permit or a salary answer holds for the job's country (and, for pay, its currency) only
const LOCAL = /authori[sz]|eligib|legally|allowed to work|right to work|permit|visa|sponsor|citizen|nationalit|residen|relocat|locat|based in|commut|salary|compensation|remunerat|\bctc\b|package|\bpay\b|currency|راتب|مرتب|تأشير|تاشير|إقامة|اقامة|جنسي|تصريح عمل/i; // the same as the server's round-questions.ts
const PAY = /salary|compensation|remunerat|\bctc\b|package|\bpay\b|currency|راتب|مرتب/i;
type Where = { country?: string | null; currency?: string | null } | null | undefined;
export const questionKey = (q: Pick<AskQuestion, 'label' | 'type' | 'options'>, where?: Where) =>
  [norm(q.label), q.type, (q.options ?? []).map(norm).sort().join('|'), ...(LOCAL.test(q.label) ? [`${where?.country ?? ''}${PAY.test(q.label) ? `:${where?.currency ?? ''}` : ''}`] : [])].join('#');
export interface QuestionGroup {
  key: string;
  question: AskQuestion;
  asked: { item: ApiItem; id: string }[]; // each form that asked it, with its own question id
}
// The questions behind a stop, when the stop is only questions (an older engine's words-only stop keeps its own card).
const askOf = (r: Row, s: PanelState): AskQuestion[] | null => {
  const sess = s.sessions[r.itemId];
  if (r.status !== 'needs' || !r.item || sess?.step !== 'needs-user' || sess.message === 'resume' || r.item.state === 'AWAITING_SUBMIT') return null;
  if ((sess.stop ?? (sess.ask ? 'ask' : null)) !== 'ask') return null;
  return sess.ask?.length ? sess.ask : askFallback(sess.detail ?? 'What should Plato answer?');
};
/** Every open question of the batch's waiting forms, once each, in the order first asked; answered ones drop out. */
export function groupsOf(s: PanelState): QuestionGroup[] {
  const groups = new Map<string, QuestionGroup>();
  for (const r of s.rows) {
    const qs = askOf(r, s);
    if (!qs) continue;
    const given = new Set([...(s.given?.[r.itemId] ?? []), ...(r.item?.given ?? [])].map((a) => a.id)); // answered here, or on Plato
    for (const q of qs) {
      if (given.has(q.id)) continue;
      const key = questionKey(q, r.item?.job?.where);
      const g = groups.get(key) ?? { key, question: q, asked: [] };
      g.asked.push({ item: r.item!, id: q.id });
      groups.set(key, g);
    }
  }
  return [...groups.values()];
}

export type Phase = 'run' | 'finished' | 'ask' | 'end';
/** Where the batch is: running; finished with jobs waiting (asking their questions); or over. */
export function phaseOf(s: PanelState): Phase {
  if (s.run!.status === 'running') return 'run';
  if (!s.rows.some((r) => WAITING.includes(r.status))) return 'end';
  return s.asking?.run === s.run!.id && groupsOf(s).length ? 'ask' : 'finished';
}

/** Plato can apply on this job's site at all. */
export const supported = (i: ApiItem, s: Pick<PanelState, 'policy'>, registry: Registry) => !!i.provider && registry.policyOf(i.provider, s.policy) === 'FILL_ONLY' && !!registry.get(i.provider)?.adapter;
/** It may open now: a job whose CV is being made, or waits for the seeker's OK, keeps its place in the line. */
export const canStart = (i: ApiItem, s: Pick<PanelState, 'policy'>, registry: Registry) => !i.held && supported(i, s, registry);
/** Sent from Plato and not in the batch running now: the next batch, started by itself. */
// A job this batch already settled while it was still queued (it could not start: failed) is not queued again by itself:
// "Run it again" takes it, never a new batch on the next refresh.
export const queuedItems = (s: Pick<PanelState, 'items' | 'run'>) => s.items.filter((i) => i.state === 'PENDING' && !(s.run && s.run.itemIds.includes(i.id) && (s.run.status === 'running' || s.run.outcomes[i.id])));
/** What starts next by itself: queued from Plato on a site Plato can fill; a CV the seeker still has to OK on Plato waits there (its Apply sends it again). */
export const nextFromPlato = (s: Pick<PanelState, 'items' | 'run' | 'policy'>, registry: Registry) => queuedItems(s).filter((i) => i.held !== 'review' && supported(i, s, registry));

/** Queued on Plato long ago, outside this batch: listed with one Start / Remove. What the panel shows is what those buttons act on. */
export const oldFromPlato = (s: Pick<PanelState, 'items' | 'run' | 'policy'>, registry: Registry, fresh: (i: ApiItem) => boolean) =>
  nextFromPlato(s, registry).filter((i) => !fresh(i) && !s.run?.itemIds.includes(i.id)).map((i) => i.id);

/**
 * "Run it again" at the end of a batch: the jobs that did not go through (failed, cancelled, back in line) plus jobs sent
 * from Plato just now. Jobs queued long ago stay listed for their own Start. `items` go as they are (still queued on the
 * server); `jobIds` get a new queue entry.
 */
export function runAgainPlan(s: Pick<PanelState, 'items' | 'run' | 'policy' | 'rows'>, registry: Registry, fresh: (i: ApiItem) => boolean) {
  const failed = s.rows.filter((r) => r.status === 'failed' || r.status === 'cancelled');
  const stillQueued = failed.flatMap((r) => s.items.filter((i) => i.id === r.itemId && i.state === 'PENDING')); // could not start: the same item goes again (a new batch would refuse it as queued)
  const again = [...s.rows.filter((r) => backInLine(r, s.run) && r.item).map((r) => r.item!), ...stillQueued];
  const jobIds = [...new Set(failed.map((r) => r.meta.jobId))].filter((id) => !again.some((i) => i.job_id === id));
  const sentNow = nextFromPlato({ ...s, run: null }, registry).filter((i) => fresh(i) && !again.some((x) => x.id === i.id));
  return { items: [...again, ...sentNow], again, jobIds, failed };
}

/** How long "just sent from Plato" lasts: an Apply on Plato, or a batch the web made, in the last 15 minutes. */
export const FRESH_MS = 15 * 60_000;
/** Sent just now (it starts by itself), or queued long ago (it waits for the seeker's Start). `sent`: job id -> when Apply was pressed. */
export const sentJustNow = (i: ApiItem, sent: Map<string, number>, now = Date.now()) => now - (sent.get(i.job_id) ?? 0) < FRESH_MS || now - Date.parse(i.batch?.created_at ?? '') < FRESH_MS;

/** The words on the right of the header: "3 sent · 7 left", "3 sent · 2 waiting", "Finished"; nothing before a batch. */
export const headerSummary = (s: PanelState) => (s.run ? summaryOf(s, phaseOf(s)) : '');

/** The panel's body and its pinned footer. Only what is happening: jobs are picked and Apply is pressed on Plato. */
export function renderBatch(doc: Document, s: PanelState, a: Actions, registry: Registry): { body: Node[]; foot: Node | null } {
  const run = s.run;
  if (!run) return idleView(doc, s, a, registry);
  const phase = phaseOf(s);
  const v = phase === 'run' ? runView(doc, s, a) : phase === 'finished' ? finishedView(doc, s, a, registry) : phase === 'ask' ? askView(doc, s, a) : endView(doc, s, a);
  return { body: [h(doc, 'section', { class: `apply ${phase}`, id: `batch-${phase}` }, ...v.body)], foot: v.foot };
}
type View = { body: Node[]; foot: Node | null };
const foot = (doc: Document, col: boolean, ...kids: (Node | null)[]) => (kids.some(Boolean) ? h(doc, 'div', { class: `abar${col ? ' col' : ''}`, id: 'foot' }, ...kids) : null);

// Nothing runs and nothing waits: one quiet line and the way to Plato. Jobs sent from Plato show here while they start.
const qline = (doc: Document, i: ApiItem) => h(doc, 'div', { class: 'fl', attrs: { 'data-item': i.id } }, avatar(doc, i.job?.company ?? '', 'av', i.job), h(doc, 'span', { class: 't' }, h(doc, 'b', { text: i.job?.title ?? 'Job' }), h(doc, 'span', { text: ` · ${short(i.job?.company ?? '')}` })));
/** Queued from Plato long ago: they never start by themselves (they could be weeks old); the seeker starts or removes them. */
const oldOf = (s: PanelState) => s.items.filter((i) => s.waitingOld?.includes(i.id));
const oldButtons = (doc: Document, s: PanelState, a: Actions, n: number) => [
  btn(doc, `Start ${plural(n, 'job')}`, a.startOld, 'btn primary big', { id: 'start-old', disabled: s.busy }),
  btn(doc, n === 1 ? 'Remove it' : 'Remove them', a.dropOld, 'btn', { id: 'drop-old', disabled: s.busy }),
];
function idleView(doc: Document, s: PanelState, a: Actions, registry: Registry): View {
  const old = oldOf(s);
  const next = nextFromPlato(s, registry).filter((i) => !s.waitingOld?.includes(i.id));
  if (!next.length && old.length)
    return {
      body: [h(doc, 'section', { class: 'apply idle', id: 'batch-old' },
        h(doc, 'p', { class: 'intro', text: `${plural(old.length, 'job')} you sent from Plato earlier ${old.length === 1 ? 'is' : 'are'} still waiting. ${old.length === 1 ? 'It starts' : 'They start'} only when you say so.` }),
        ...old.map((i) => qline(doc, i)))],
      foot: foot(doc, true, ...oldButtons(doc, s, a, old.length)),
    };
  if (next.length)
    return {
      body: [h(doc, 'section', { class: 'apply idle', id: 'batch-idle' },
        h(doc, 'p', { class: 'intro', text: s.access === false ? `${plural(next.length, 'job')} from Plato ${next.length === 1 ? 'is' : 'are'} ready. They start once Plato may open job sites.` : `Starting ${plural(next.length, 'job')} from Plato…` }),
        ...next.map((i) => qline(doc, i)))],
      foot: null,
    };
  return {
    body: [h(doc, 'section', { class: 'apply idle', id: 'batch-idle' }, h(doc, 'p', { class: 'intro', text: 'Pick jobs on Plato and press Apply. They run here.' }))],
    foot: foot(doc, true, h(doc, 'a', { class: 'btn primary big', id: 'open-jobs', href: `${__WEB_ORIGIN__}/jobs`, attrs: { target: '_blank', rel: 'noreferrer' } }, 'Open my jobs on Plato')),
  };
}

/** The line at the top: "3 sent · 7 left", "3 sent · 2 waiting", "Finished". */
export function summaryOf(s: PanelState, phase: Phase) {
  const sent = s.rows.filter((r) => r.status === 'submitted').length;
  if (phase === 'run') return `${s.run!.paused ? 'Paused · ' : ''}${sent} sent · ${s.rows.filter((r) => !r.outcome).length} left`;
  if (phase !== 'end') return `${sent} sent · ${s.rows.filter((r) => WAITING.includes(r.status)).length} waiting`;
  const again = s.rows.filter((r) => r.status === 'running').length;
  return again ? `${sent} sent · ${again} sending` : 'Finished';
}

const tile = (doc: Document, r: Row, cls = 'av') => avatar(doc, r.item?.job?.company ?? r.meta.company, cls, r.item?.job ?? r.meta);
const titleOf = (r: Row) => r.item?.job?.title ?? r.meta.title;
const companyOf = (r: Row) => r.item?.job?.company ?? r.meta.company;
/** One line of a list: the company tile, "Title · Company", and a tag on the right. */
const line = (doc: Document, r: Row, tag: Node | null, cls = 'fl') =>
  h(doc, 'div', { class: cls, attrs: { 'data-item': r.itemId } }, tile(doc, r), h(doc, 'span', { class: 't' }, h(doc, 'b', { text: titleOf(r) }), h(doc, 'span', { text: ` · ${short(companyOf(r))}` })), tag);
const tagEl = (doc: Document, text: string, cls = '') => h(doc, 'span', { class: `ftag ${cls}`.trim(), text });
const sentMark = (doc: Document) => h(doc, 'span', { class: 'fsent', attrs: { 'aria-label': 'Sent', role: 'img' } }, icon(doc, 'check'));
/** How a job ended, in the board's words. */
const endTag = (doc: Document, r: Row) =>
  r.status === 'submitted' ? tagEl(doc, 'Sent', 'ok') : r.status === 'failed' ? tagEl(doc, 'Didn’t go through', 'err') : r.status === 'running' ? tagEl(doc, 'Sending…', 'now') : r.status === 'queued' ? tagEl(doc, r.item?.held === 'review' ? 'CV to check' : 'Waiting', 'warn') : WAITING.includes(r.status) ? tagEl(doc, 'Waiting', 'warn') : tagEl(doc, 'Skipped');

// ---- run: the feed ----
export const STEPS = ['Opening the job page', 'Filling the form from your profile', 'Sending the application'];
/** Which of the three steps a running job is on, from what this run really did. */
export function stepOf(r: Row, s: PanelState) {
  const sess = s.sessions[r.itemId];
  if (!sess || sess.step === 'preparing') return 0;
  return r.item?.state === 'AWAITING_SUBMIT' || sess.step === 'armed' ? 2 : 1;
}
/** The step's words; while filling, how many fields went in so far. */
export const stepLabel = (r: Row, s: PanelState, i: number) => {
  const n = s.did?.[r.itemId]?.filled ?? 0;
  return i === 1 && n ? `${STEPS[1]} · ${plural(n, 'field')}` : STEPS[i]!;
};

// The CVs the seeker asked to see first: shown at the end like everything else; approved, they go in the next batch.
function cvCard(doc: Document, rows: Row[]) {
  const toCheck = rows.filter((r) => r.status === 'queued' && r.item?.held === 'review').length;
  return toCheck
    ? h(doc, 'section', { class: 'platocard', id: 'check-cvs' }, h(doc, 'strong', { text: `${plural(toCheck, 'CV is', 'CVs are')} ready for you to check` }), h(doc, 'p', { text: `Approve ${toCheck === 1 ? 'it' : 'them'} on Plato and ${toCheck === 1 ? 'the job goes' : 'the jobs go'} in your next batch.` }),
      h(doc, 'a', { class: 'btn primary', href: `${__WEB_ORIGIN__}/jobs/review`, attrs: { target: '_blank', rel: 'noreferrer' } }, toCheck === 1 ? 'Check the CV' : 'Check the CVs'))
    : null;
}

let queueOpen = false; // "N more in line": kept open across redraws
function runView(doc: Document, s: PanelState, a: Actions): View {
  const run = s.run!;
  const rows = s.rows;
  const total = run.itemIds.length;
  const atOnce = Math.min(total, tabsOf(s));
  const out: Node[] = [h(doc, 'p', { class: 'intro', text: `Applying to ${plural(total, 'job')}, ${atOnce > 1 ? `${atOnce} at a time` : 'one at a time'}. Nothing is needed from you until the end.` })];
  const past = rows.filter((r) => r.outcome && r.status !== 'running').sort((x, y) => x.outcome!.at - y.outcome!.at);
  out.push(...past.map((r) => line(doc, r, r.status === 'submitted' ? sentMark(doc) : endTag(doc, r))));
  const now = rows.filter((r) => r.status === 'running');
  out.push(...now.map((r) => nowCard(doc, r, s, a, now.length > 1)));
  // what is still in line, and what already waits for the end (the board counts both)
  const queue = rows.filter((r) => r.status === 'queued' || r.status === 'elsewhere' || WAITING.includes(r.status));
  if (queue.length) {
    const why = (r: Row) => r.status === 'elsewhere' ? 'Other browser' : WAITING.includes(r.status) ? 'At the end' : r.item?.held === 'tailoring' ? 'CV being made' : r.item?.held === 'review' ? 'CV to check' : null;
    const fold = h(doc, 'details', { class: 'fqueue', id: 'queue' },
      h(doc, 'summary', { class: 'qtoggle' }, h(doc, 'span', { text: `${queue.length} more in line` }), h(doc, 'span', { class: 'show', text: 'Show' }), h(doc, 'span', { class: 'hide', text: 'Hide' })),
      ...queue.map((r) => line(doc, r, why(r) ? tagEl(doc, why(r)!) : null)));
    fold.open = queueOpen;
    fold.addEventListener('toggle', () => (queueOpen = fold.open));
    out.push(fold);
  }
  const one = now.length === 1 ? now[0]!.item : undefined;
  return {
    body: out,
    foot: foot(doc, false,
      btn(doc, run.paused ? 'Resume' : 'Pause', () => a.batch.pause(!run.paused), 'btn primary', { id: 'pause-batch', disabled: s.busy }),
      one ? btn(doc, 'Skip this job', () => a.batch.cancelJob(one), 'btn', { id: 'skip-now', disabled: s.busy }) : null),
  };
}

// One job Plato is on. Alone: the board's card with its three steps. Several at once: compact, the step it is on.
function nowCard(doc: Document, r: Row, s: PanelState, a: Actions, compact: boolean) {
  const at = stepOf(r, s);
  const here = s.here === r.itemId;
  const step = (i: number) => h(doc, 'li', { class: i < at ? 'done' : i === at ? 'on' : 'todo' }, i < at ? icon(doc, 'check') : h(doc, 'i'), h(doc, 'span', { text: stepLabel(r, s, i) }));
  return h(doc, 'section', { class: `nowc${compact ? ' compact' : ''}`, attrs: { 'data-item': r.itemId } },
    h(doc, 'div', { class: 'who' }, tile(doc, r, compact ? 'av' : 'av lg'), h(doc, 'span', { class: 't' }, h(doc, 'strong', { text: titleOf(r) }), h(doc, 'span', { text: `${companyOf(r)}${here ? ' · this tab' : ''}` })),
      compact && r.item ? btn(doc, 'Skip', () => a.batch.cancelJob(r.item!), 'btn ghost sm', { disabled: s.busy }) : null),
    h(doc, 'ol', { class: 'steps3' }, ...(compact ? [step(at)] : [0, 1, 2].map(step))));
}

// ---- finished: what waits for the seeker ----
function finishedView(doc: Document, s: PanelState, a: Actions, registry: Registry): View {
  const rows = s.rows;
  const groups = groupsOf(s);
  const asking = new Set(groups.flatMap((g) => g.asked.map((x) => x.item.id)));
  const askRows = rows.filter((r) => asking.has(r.itemId));
  const other = rows.filter((r) => WAITING.includes(r.status) && !asking.has(r.itemId));
  const sent = rows.filter((r) => r.status === 'submitted').length;
  const failed = rows.filter((r) => r.status === 'failed');
  const next = nextFromPlato(s, registry).filter((i) => !s.run!.itemIds.includes(i.id) && !s.waitingOld?.includes(i.id)).length; // sent from Plato meanwhile: the next batch
  const text = [
    askRows.length ? `${plural(askRows.length, 'form')} asked something Plato did not know. Answer ${plural(groups.length, 'quick question')} and ${askRows.length === 1 ? 'it goes' : 'they go'} too.` : null,
    other.length ? `${plural(other.length, 'job needs', 'jobs need')} you: each card below says what to do.` : null,
    failed.length ? `${plural(failed.length, 'job')} didn’t go through.` : null,
    next ? `${plural(next, 'more job')} from Plato ${next === 1 ? 'starts' : 'start'} once these are answered or skipped.` : null,
  ].filter(Boolean).join(' ');
  const out: Node[] = [
    h(doc, 'span', { class: 'bigok', attrs: { 'aria-hidden': 'true' } }, icon(doc, 'check')),
    h(doc, 'h1', { class: 'num', text: `${sent} of ${s.run!.itemIds.length} sent` }),
    h(doc, 'p', { class: 'ftext', text }),
  ];
  if (askRows.length) out.push(h(doc, 'div', { class: 'parked', id: 'parked' }, ...askRows.map((r) => h(doc, 'div', { class: 'pk', attrs: { 'data-item': r.itemId } }, tile(doc, r), h(doc, 'span', { class: 't' }, h(doc, 'strong', { text: titleOf(r) }), h(doc, 'span', { text: short(companyOf(r)) }))))));
  if (other.length) out.push(h(doc, 'div', { class: 'onsite', id: 'on-site' }, ...other.map((r) => row(doc, r, s, a, registry))));
  if (failed.length) out.push(h(doc, 'div', { class: 'fall', id: 'failed-list' }, ...failed.map((r) => line(doc, r, endTag(doc, r)))));
  const cv = cvCard(doc, rows);
  if (cv) out.push(cv);
  return {
    body: out,
    foot: groups.length
      ? foot(doc, true,
        btn(doc, `Answer ${plural(groups.length, 'question')}`, () => a.batch.ask(true), 'btn primary big', { id: 'answer-questions', disabled: s.busy }),
        btn(doc, askRows.length === 1 ? 'Skip this job' : `Skip these ${askRows.length} jobs`, () => a.batch.skipMany(askRows.map((r) => r.item!)), 'btn', { id: 'skip-parked', disabled: s.busy }))
      : null,
  };
}

// ---- ask: one question at a time, one answer for every form that asked it ----
function askView(doc: Document, s: PanelState, a: Actions): View {
  const groups = groupsOf(s);
  const g = groups[0]!;
  const q = g.question;
  const done = s.asking!.done;
  const items = g.asked.map((x) => x.item);
  const by = [...new Set(items.map((i) => short(i.job?.company ?? '') || i.job?.title || 'a job'))];
  const options = q.type === 'boolean' && !q.options?.length ? ['Yes', 'No'] : (q.options ?? []);
  // a pick answers at once (the board); a free answer, several picks or a long list: the question form
  const quick = (q.type === 'choice' || q.type === 'boolean') && options.length > 0 && options.length <= 6 && !q.other;
  return {
    body: [
    h(doc, 'p', { class: 'qcount num', text: `Question ${done + 1} of ${Math.max(s.asking!.total, done + groups.length)}` }),
    h(doc, 'h1', { class: 'qtext', text: q.label }),
    h(doc, 'p', { class: 'qfor', text: `Asked by ${names(by)}` }),
    quick
      ? h(doc, 'div', { class: 'qopts', attrs: { role: 'group', 'aria-label': q.label } }, ...options.map((o) => btn(doc, o, () => a.batch.answerGroup(g, o), 'qopt', { disabled: s.busy })))
      : renderAskForm(doc, `q-${g.asked[0]!.item.id}-${g.asked[0]!.id}`, [q], { busy: s.busy, submitLabel: 'Answer', onSubmit: (_t, answers) => answers[0] && a.batch.answerGroup(g, answers[0].value) }),
    h(doc, 'p', { class: 'qsave', text: 'Plato saves your answer, so no form asks you this again.' }),
    ],
    foot: foot(doc, false, btn(doc, items.length === 1 ? 'Skip this job' : `Skip these ${items.length} jobs`, () => a.batch.skipMany(items), 'btn', { id: 'skip-question', disabled: s.busy })),
  };
}

// ---- end: every job and how it ended ----
const RETRY: RowStatus[] = ['failed', 'cancelled'];
function endView(doc: Document, s: PanelState, a: Actions): View {
  const rows = s.rows;
  const sent = rows.filter((r) => r.status === 'submitted').length;
  const notSent = rows.filter((r) => r.outcome && r.status !== 'submitted').length;
  const failed = rows.some((r) => r.status === 'failed');
  const again = rows.filter((r) => RETRY.includes(r.status) || backInLine(r, s.run)).length;
  const cv = cvCard(doc, rows);
  const old = oldOf(s);
  const oldCard = old.length
    ? h(doc, 'section', { class: 'platocard', id: 'old-jobs' }, h(doc, 'strong', { text: `${plural(old.length, 'job')} sent from Plato earlier ${old.length === 1 ? 'is' : 'are'} still waiting` }), h(doc, 'p', { text: `${old.length === 1 ? 'It starts' : 'They start'} only when you say so.` }),
      h(doc, 'div', { class: 'rowacts' }, ...oldButtons(doc, s, a, old.length).map((b) => ((b.className = b.className.replace(' big', ' sm')), b))))
    : null;
  return {
    body: [
    h(doc, 'span', { class: 'bigok', attrs: { 'aria-hidden': 'true' } }, icon(doc, 'check')),
    h(doc, 'h1', { class: 'num', text: `${sent} of ${s.run!.itemIds.length} sent` }),
    h(doc, 'p', { class: 'ftext', text: notSent ? `${notSent} ${failed ? 'not sent' : 'skipped'}. The rest are in Applications on Plato.` : 'They are all in Applications on Plato.' }),
    h(doc, 'div', { class: 'fall', id: 'end-list' }, ...rows.map((r) => line(doc, r, backInLine(r, s.run) ? tagEl(doc, 'Not finished', 'warn') : endTag(doc, r)))),
    ...(cv ? [cv] : []),
    ...(oldCard ? [oldCard] : []),
    ],
    // "Run it again": what did not go through, as a new batch at once (nothing to pick); hidden when everything went
    foot: foot(doc, true,
      h(doc, 'a', { class: 'btn primary big', id: 'see-applications', href: `${__WEB_ORIGIN__}/applications`, attrs: { target: '_blank', rel: 'noreferrer' } }, 'See my applications'),
      again ? btn(doc, 'Run it again', a.batch.retryFailed, 'btn', { id: 'retry-failed', disabled: s.busy, label: `Run the ${plural(again, 'job')} that did not go through again` }) : null),
  };
}

function row(doc: Document, r: Row, s: PanelState, a: Actions, registry: Registry) {
  const item = r.item;
  const sess = s.sessions[r.itemId];
  const title = item?.job?.title ?? r.meta.title;
  const company = item?.job?.company ?? r.meta.company;
  const via = r.meta.provider ? (registry.get(r.meta.provider)?.label ?? r.meta.provider) : '';
  const waits = WAITING.includes(r.status); // the amber card: who it is about, then the one thing to do
  const el = h(doc, 'section', { class: `jrow${waits ? ' needs' : ''}`, attrs: { 'data-item': r.itemId } });
  if (waits) el.append(h(doc, 'p', { class: 'who' }, h(doc, 'b', { text: `${LABEL[r.status]} · ${company}` }), h(doc, 'span', { text: title })));
  else el.append(h(doc, 'div', { class: 'top' }, tile(doc, r), h(doc, 'span', { class: 't' }, h(doc, 'strong', { text: title }), h(doc, 'span', { text: [company, via && `via ${via}`].filter(Boolean).join(' · ') })),
    h(doc, 'span', { class: `pill ${r.status}` }, h(doc, 'i'), LABEL[r.status])));
  const note = (text: string, cls = '') => el.append(h(doc, 'p', { class: `note ${cls}`.trim(), text }));
  const acts = h(doc, 'div', { class: 'rowacts' });
  const act = (text: string, fn: () => void, cls = 'btn sm', ico?: Parameters<typeof icon>[1]) => acts.append(btn(doc, text, fn, cls, { disabled: s.busy, icon: ico }));

  switch (r.status) {
    case 'needs': {
      if (!item) break;
      if (sess?.message === 'resume') {
        note('This application asks for a resume. Which one should Plato upload?');
        act('Use my profile resume', () => a.batch.resumeChoice(item, 'profile'), 'btn primary sm');
        act('Make one for this job', () => a.batch.resumeChoice(item, 'tailored'));
      } else if (item.state === 'AWAITING_SUBMIT' && s.inMotion?.includes(item.id)) {
        // Plato is already submitting (the seeker approved, or Apply for me): its buttons would start a second run that
        // does nothing (owner, 1 Dec: "Submit now does nothing"). Watch stays.
        note('Plato is submitting this application now.');
        act('Watch', () => a.batch.watch(item), 'btn ghost sm', 'ext');
      } else if (item.state === 'AWAITING_SUBMIT' && sess?.step === 'armed' && s.reviews?.[item.id]) {
        // stopped before Submit with the list of what was filled: the seeker fixes or approves
        el.append(renderReviewCard(doc, item.id, s.reviews[item.id]!, { busy: s.busy, onFix: (changes) => a.batch.fixReview(item, changes), onSubmit: () => a.batch.submitNow(item), onOpen: () => a.batch.watch(item) }));
        act('Check the page', () => a.batch.checkPage(item), 'btn ghost sm');
        act('I submitted it', () => a.batch.attest(item), 'btn ghost sm');
        act('I am not sure', () => a.batch.notSure(item), 'btn ghost sm');
      } else if (item.state === 'AWAITING_SUBMIT') {
        note(sess?.message === 'submit_failed' ? 'Plato tried to submit and could not. Press Submit on the job page yourself, then come back here.' : 'The form is complete. Press Submit on the job page yourself, then come back here.', 'warn');
        if (sess) act('Submit for me', () => a.batch.submitNow(item), 'btn primary sm');
        act('Go to that tab', () => a.batch.watch(item), undefined, 'ext');
        act('Check the page', () => a.batch.checkPage(item));
        act('I submitted it', () => a.batch.attest(item), sess ? 'btn sm' : 'btn primary sm');
        act('I am not sure', () => a.batch.notSure(item));
      } else {
        const why = sess?.detail ?? NEEDS_TEXT[sess?.message ?? ''] ?? 'Plato stopped here and needs you on the page.';
        const stop = stopOf(sess, why);
        // the error code: the seeker copies it and sends it to us; GET /admin/errors?code= finds this stop
        const code = (c: string) => {
          const copy = btn(doc, 'Copy', () => void navigator.clipboard.writeText(c).then(() => (copy.textContent = 'Copied')).catch(() => undefined), 'btn ghost sm');
          return h(doc, 'p', { class: 'ecode' }, 'Error code ', h(doc, 'code', { text: c }), copy);
        };
        const card = (title: string, text: string, hint: string | null, ...acts: Node[]) => el.append(h(doc, 'div', { class: `qcard ${stop}` }, h(doc, 'p', { class: 'qt', text: title }), h(doc, 'p', { class: 'q', text }, hint ? h(doc, 'small', { text: hint }) : null), sess?.code && stop !== 'tokens' && stop !== 'email' ? code(sess.code) : null, acts.length ? h(doc, 'div', { class: 'chips' }, ...acts) : null));
        const open = (cls = 'btn sm') => btn(doc, 'Go to that tab', () => a.batch.watch(item), cls, { disabled: s.busy });
        const again = (text = 'Try again', cls = 'btn primary sm') => btn(doc, text, () => a.batch.retry(item), cls, { disabled: s.busy, id: `continue-${item.id}` });
        switch (stop) {
          case 'ask': {
            // the questions, as a form: pills, lists and boxes by type; a stepper when there are several
            const questions = sess?.ask ?? askFallback(why);
            el.append(h(doc, 'div', { class: 'qcard ask' }, h(doc, 'p', { class: 'qt', text: questions.length > 1 ? `Plato needs ${questions.length} answers from you` : 'Plato needs one answer from you' }),
              sess?.ask ? h(doc, 'p', { class: 'q', text: withCount(why, questions.length) }, h(doc, 'small', { text: 'Plato will not guess these. Your answers go into this application and are kept for the next ones.' })) : null,
              renderAskForm(doc, item.id, questions, { busy: s.busy, onSubmit: (text, answers) => a.batch.answerJob(item, text, answers) })));
            act('Go to that tab', () => a.batch.watch(item), 'btn ghost sm', 'ext');
            act('Skip this job', () => a.batch.skipMany([item]), 'btn ghost sm');
            break;
          }
          case 'captcha':
            card('Do the human check in that tab', why, 'Plato carries on by itself once it is done.', open('btn primary sm'), again('I solved it, continue', 'btn sm'));
            break;
          case 'refused':
            card('The site did not accept the submission', why, 'Plato will not send it again by itself. Look at the page; if it is fine to send, press Submit there yourself.', open(), btn(doc, 'I submitted it', () => a.batch.attest(item), 'btn primary sm', { disabled: s.busy }), btn(doc, 'Try again', () => a.batch.retry(item), 'btn sm', { disabled: s.busy }));
            break;
          case 'duplicate':
            card('This site says you already applied', why, 'Plato has no record of sending it. Did you apply to this job yourself before?', btn(doc, 'Yes, mark it applied', () => a.batch.attest(item), 'btn primary sm', { disabled: s.busy }), btn(doc, 'No, look again', () => a.batch.retry(item), 'btn sm', { disabled: s.busy }), open());
            break;
          case 'error':
            card('Plato hit a problem on its own side', why, 'The job site is not involved; nothing was typed or sent since the last step.', again(), open());
            break;
          case 'site': // an account, a sign-in, an email code or a page Plato cannot place: the seeker acts on the site, then Continue
            card('Plato needs you on the job site', why, 'Plato filled nothing on this page. Continue picks up from the page as it is.', open(), again('Continue'));
            break;
          case 'loop':
            card('Plato was going in circles', why, null, open(), again('Continue'));
            break;
          case 'lost':
            card('Plato lost the job’s tab', why, 'Nothing was sent. Reopen the tab, then continue.', open(), again());
            break;
          case 'access': // a site Plato may not read yet: Chrome asks once, inside this click. Only a job's first page
            // (prepare) proves nothing was filled; after a move to another site mid-application nothing is claimed
            card('Plato needs access to job sites', why, sess?.message === 'site_access' ? 'Chrome asks once. Nothing was filled or sent.' : 'Chrome asks once.', again('Allow Plato on job sites'), open());
            break;
          case 'blocked': // page_not_ready stops before the page is touched; the others (the AI's own "blocked", too many
            // steps, the debugger lost) can come mid-form, after fields were filled or even Submit pressed: no claim there
            card('Plato could not work on this page', why, sess?.message === 'page_not_ready' ? 'A problem with the job’s page, not a question for you. Nothing was filled or sent.' : 'Not a question for you. Look at the job’s tab before you try again: Try again carries on from the page as it is.', open(), again());
            break;
          case 'tokens': // HTTP 402: Try again would only fail the same way; the remedy is a plan or a top-up on Plato
            card('Your Plato tokens ran out', why, 'Get more tokens on Plato, then come back and continue this job.',
              h(doc, 'a', { class: 'btn primary sm', id: `plans-${item.id}`, href: `${__WEB_ORIGIN__}/plans`, attrs: { target: '_blank', rel: 'noreferrer' } }, 'See plans on Plato'),
              btn(doc, 'Continue', () => a.batch.retry(item), 'btn ghost sm', { disabled: s.busy }));
            break;
          case 'email': // 402 email_unverified: the free tokens wait for a confirmed email; Plato's pages show "Send the link again"
            card('Confirm your email to get your free Plato tokens', why, 'Open Plato and confirm your email (it can send the link again), then come back and continue this job.',
              h(doc, 'a', { class: 'btn primary sm', id: `confirm-email-${item.id}`, href: `${__WEB_ORIGIN__}/`, attrs: { target: '_blank', rel: 'noreferrer' } }, 'Confirm my email on Plato'),
              btn(doc, 'Continue', () => a.batch.retry(item), 'btn ghost sm', { disabled: s.busy }));
            break;
          default:
            card('Plato stopped and needs a decision', why, 'Try again continues from the page as it is now.', again(), open());
        }
      }
      break;
    }
    case 'verify':
      if (!item) break;
      if (s.inMotion?.includes(item.id)) {
        note('Plato is still checking the page for a confirmation.');
        act('Watch', () => a.batch.watch(item), 'btn ghost sm', 'ext');
        break;
      }
      note(`Plato cannot tell whether this was sent${item.verify_reason ? ` (${item.verify_reason.replace(/_/g, ' ')})` : ''}. Check the site or your email. Plato will not send it again by itself.`, 'warn');
      act('It was sent', () => a.batch.attest(item), 'btn primary sm');
      act('It was not', () => a.batch.notSubmitted(item));
      act('Check the page', () => a.batch.checkPage(item));
      break;
    case 'interrupted':
      if (!item) break;
      note('Paused: Plato lost track of it (the panel reloaded or the tab closed). It has not been sent.');
      act('Pick it up', a.batch.resume, 'btn primary sm');
      act('Let it go', () => a.batch.release(item));
      break;
    default:
      if (r.outcome) {
        const p = h(doc, 'p', { class: `note${r.status === 'submitted' ? ' ok' : r.status === 'failed' ? ' err' : ''}`, text: r.outcome.note });
        if (r.outcome.ms) p.append(' ', h(doc, 'span', { class: 'meta num', text: `· ${fmtDur(r.outcome.ms)}` }));
        el.append(p);
      }
  }
  if (acts.childElementCount) el.append(acts);
  return el;
}
export type { ApiItem };

// The AI's summary counts the questions itself ("Seven required questions…") and can disagree with the form it asks
// (6): every count of questions in it becomes the real one (owner, 1 Dec).
const NUM = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d+';
const WORD = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
export function withCount(why: string, n: number) {
  return why.replace(new RegExp(`\\b(${NUM})(\\s+(?:required|more|open|other|remaining)?\\s*questions?\\b)`, 'gi'), (_m, num: string, rest: string) => {
    const word = n <= 12 ? WORD[n]! : String(n);
    const shown = /^\d/.test(num) ? String(n) : num[0] === num[0]!.toUpperCase() ? word : word.toLowerCase();
    return `${shown}${n === 1 ? rest.replace(/questions\b/i, 'question') : rest.replace(/question\b/i, 'questions')}`;
  });
}

