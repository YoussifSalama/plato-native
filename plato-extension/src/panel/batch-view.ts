import type { Row, RowStatus } from '../core/batch-runner';
import type { ApiItem } from '../core/types';
import type { Registry } from '../providers/registry';
import type { AskQuestion } from '../v3/contract';
import { icon } from './icons';
import { avatar, banner, btn, h, type Actions, type BatchTab, type PanelState } from './view';
import { renderAskForm } from './ask-form';
import { renderReviewCard } from './review-card';
import { ALREADY_APPLIED, askFallback, type StopKind } from '../v3/run';

// The Applying view, board 3c "Plato Apply fills the form": while a round runs, one screen with the status bar
// (Applying 4 of 10, Pause), the job Plato is on with its steps, what needs the seeker, what waits its turn and what
// is done today. A finished round opens on its Summary. Every stop the engine can make keeps its own card (review
// before Submit, human checks, sign-ins, errors, the resume choice, verify, interrupted). Nothing here is a button
// that submits by itself: "Submit for me" and "Looks right, submit" are the seeker's go-ahead for one job.
// The words a job seeker reads: what happened to the job, not the engine's state names.
const LABEL: Record<RowStatus, string> = { queued: 'Waiting', running: 'Applying', needs: 'Needs you', verify: 'Check if it went', interrupted: 'Paused', elsewhere: 'In your other browser', submitted: 'Sent', failed: 'Didn’t go through', skipped: 'Skipped', cancelled: 'Removed', gone: 'Done elsewhere' };
const NEEDS_TEXT: Record<string, string> = {
  login: 'Log in on the site yourself, then continue.',
  mfa: 'Complete the site’s verification yourself, then continue.',
  captcha: 'Complete the human check yourself, then continue.',
  questions: 'The form asks something Plato cannot answer.',
};
// ponytail: a flat 8 minutes per form filled by hand (the design's figure); a measured average when we have one.
const MINUTES_PER_FORM = 8;
const NEEDS: RowStatus[] = ['needs', 'verify', 'interrupted'];
const LINE: RowStatus[] = ['queued', 'elsewhere'];
export const fmtDur = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
};
const isHumanStep = (why: string) => /captcha|human check|sign in|log in|verification|solve it/i.test(why);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A finished round's sub-tab: the seeker's pick for it, else its Summary. */
export const batchTab = (s: PanelState): BatchTab => (s.run && s.batchTab?.run === s.run.id ? s.batchTab.tab : 'summary');

