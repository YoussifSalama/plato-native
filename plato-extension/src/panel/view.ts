import type { AskQuestion, Review, SeekerAnswer } from '../v3/contract';
import type { StopKind } from '../v3/run';
import type { ReconcileAction } from '../core/reconcile';
import type { ReviewState } from '../core/form-review';
import type { BatchRun, Row } from '../core/batch-runner';
import type { ApiItem, PolicyMap, RunSettings } from '../core/types';
import type { Registry } from '../providers/registry';
import { renderChat, type Assistant } from './assistant';
import { icon, type IconName } from './icons';
import { headerSummary, renderBatch, type QuestionGroup } from './batch-view';
import { tabsFor, type Capacity } from '../core/capacity';

/** Jobs at once for this seeker on this computer: their Speed, within what the computer can take. */
export const tabsOf = (s: Pick<PanelState, 'settings' | 'capacity'>) => tabsFor(s.settings?.speed, s.capacity ?? null, 10, s.settings?.tabs);

// Pure rendering: state in, DOM out. Text only (textContent): job titles come
// from third-party listings and must never be parsed as HTML.
// The panel (the owner's board, 23 Dec): the header, one scrolling body, the batch's buttons pinned at the bottom.
// It only shows what is happening: jobs, the CV and how to submit are chosen on Plato before Apply.
export type SessionStep = 'preparing' | 'review' | 'armed' | 'needs-user';
export interface Toast {
  id: number;
  text: string;
  kind?: 'ok' | 'err';
}
export interface PanelState {
  status: 'loading' | 'unpaired' | 'ready';
  error?: string;
  notice?: string;
  toasts: Toast[];
  items: ApiItem[];
  policy?: PolicyMap; // server policy; undefined = unknown = everything blocked
  sessions: Record<string, { step: SessionStep; message?: string; detail?: string; stop?: StopKind; ask?: AskQuestion[]; code?: string }>; // stop/ask: why a v3 run stopped and the questions to draw; code: the error code the seeker can copy
  reviews?: Record<string, Review>; // item id -> the backend's list of what was filled, for a job stopped before Submit
  progress: Record<string, string>; // item id -> the last journal line (what Plato is doing on that page)
  did?: Record<string, { uploaded?: boolean; filled: number }>; // item id -> what this run really put on its form (the steps on its card)
  here?: string; // the item whose tab is the one on screen
  cards: Record<string, ReconcileAction>;
  formReviews?: Record<string, ReviewState>; // engine v2 bookkeeping; not drawn
  pendingOutbox: number;
  busy?: boolean;
  assistant?: Assistant; // the orchestrator chat, opened on demand
  chatOpen?: boolean;
  autoSubmit?: boolean; // this run: Plato presses Submit
  settings?: RunSettings | null;
  access?: boolean; // false: jobs from Plato wait because Chrome has not let Plato open job sites yet (the one button)
  waitingOld?: string[]; // queued from Plato long ago (not just sent): they wait for the seeker's Start here, or Remove
  menuOpen?: boolean;
  asking?: { run: string; done: number; total: number }; // the finished batch's questions, one at a time: how many answered of how many
  given?: Record<string, SeekerAnswer[]>; // item id -> the answers given so far, while it still waits for the rest of its questions
  capacity?: Capacity | null; // what this computer can take (core/capacity.ts); null = not read yet
  run: BatchRun | null; // the batch this panel is applying to (or the last finished one)
  rows: Row[]; // the batch's rows, from the server list and this panel's sessions
  eta?: { ms: number; basis: number } | 'first' | null; // the runner's estimate for the rows
  inMotion?: string[]; // items this panel is driving right now (filling or pressing Submit): no buttons that would start a second run
  autoSubmitPreview?: boolean; // this build may press Submit (production); off: a test build where the person always does
  log?: { at: string; level: 'info' | 'warn' | 'error'; text: string }[];
  showLog?: boolean;
}
export interface BatchActions {
  pause(on: boolean): void; // jobs already open finish; no new one starts until the seeker carries on
  cancelJob(item: ApiItem): void; // one running or queued job
  release(item: ApiItem): void; // an interrupted job this panel no longer holds
  resume(): void; // reattach interrupted jobs whose tab is still open
  answerJob(item: ApiItem, text: string, answers?: SeekerAnswer[]): void; // the answers to Plato's questions (the form's lines, and the structured answers behind them); the job continues
  retry(item: ApiItem): void; // "I did it, continue": run again from where it stopped
  submitNow(item: ApiItem): void; // the seeker's explicit go-ahead: Plato presses Submit on this job
  fixReview(item: ApiItem, changes: { label: string; value: string }[]): void; // values the seeker changed on the review list: Plato puts them on the form and lists again
  checkPage(item: ApiItem): void;
  attest(item: ApiItem): void;
  notSure(item: ApiItem): void;
  notSubmitted(item: ApiItem): void;
  resumeChoice(item: ApiItem, choice: 'profile' | 'tailored'): void;
  watch(item: ApiItem): void; // bring the job's tab to the front
  ticket(item: ApiItem): void; // open the chat on this job's problem
  retryFailed(): void; // "Run it again": the jobs of the finished batch that did not go (failed or let go), as a new batch
  ask(on: boolean): void; // the finished batch: answer its questions one at a time
  answerGroup(g: QuestionGroup, value: string): void; // one answer for every form that asked this question; each form with all its answers continues
  skipMany(items: ApiItem[]): void; // jobs waiting on the seeker that they let go: cancelled before Submit, nothing sent
}
export interface Actions {
  pair(code: string, label: string): void;
  unlink(): void;
  refresh(): void;
  allow(): void; // Chrome's prompt to let Plato open job sites, then the jobs from Plato start
  startOld(): void; // the jobs sent from Plato long ago start now
  dropOld(): void; // ... or leave the queue (nothing was sent)
  menu(open: boolean): void;
  toggleLog(): void;
  chat(open: boolean): void;
  answer(text: string): void; // the seeker's message to the orchestrator chat
  batch: BatchActions;
}