export function renderBatch(doc: Document, s: PanelState, a: Actions, registry: Registry): Node[] {
  const run = s.run;
  if (!run)
    return [h(doc, 'div', { class: 'empty card' }, h(doc, 'span', { class: 'eico' }, icon(doc, 'inbox')), h(doc, 'h3', { text: 'Not applying to anything yet' }), h(doc, 'p', { text: 'Pick jobs here or on Plato, and Plato fills and sends the applications for you.' }), btn(doc, 'Find jobs', () => a.view('jobs'), 'btn primary'))];
  const rows = s.rows;
  const needs = rows.filter((r) => NEEDS.includes(r.status));
  if (run.status === 'finished') {
    // Two sub-tabs, both drawn and one hidden, so a half-typed answer survives a switch.
    const tab = batchTab(s);
    const section = (k: BatchTab, id: string, ...children: Node[]) => {
      const el = h(doc, 'div', { class: 'bsection', id }, ...children);
      if (tab !== k) el.hidden = true;
      return el;
    };
    const sub = (k: BatchTab, text: string) => h(doc, 'button', { type: 'button', id: `bsub-${k}`, onclick: () => a.batch.tab(k), attrs: { role: 'tab', 'aria-selected': String(tab === k) } }, text, k === 'jobs' ? h(doc, 'span', { class: 'n num', text: String(rows.length) }) : null);
    return [
      h(doc, 'nav', { class: 'bsub', attrs: { role: 'tablist', 'aria-label': 'This round' } }, sub('summary', 'Summary'), sub('jobs', 'Job by job')),
      section('summary', 'bsection-summary', summary(doc, s, a)),
      section('jobs', 'bsection-jobs', ...needsYou(doc, s, a, registry, needs), ...ended(doc, s, a, registry)),
    ];
  }
  const out: Node[] = [bar(doc, s, a, needs.length)];
  if (s.stopArmed)
    out.push(banner(doc, 'warn', 'alert', 'Stop applying?', 'What was sent stays sent. Jobs in progress stop before they are sent; one already at the Send button waits for you to decide.',
      btn(doc, 'Stop applying', () => a.batch.stop('yes'), 'btn danger sm', { disabled: s.busy, id: 'stop-yes' }), btn(doc, 'Keep going', () => a.batch.stop('no'), 'btn sm', { id: 'stop-no' })));
  const interrupted = rows.filter((r) => r.status === 'interrupted');
  if (interrupted.length)
    out.push(banner(doc, 'warn', 'alert', `${plural(interrupted.length, 'job is', 'jobs are')} paused`, 'Plato lost track of them (the panel reloaded or a tab closed). Nothing was sent. Pick them up to carry on, or let them go.',
      btn(doc, 'Pick them up', a.batch.resume, 'btn primary sm', { disabled: s.busy, id: 'resume-batch' }), btn(doc, 'Let them go', () => interrupted.forEach((r) => r.item && a.batch.release(r.item)), 'btn sm', { disabled: s.busy })));
  for (const r of rows.filter((x) => x.status === 'running')) out.push(nowCard(doc, r, s, a));
  const toCheck = rows.filter((r) => r.item?.held === 'review').length;
  if (toCheck)
    out.push(h(doc, 'section', { class: 'platocard', id: 'check-cvs' }, h(doc, 'strong', { text: `${plural(toCheck, 'CV is', 'CVs are')} ready for you to check` }), h(doc, 'p', { text: `Plato applies to ${toCheck === 1 ? 'this job' : 'these jobs'} once you approve ${toCheck === 1 ? 'it' : 'them'}.` }),
      h(doc, 'a', { class: 'btn primary', href: `${__WEB_ORIGIN__}/jobs/review`, attrs: { target: '_blank', rel: 'noreferrer' } }, toCheck === 1 ? 'Check the CV' : 'Check the CVs')));
  out.push(...needsYou(doc, s, a, registry, needs), ...upNext(doc, s, a, registry), ...doneToday(doc, s));
  if (!s.stopArmed) out.push(h(doc, 'div', { class: 'quiet' }, btn(doc, 'Stop applying', () => a.batch.stop('ask'), 'btn ghost sm', { disabled: s.busy, id: 'stop-batch' })));
  return out;
}

const strip = (doc: Document, rows: Row[]) => h(doc, 'div', { class: 'strip' }, ...rows.map((r) => h(doc, 'i', { class: r.status, attrs: { title: `${r.meta.company}: ${LABEL[r.status]}` } })));

// The status bar: which job of how many, the time left, and Pause (open jobs finish; no new one starts).
function bar(doc: Document, s: PanelState, a: Actions, needs: number) {
  const run = s.run!;
  const n = (...st: RowStatus[]) => s.rows.filter((r) => st.includes(r.status)).length;
  const total = run.itemIds.length;
  const done = s.rows.filter((r) => !!r.outcome).length;
  const running = n('running');
  const making = s.rows.filter((r) => r.item?.held === 'tailoring').length;
  const text = run.paused ? (running ? `Pausing after ${running === 1 ? 'this job' : `these ${running} jobs`}` : `Paused · ${done} of ${total} done`)
    : running ? `Applying ${Math.min(total, done + running)} of ${total}`
    : making ? `Tailoring ${plural(making, 'CV')}`
    : needs || s.rows.some((r) => r.item?.held === 'review') ? `Waiting for you · ${done} of ${total} done`
    : n('queued') ? `Starting · ${done} of ${total} done` : `Finishing up · ${done} of ${total} done`;
  const eta = s.eta;
  const sub = !s.policy ? 'Estimate paused while offline.' : run.paused ? 'No new job starts until you carry on.'
    : eta === 'first' ? (running ? 'Time left shows after the first job' : null)
    : eta ? `About ${fmtDur(eta.ms)} left` : null;
  return h(doc, 'section', { class: `wbar${run.paused ? ' off' : ''}`, id: 'batch-head' },
    h(doc, 'i', { class: 'dot', attrs: { 'aria-hidden': 'true' } }),
    h(doc, 'span', { class: 't' }, h(doc, 'b', { class: 'num', text, attrs: { role: 'status' } }), sub ? h(doc, 'small', { class: 'num', text: sub }) : null),
    btn(doc, run.paused ? 'Carry on' : 'Pause', () => a.batch.pause(!run.paused), run.paused ? 'btn primary sm' : 'btn sm', { icon: run.paused ? 'play' : 'pause', id: 'pause-batch' }));
}

// The batch is over: how many went, what is still open for the seeker, and where the applications are.
function summary(doc: Document, s: PanelState, a: Actions) {
  const run = s.run!;
  const rows = s.rows;
  const n = (...st: RowStatus[]) => rows.filter((r) => st.includes(r.status)).length;
  const total = run.itemIds.length;
  const sentN = n('submitted');
  const failed = n('failed');
  const waiting = n('verify');
  const open = n(...NEEDS);
  const out = (cls: string, k: number, text: string) => h(doc, 'div', { class: `out ${cls}` }, h(doc, 'b', { class: 'num', text: String(k) }), h(doc, 'span', { text }));
  const notSent = rows.filter((r) => r.outcome && r.status !== 'submitted').length;
  const sub = open
    ? `${plural(open, 'job is', 'jobs are')} still waiting for you. You can still send ${open === 1 ? 'it' : 'them'}.`
    : notSent ? `${plural(notSent, 'job was', 'jobs were')} not sent. Job by job shows why.` : 'All of them are in Applications on Plato.';
  // the design's list: the first jobs with how each ended; "Show all" opens the Sent tab with every one
  const done = [...rows].sort((x, y) => (x.status === 'submitted' ? 1 : 0) - (y.status === 'submitted' ? 1 : 0)); // what did not go, first
  const ended = (r: Row) => r.status === 'submitted' ? ['ok', 'Sent'] : r.status === 'failed' ? ['err', 'Didn’t go through'] : NEEDS.includes(r.status) ? ['warn', 'Needs you'] : ['', LABEL[r.status]];
  return h(doc, 'section', { class: 'card summary', id: 'batch-summary' },
    h(doc, 'div', { class: 'sumtop' },
      h(doc, 'span', { class: 'ring' }, icon(doc, 'check')),
      h(doc, 'p', { class: 'eyebrow', text: 'All done' }),
      h(doc, 'h2', { class: 'num', text: waiting ? `Done. ${plural(waiting, 'job')} to check` : sentN === total ? `All ${total} sent` : `${sentN} of ${total} sent` }),
      h(doc, 'p', { class: 'sub2', text: sub })),
    open ? h(doc, 'button', { type: 'button', class: 'openq', id: 'answer-open', onclick: () => a.batch.tab('jobs') }, h(doc, 'span', { text: `Finish the last ${open === 1 ? 'one' : open}` }), h(doc, 'b', { text: 'Open' })) : null,
    h(doc, 'div', { class: 'endlist' },
      ...done.slice(0, 3).map((r) => h(doc, 'div', { class: 'mini', attrs: { 'data-item': r.itemId } }, tile(doc, r), h(doc, 'span', { class: 't' }, h(doc, 'strong', { text: r.meta.title }), h(doc, 'span', { text: r.meta.company })), h(doc, 'span', { class: `ended ${ended(r)[0]}`, text: ended(r)[1]! }))),
      total > 3 ? h(doc, 'button', { type: 'button', class: 'showall', id: 'show-all', onclick: () => a.batch.tab('jobs') }, `Show all ${total}`) : null),
    h(doc, 'p', { class: 'sub num', text: `${sentN} of ${total} application${total === 1 ? '' : 's'} sent · ${fmtDur((run.finishedAt ?? Date.now()) - run.startedAt)} · ${run.label}${sentN ? ` · about ${sentN * MINUTES_PER_FORM} min saved` : ''}` }),
    strip(doc, rows),
    h(doc, 'div', { class: 'outs' }, out('ok', sentN, 'Sent'), out(failed ? 'err' : '', failed, 'Didn’t go through'), out('', n('skipped', 'cancelled', 'gone'), 'Skipped')),
    h(doc, 'a', { class: 'btn block primary big', href: `${__WEB_ORIGIN__}/applications`, attrs: { target: '_blank', rel: 'noreferrer', id: 'see-applications' } }, 'See my applications', icon(doc, 'ext')),
    h(doc, 'div', { class: 'acts' }, btn(doc, 'Apply to more jobs', a.batch.newBatch, 'btn', { icon: 'arrow', id: 'new-batch' }), failed ? btn(doc, failed === 1 ? 'Try the one that didn’t go' : `Try the ${failed} that didn’t go`, a.batch.retryFailed, 'btn', { id: 'retry-failed' }) : null));
}