type Child = Node | string | null | false | undefined;
export function h<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  props: { class?: string; text?: string; disabled?: boolean; onclick?: () => void; type?: string; placeholder?: string; id?: string; maxlength?: number; autocomplete?: string; href?: string; attrs?: Record<string, string> } = {},
  ...children: Child[]
) {
  const el = doc.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.text !== undefined) el.textContent = props.text;
  if (props.id) el.id = props.id;
  if (props.type) el.setAttribute('type', props.type);
  if (props.placeholder) el.setAttribute('placeholder', props.placeholder);
  if (props.maxlength) el.setAttribute('maxlength', String(props.maxlength));
  if (props.autocomplete) el.setAttribute('autocomplete', props.autocomplete);
  if (props.href) el.setAttribute('href', props.href);
  if (props.disabled) el.setAttribute('disabled', '');
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) el.setAttribute(k, v);
  if (props.onclick) el.addEventListener('click', props.onclick);
  for (const c of children) if (c) el.append(c);
  return el;
}
export const btn = (doc: Document, text: string, onclick: () => void, cls = 'btn', o: { disabled?: boolean; icon?: IconName; id?: string; label?: string } = {}) =>
  h(doc, 'button', { class: cls, onclick, disabled: o.disabled, id: o.id, type: 'button', ...(o.label && { attrs: { 'aria-label': o.label } }) }, o.icon ? icon(doc, o.icon) : null, text);
// The company tile, as on Plato (web components/board-ui.tsx CompanyTile): its logo, else its website's icon, else initials.
export function avatar(doc: Document, company: string, cls = 'av', job?: { logo?: string | null; icon?: string | null } | null) {
  const name = company.split(' · ')[0]!.trim(); // "Altura · Dubai": the company, not its city
  const words = name.split(/\s+/).filter(Boolean);
  const mark = ((words.length > 1 ? words[0]!.charAt(0) + words[1]!.charAt(0) : name.charAt(0)) || '?').toUpperCase();
  // the board's letter tile: one of eight tints, the same for a company every time
  const tint = `t${[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 8}`;
  const el = h(doc, 'span', { class: `${cls} ${tint}`, text: mark, attrs: { 'aria-hidden': 'true' } });
  const sources = [job?.logo, job?.icon].filter((x): x is string => !!x && x.startsWith('https://'));
  const next = () => {
    const src = sources.shift();
    if (!src) return void (el.classList.replace('img', tint), el.replaceChildren(mark));
    const img = h(doc, 'img', { attrs: { alt: '', src, referrerpolicy: 'no-referrer' } });
    img.addEventListener('error', next);
    el.classList.replace(tint, 'img');
    el.replaceChildren(img);
  };
  if (sources.length) next();
  return el;
}
export const banner = (doc: Document, kind: 'info' | 'warn' | 'err', ico: IconName, title: string | null, text: string, ...acts: Child[]) =>
  h(doc, 'div', { class: `banner ${kind}` }, icon(doc, ico), h(doc, 'div', {}, title ? h(doc, 'strong', { text: title }) : null, text, acts.some(Boolean) ? h(doc, 'div', { class: 'acts' }, ...acts) : null));

export function render(doc: Document, root: HTMLElement, s: PanelState, a: Actions, registry: Registry) {
  // keep the cursor in whatever box the person is typing in across redraws
  const active = doc.activeElement as HTMLInputElement | null;
  const keep = active && root.contains(active) && active.id ? { id: active.id, pos: active.selectionStart } : null;
  const scroll = root.querySelector('.body')?.scrollTop ?? 0;
  root.replaceChildren();
  try {
    renderInner(doc, root, s, a, registry);
  } finally {
    const body = root.querySelector('.body');
    if (body) body.scrollTop = scroll;
    const msgs = root.querySelector('#msgs');
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
    if (keep) {
      const el = doc.getElementById(keep.id) as HTMLInputElement | null;
      if (el) {
        el.focus();
        if (keep.pos !== null && el.setSelectionRange) try { el.setSelectionRange(keep.pos, keep.pos); } catch { /* not a text box */ }
      }
    }
  }
}

// The board's header: the P tile, the name, and on the right where the batch is ("3 sent · 7 left", "Finished").
function header(doc: Document, s: PanelState, a: Actions) {
  const linked = s.status !== 'unpaired';
  const live = !!s.run && s.run.status === 'running';
  const more = h(doc, 'button', { class: 'ibtn', id: 'menu-btn', type: 'button', onclick: () => a.menu(!s.menuOpen), attrs: { 'aria-label': 'Menu', 'aria-expanded': String(!!s.menuOpen) } }, icon(doc, 'more'));
  const sum = linked && s.status === 'ready' ? headerSummary(s) : '';
  return h(doc, 'header', { class: 'hdr' }, h(doc, 'span', { class: `ptile${live ? ' live' : ''}`, text: 'P', attrs: { 'aria-hidden': 'true' } }), h(doc, 'h1', { text: 'Plato Apply' }),
    h(doc, 'span', { class: 'sum num', id: 'summary', text: sum, attrs: { role: 'status' } }), linked ? more : null);
}
function menu(doc: Document, s: PanelState, a: Actions) {
  const item = (text: string, fn: () => void) => h(doc, 'button', { type: 'button', text, onclick: () => (a.menu(false), fn()), attrs: { role: 'menuitem' } });
  return h(doc, 'div', { class: 'menu', id: 'menu', attrs: { role: 'menu' } },
    item('Ask Plato', () => a.chat(true)),
    item(s.showLog ? 'Hide activity log' : 'Activity log', a.toggleLog),
    item('Refresh', a.refresh),
    item('Unlink this browser', a.unlink),
    h(doc, 'p', { class: 'build', text: `build ${__BUILD__}` }));
}
// Screen 04: paste the code from Plato into eight boxes (XXXX-XXXX). Typing moves to the
// next box, Backspace to the previous one, and a pasted code fills them all.
const CODE_LEN = 8;
function connect(doc: Document, s: PanelState, a: Actions) {
  const boxes = Array.from({ length: CODE_LEN }, (_, i) => h(doc, 'input', { class: 'box', id: `code-${i}`, type: 'text', maxlength: 1, autocomplete: 'off', attrs: { 'aria-label': `Code character ${i + 1}`, inputmode: 'text', autocapitalize: 'characters', spellcheck: 'false' } }));
  const code = () => boxes.map((b) => b.value).join('');
  const fill = (from: number, text: string) => {
    const chars = text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN - from).split('');
    chars.forEach((c, k) => { const box = boxes[from + k]; if (box) box.value = c; });
    boxes[Math.min(from + chars.length, CODE_LEN - 1)]?.focus();
  };
  const submit = () => a.pair(`${code().slice(0, 4)}-${code().slice(4)}`, browserName());
  boxes.forEach((b, i) => {
    b.addEventListener('input', () => {
      const v = b.value;
      b.value = '';
      fill(i, v);
    });
    b.addEventListener('paste', (e) => {
      e.preventDefault();
      fill(i, e.clipboardData?.getData('text') ?? '');
    });
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !b.value) boxes[i - 1]?.focus();
      if (e.key === 'Enter' && code().length === CODE_LEN) submit();
    });
  });
  return h(doc, 'div', { class: 'body connect-body' },
    h(doc, 'section', { class: 'connect' },
      s.error ? banner(doc, 'err', 'alert', null, s.error) : null,
      h(doc, 'span', { class: 'mark big', text: 'P' }),
      h(doc, 'h2', { text: 'Connect to your Plato account' }),
      h(doc, 'p', { text: 'Logged in to Plato in this browser? Open Plato and this links itself. Or paste the code from Plato.' }),
      h(doc, 'div', { class: 'boxes', attrs: { role: 'group', 'aria-label': 'Pairing code' } }, ...boxes.slice(0, 4), h(doc, 'span', { class: 'dash', text: '-' }), ...boxes.slice(4)),
      btn(doc, 'Connect', submit, 'btn primary block', { disabled: s.busy, id: 'link' }),
      h(doc, 'div', { class: 'or', text: 'No code yet?' }),
      h(doc, 'a', { class: 'btn block', href: `${__WEB_ORIGIN__}/profile/settings?connect=chrome`, attrs: { target: '_blank', rel: 'noreferrer' } }, 'Get my code from Plato', h(doc, 'span', { text: '→' })),
      h(doc, 'p', { class: 'meta', text: `Opens ${__WEB_ORIGIN__.replace(/^https?:\/\//, '')} in a new tab with your code ready to copy.` })),
    h(doc, 'p', { class: 'foot', text: 'Plato Apply only runs on job application pages.' }));
}
// The name shown on Plato's Extension page, e.g. "Chrome on macOS".
function browserName() {
  const ua = (globalThis.navigator?.userAgent ?? '');
  const os = /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `Chrome on ${os}` : 'This browser';
}