const tile = (doc: Document, r: Row) => avatar(doc, r.item?.job?.company ?? r.meta.company, 'av', r.item?.job ?? r.meta);

/** The steps of the job Plato is on, from what this run really did: the ones behind it, then the one it is at. */
export function stepsOf(r: Row, s: PanelState): string[] {
  const sess = s.sessions[r.itemId];
  if (!sess || sess.step === 'preparing') return ['Opening the application page'];
  const did = s.did?.[r.itemId];
  const cv = did?.uploaded ? [r.item?.resume_choice === 'tailored' ? 'Uploaded your tailored CV' : 'Uploaded your CV'] : [];
  const n = did?.filled ?? 0;
  const sending = r.item?.state === 'AWAITING_SUBMIT' || sess.step === 'armed';
  return ['Opened the application page', ...cv, ...(sending ? [n ? `Filled ${plural(n, 'field')} from your profile` : 'Filled the form from your profile', 'Submitting'] : [n ? `Filling the form · ${plural(n, 'field')} so far` : 'Filling the form'])];
}

function nowCard(doc: Document, r: Row, s: PanelState, a: Actions) {
  const item = r.item;
  const here = s.here === r.itemId;
  const steps = stepsOf(r, s);
  const el = h(doc, 'section', { class: 'now', attrs: { 'data-item': r.itemId } },
    h(doc, 'div', { class: 'who' }, tile(doc, r), h(doc, 'span', { class: 't' }, h(doc, 'strong', { text: item?.job?.title ?? r.meta.title }), h(doc, 'span', { text: `${item?.job?.company ?? r.meta.company}${here ? ' · this tab' : ''}` }))),
    h(doc, 'ol', { class: 'moments' }, ...steps.map((m, i) => { const on = i === steps.length - 1; return h(doc, 'li', { class: on ? 'on' : 'done' }, on ? h(doc, 'i', { class: 'spin' }) : icon(doc, 'check'), h(doc, 'span', { text: m })); })));
  if (item) {
    const acts = h(doc, 'div', { class: 'rowacts' });
    if (!here) acts.append(btn(doc, 'Go to that tab', () => a.batch.watch(item), 'btn ghost sm', { disabled: s.busy }));
    if (item.state !== 'AWAITING_SUBMIT') acts.append(btn(doc, 'Cancel this job', () => a.batch.cancelJob(item), 'btn ghost sm', { disabled: s.busy }));
    if (acts.childElementCount) el.append(acts);
  }
  return el;
}

function blockedWhy(item: ApiItem | undefined, s: PanelState, registry: Registry) {
  if (!item) return null;
  if (!item.provider || registry.policyOf(item.provider, s.policy) !== 'FILL_ONLY') return 'Not available: this site is not enabled for Plato yet.';
  if (!registry.get(item.provider)?.adapter) return 'Not available yet: nothing is built for this site.';
  return null;
}

// What waits its turn, folded: how many on the line, each job inside. Kept open across redraws.
let lineOpen = false;
function upNext(doc: Document, s: PanelState, a: Actions, registry: Registry): Node[] {
  const line = s.rows.filter((r) => LINE.includes(r.status));
  if (!line.length) return [];
  const why = (r: Row) => r.status === 'elsewhere' ? 'In your other browser' : r.item?.held === 'tailoring' ? 'Its CV is being tailored' : r.item?.held === 'review' ? 'Waiting for your OK on its CV' : blockedWhy(r.item, s, registry);
  const el = h(doc, 'details', { class: 'fold upnext', id: 'up-next' },
    h(doc, 'summary', {}, 'Up next', h(doc, 'span', { class: 'n num', text: String(line.length) }), icon(doc, 'chev', 'ico chev')),
    h(doc, 'div', { class: 'minilist' }, ...line.map((r) => {
      const item = r.item;
      const title = item?.job?.title ?? r.meta.title;
      return h(doc, 'div', { class: 'mini', attrs: { 'data-item': r.itemId } }, tile(doc, r),
        h(doc, 'span', { class: 't' }, h(doc, 'strong', { text: title }), h(doc, 'span', { text: [item?.job?.company ?? r.meta.company, why(r)].filter(Boolean).join(' · ') })),
        item && r.status === 'queued' ? h(doc, 'button', { type: 'button', class: 'ibtn', onclick: () => a.batch.cancelJob(item), disabled: s.busy, attrs: { 'aria-label': `Remove ${title}`, title: 'Remove' } }, icon(doc, 'close')) : h(doc, 'span'));
    })));
  el.open = lineOpen;
  el.addEventListener('toggle', () => (lineOpen = el.open));
  return [el];
}