function renderInner(doc: Document, root: HTMLElement, s: PanelState, a: Actions, registry: Registry) {
  root.append(header(doc, s, a));
  if (s.status === 'loading') return void root.append(h(doc, 'div', { class: 'body' }, h(doc, 'div', { class: 'stack' }, h(doc, 'div', { class: 'skel' }), h(doc, 'div', { class: 'skel' }), h(doc, 'div', { class: 'skel' }))));

  if (s.status === 'unpaired') return void root.append(connect(doc, s, a));

  // the one button the panel may show outside the batch: Chrome lets Plato open job sites only after a click
  if (s.access === false) root.append(h(doc, 'div', { class: 'access', id: 'access' }, h(doc, 'span', { text: 'Plato needs your OK to open job sites.' }), btn(doc, 'Allow Plato on job sites', a.allow, 'btn primary sm', { id: 'allow', disabled: s.busy })));
  if (s.menuOpen) root.append(menu(doc, s, a));
  const body = h(doc, 'div', { class: 'body' });
  if (s.menuOpen) body.addEventListener('click', () => a.menu(false)); // a click anywhere else closes the menu
  const stack = h(doc, 'div', { class: 'stack' });
  body.append(stack);
  if (s.error) stack.append(banner(doc, 'err', 'alert', null, s.error));
  if (s.notice) stack.append(banner(doc, 'info', 'sparkle', null, s.notice));
  if (!s.policy) stack.append(banner(doc, 'err', 'wifi', 'Cannot reach Plato', 'Showing the last known state. Nothing is opened or filled until Plato answers again.'));
  else if (!registry.all.some((p) => registry.policyOf(p.id, s.policy) === 'FILL_ONLY')) stack.append(banner(doc, 'warn', 'alert', 'No sites are enabled yet', 'Your queue is kept safely; nothing will be opened or filled.'));
  if (s.pendingOutbox) stack.append(banner(doc, 'info', 'clock', null, `${s.pendingOutbox} update(s) waiting to reach Plato. They are sent in order when you are back online.`));
  if (s.showLog) {
    const box = h(doc, 'section', { class: 'card log', id: 'activity-log' }, h(doc, 'h2', { text: 'Activity log' }));
    for (const e of [...(s.log ?? [])].reverse()) box.append(h(doc, 'p', { class: `log-line ${e.level}` }, h(doc, 'span', { class: 'meta', text: e.at }), e.text));
    if (!s.log?.length) box.append(h(doc, 'p', { class: 'meta', text: 'Nothing yet.' }));
    stack.append(box);
  }
  const view = renderBatch(doc, s, a, registry);
  stack.append(...view.body);
  root.append(body);
  if (view.foot) root.append(view.foot);

  if (s.toasts.length) root.append(h(doc, 'div', { class: 'toasts' }, ...s.toasts.map((t) => h(doc, 'div', { class: `toast${t.kind ? ` ${t.kind}` : ''}`, text: t.text, attrs: { role: 'status' } }))));
  if (s.chatOpen && s.assistant) {
    const running = !!s.run && s.run.status === 'running';
    const close = h(doc, 'button', { class: 'ibtn', type: 'button', onclick: () => a.chat(false), attrs: { 'aria-label': 'Close' } }, icon(doc, 'close'));
    root.append(
      h(doc, 'div', { class: 'scrim', onclick: () => a.chat(false) }),
      h(doc, 'div', { class: 'drawer', id: 'chat', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ask Plato' } },
        h(doc, 'div', { class: 'dh' }, h(doc, 'h2', { text: 'Ask Plato' }), close),
        renderChat(doc, s.assistant, a.answer, running ? 'running' : 'idle')),
    );
  }
}