const ENDED: Record<string, string> = { submitted: 'sent', failed: 'didn’t go through', skipped: 'skipped', cancelled: 'removed', gone: 'done elsewhere' };
// Done today: every job that ended in this browser today, newest first; what did not go says why.
function doneToday(doc: Document, s: PanelState): Node[] {
  const done = s.today ?? [];
  if (!done.length) return [];
  return [h(doc, 'section', { class: 'done', id: 'done-today' }, h(doc, 'span', { class: 'eyebrow', text: 'Done today' }),
    ...done.map((d) => h(doc, 'div', { class: `dl ${d.kind}`, attrs: { 'data-item': d.itemId } }, h(doc, 'time', { class: 'num', text: new Date(d.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }), h(doc, 'span', {}, `${d.company || d.title} · ${ENDED[d.kind] ?? d.kind}`, d.kind === 'submitted' ? null : h(doc, 'small', { text: d.note })))))];
}

// Job by job, after the round: what went, then what did not, each with what happened.
function ended(doc: Document, s: PanelState, a: Actions, registry: Registry): Node[] {
  const done = s.rows.filter((r) => !!r.outcome);
  const group = (title: string, rs: Row[]) => (rs.length ? [h(doc, 'div', { class: 'sect' }, title, h(doc, 'span', { class: 'n num', text: `· ${rs.length}` })), ...rs.map((r) => row(doc, r, s, a, registry))] : []);
  return [...group('Sent', done.filter((r) => r.status === 'submitted').sort((x, y) => y.outcome!.at - x.outcome!.at)), ...group('Not sent', done.filter((r) => r.status !== 'submitted'))];
}

// The questions behind a stop, when the stop is only questions: the jobs asking the same ones share one answer.
const askOf = (r: Row, s: PanelState): AskQuestion[] | null => {
  const sess = s.sessions[r.itemId];
  if (r.status !== 'needs' || !r.item || !sess?.ask?.length || sess.message === 'resume' || r.item.state === 'AWAITING_SUBMIT') return null;
  return (sess.stop ?? 'ask') === 'ask' ? sess.ask : null;
};
/** A question's words, normalised: the same question on two forms matches. */
export const askLabel = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const askKey = (qs: AskQuestion[]) => qs.map((q) => askLabel(q.label)).sort().join(' | ');

// Needs you: the jobs waiting on the seeker, the rest carries on. Same questions on several forms: one card, one answer, all of them go.
function needsYou(doc: Document, s: PanelState, a: Actions, registry: Registry, needs: Row[]): Node[] {
  const groups = new Map<string, Row[]>();
  for (const r of needs) {
    const qs = askOf(r, s);
    if (qs) groups.set(askKey(qs), [...(groups.get(askKey(qs)) ?? []), r]);
  }
  const shared = [...groups.entries()].filter(([, rs]) => rs.length > 1);
  const inShared = new Set(shared.flatMap(([, rs]) => rs.map((r) => r.itemId)));
  const rest = needs.filter((r) => !inShared.has(r.itemId));
  return [
    ...shared.map(([key, rs]) => sharedCard(doc, key, rs, s, a)),
    ...rest.map((r) => row(doc, r, s, a, registry)),
  ];
}

function sharedCard(doc: Document, key: string, rows: Row[], s: PanelState, a: Actions) {
  const items = rows.map((r) => r.item!);
  const questions = askOf(rows[0]!, s)!;
  const el = h(doc, 'section', { class: 'jrow needs shared', attrs: { 'data-group': key } },
    h(doc, 'p', { class: 'grp', text: `${plural(rows.length, 'form')} ask the same question${questions.length > 1 ? 's' : ''}` }),
    h(doc, 'div', { class: 'minilist' }, ...rows.map((r) => h(doc, 'div', { class: 'mini', attrs: { 'data-item': r.itemId } }, tile(doc, r), h(doc, 'span', { class: 't' }, h(doc, 'strong', { text: r.item?.job?.title ?? r.meta.title }), h(doc, 'span', { text: r.meta.company })), h(doc, 'span', { class: 'pill needs' }, h(doc, 'i'), 'Waiting')))),
    h(doc, 'div', { class: 'qcard ask' }, h(doc, 'p', { class: 'qt', text: `One answer for all ${rows.length}` }), h(doc, 'p', { class: 'q', text: 'Your answer goes into each of these forms and is kept for the next ones.' }),
      renderAskForm(doc, `group-${rows.map((r) => r.itemId).join('-')}`, questions, { busy: s.busy, submitLabel: `Save and send ${rows.length === 2 ? 'both' : `all ${rows.length}`}`, onSubmit: (text, answers) => a.batch.answerMany(items, text, answers) })),
    h(doc, 'div', { class: 'rowacts' }, btn(doc, `Skip these ${rows.length} jobs`, () => a.batch.skipMany(items), 'btn ghost sm', { disabled: s.busy, id: `skip-group-${rows[0]!.itemId}` })));
  return el;
}

function row(doc: Document, r: Row, s: PanelState, a: Actions, registry: Registry) {
  const item = r.item;
  const sess = s.sessions[r.itemId];
  const title = item?.job?.title ?? r.meta.title;
  const company = item?.job?.company ?? r.meta.company;
  const via = r.meta.provider ? (registry.get(r.meta.provider)?.label ?? r.meta.provider) : '';
  const waits = NEEDS.includes(r.status); // the amber card: who it is about, then the one thing to do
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
        // the kind of stop decides the card: an older engine or backend gives only words, so the words are classified
        const stop: StopKind = sess?.stop ?? (sess?.ask ? 'ask' : isHumanStep(why) ? 'captcha' : /lost the page|could not be reached|internal server error|network error/i.test(why) ? 'error' : ALREADY_APPLIED.test(why) ? 'duplicate' : /refused|did not accept/i.test(why) ? 'refused' : 'ask');
        // the error code: the seeker copies it and sends it to us; GET /admin/errors?code= finds this stop
        const code = (c: string) => {
          const copy = btn(doc, 'Copy', () => void navigator.clipboard.writeText(c).then(() => (copy.textContent = 'Copied')).catch(() => undefined), 'btn ghost sm');
          return h(doc, 'p', { class: 'ecode' }, 'Error code ', h(doc, 'code', { text: c }), copy);
        };
        const card = (title: string, text: string, hint: string | null, ...acts: Node[]) => el.append(h(doc, 'div', { class: `qcard ${stop}` }, h(doc, 'p', { class: 'qt', text: title }), h(doc, 'p', { class: 'q', text }, hint ? h(doc, 'small', { text: hint }) : null), sess?.code ? code(sess.code) : null, acts.length ? h(doc, 'div', { class: 'chips' }, ...acts) : null));
        const open = (cls = 'btn sm') => btn(doc, 'Go to that tab', () => a.batch.watch(item), cls, { disabled: s.busy });
        const again = (text = 'Try again', cls = 'btn primary sm') => btn(doc, text, () => a.batch.retry(item), cls, { disabled: s.busy, id: `continue-${item.id}` });
        switch (stop) {
          case 'ask': {
            // the questions, as a form: pills, lists and boxes by type; a stepper when there are several
            const questions = sess?.ask ?? askFallback(why);
            el.append(h(doc, 'div', { class: 'qcard ask' }, h(doc, 'p', { class: 'qt', text: questions.length > 1 ? `Plato needs ${questions.length} answers from you` : 'Plato needs one answer from you' }),
              sess?.ask ? h(doc, 'p', { class: 'q', text: withCount(why, questions.length) }, h(doc, 'small', { text: 'Plato will not guess these. Your answers go into this application and are kept for the next ones.' })) : null,
              renderAskForm(doc, item.id, questions, { busy: s.busy, onSubmit: (text, answers) => a.batch.answerJob(item, text, answers) })));
            act('Ask Plato', () => a.batch.ticket(item), 'btn ghost sm', 'chat');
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
          default:
            card('Plato stopped and needs a decision', why, 'Try again continues from the page as it is now.', again(), open(), btn(doc, 'Ask Plato', () => a.batch.ticket(item), 'btn ghost sm', { icon: 'chat', disabled: s.busy }));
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

