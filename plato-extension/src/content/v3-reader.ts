// Engine v3 page reader: the content-script half of the browser use tool members. It reads the page as
// `role "name" state [ref_N]` lines (the tree the model plans on), keeps the ref registry for the tab, sets
// form values, answers where a ref is to press, and says what a ref is (the Submit gate). Nothing here
// presses a control, submits, or sends anything. Ported from the v3 spike driver (scripts/v3-spike/cdp-browser.ts).
import { pageState, type PageState } from '../dom/page-state';
import { deepQueryAll } from '../dom/deep';
import { ownCovers } from './overlay';
import { askedInput, clearAsked, takeNewAsk } from './file-guard';

export interface Point {
  x: number;
  y: number;
}
export interface ElementInfo {
  tag: string;
  type: string;
  text: string;
  role: string;
  isSubmit: boolean;
  isStep?: boolean; // moves the application to its next page (Next, Continue, Save & continue): not the submission
  opensFile?: boolean; // a press would open the device's file picker (a file input, its label, an Upload button by one)
  fileRef?: string; // that file input's ref: file_upload goes there
}
export interface PageInfo {
  url: string;
  title: string;
  width: number;
  height: number;
}
export type V3Op =
  | { op: 'read_page'; filter?: string | null; ref?: string | null }
  | { op: 'find'; query: string }
  | { op: 'page_text' }
  | { op: 'form_input'; ref: string; value: unknown }
  | { op: 'resolve'; ref: string } // scrolls it into view; the point to press
  | { op: 'ready'; ref: string; capMs?: number } // waits until it can really be pressed (in view, visible, enabled, still, not covered)
  | { op: 'describe'; ref?: string; x?: number; y?: number } // what is there (the Submit gate)
  | { op: 'set_file'; ref: string; name: string; mime: string; data: string; doc?: UploadDoc } // base64 bytes into the file input at/near the ref (doc: which one, the resume by default)
  | { op: 'changed' } // text fields whose value the PAGE changed since the model last read them (a resume parse, a script), and the active ref
  | { op: 'typed' } // the executor typed or pressed keys: the active field's value is ours now
  | { op: 'focus' } // what an Enter would act on (the Submit gate on keys)
  | { op: 'asked' } // the ref of a file input the page asked for since the last call (its picker was canceled), or null
  | { op: 'rect'; ref: string } // a field scrolled into view: its box (viewport CSS px) and the page's scroll before, for its picture
  | { op: 'scroll_back'; x: number; y: number } // the page's scroll as it was before `rect`
  | { op: 'code_fill'; code: string } // not for the model: an emailed code into the page's code box(es); null = no obvious place
  | { op: 'code_there' } // the box(es) filled last are still on the page
  | { op: 'code_clear' } // empties them: a refused code is not left for the next page read
  | { op: 'info' }
  | { op: 'state' };
export const V3_OPS = new Set(['read_page', 'find', 'page_text', 'form_input', 'resolve', 'ready', 'describe', 'set_file', 'changed', 'typed', 'focus', 'info', 'state', 'asked', 'rect', 'scroll_back', 'code_fill', 'code_there', 'code_clear']);
// The focused element, for the Submit gate on keys. line: a single-line box inside a form, where Enter submits the form
// (combo: a type-ahead or list box, where Enter picks an option). control: a focused button or link, which Enter presses.
export interface FocusInfo {
  line: boolean;
  combo: boolean;
  control?: ElementInfo;
}
export const REFUSE_PASSWORD = 'Refused: that is a password box. Never type or choose a password: type {{PLATO_NEW_PASSWORD}} (a new account) or {{PLATO_PASSWORD}} (sign in) when your rules allow it; otherwise answer ACCOUNT_REQUIRED (an account to make) or LOGIN_REQUIRED (an account to sign in to).';
export interface Changed {
  active: string | null;
  password: boolean; // the active field is a password box: never typed into
  fields: { ref: string; label: string; value: string }[];
}

// One registry per page: refs survive until a navigation (the script reloads with the page).
const R = { next: 1, byRef: new Map<string, Element>(), byEl: new WeakMap<Element, string>() };
const refOf = (el: Element) => {
  let r = R.byEl.get(el);
  if (!r) {
    r = `ref_${R.next++}`;
    R.byEl.set(el, r);
    R.byRef.set(r, el);
  }
  return r;
};
const elOf = (ref: string) => {
  const el = R.byRef.get(ref);
  return el && el.isConnected ? el : undefined;
};
export const STALE = (ref: string) => `Unknown or stale ref: ${ref}. Call read_page again for current refs.`;

type Ctl = HTMLInputElement;
const txt = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const inner = (el: Element) => (el as HTMLElement).innerText ?? el.textContent ?? '';
// Text values as the model last read them. A value the page sets afterwards (Lever fills name, email and phone from
// the resume a few seconds after the upload) is listed by `changed`, and the executor refuses to type over it: typing
// appends, which gave "Test SeekerTest Seeker" on a live run. `typed` and form_input mark a value as ours.
const TYPED_ROLES = new Set(['textbox', 'combobox', 'spinbutton']);
const seen = new WeakMap<Element, string>();
// A password box's value never leaves the page: the model (and so the backend and Anthropic) only learns it is filled.
const isPassword = (el: Element) => (el as HTMLInputElement).type === 'password';
const valueOf = (el: Element) => (isPassword(el) ? ((el as Ctl).value ? '(filled, hidden)' : '') : txt((el as Ctl).value));
const fieldValue = (el: Element) => valueOf(el) || (roleOf(el) === 'combobox' ? chosenText(el) : '');
const vis = (el: Element, doc: Document) => {
  const r = el.getBoundingClientRect();
  if (!(r.width > 0 || r.height > 0)) return false;
  const s = doc.defaultView!.getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[aria-hidden="true"]');
};
const byIds = (doc: Document, ids: string | null) =>
  (ids ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((i) => doc.getElementById(i))
    .filter((n): n is HTMLElement => !!n)
    .map((n) => txt(inner(n)))
    .join(' ');
// The question a box of controls asks (a heading or label above them), when no label points at the control itself.
function boxLabel(el: Element): string {
  let box: Element = el;
  for (let i = 0; i < 4 && box.parentElement; i++) {
    const up = box.parentElement;
    if (['FORM', 'FIELDSET', 'BODY'].includes(up.tagName)) break;
    if ([...up.querySelectorAll('input,select,textarea,[role=combobox],[role=textbox]')].some((c) => c !== el && !((c as Ctl).type === 'radio' || (c as Ctl).type === 'checkbox'))) break;
    box = up;
  }
  if (box === el) return '';
  const cands = [...box.querySelectorAll('label,legend,h1,h2,h3,h4,h5,h6,[class*="label" i],[class*="question" i],[class*="title" i],[class*="heading" i],p')].filter((n) => !n.contains(el) && n.compareDocumentPosition(el) & 4 && !n.querySelector('input,select,textarea'));
  const n = cands.pop();
  return n ? txt(inner(n)).slice(0, 160) : '';
}
function labelText(el: Element, doc: Document): string {
  const c = el as Ctl;
  const forLabel = c.id ? doc.querySelector(`label[for="${c.id.replace(/["\\]/g, '\\$&')}"]`) : null;
  return txt(el.getAttribute('aria-label')) || byIds(doc, el.getAttribute('aria-labelledby')) || (c.labels?.[0] ? txt(inner(c.labels[0])) : '') || (forLabel ? txt(inner(forLabel)) : '') || boxLabel(el) || txt(el.getAttribute('placeholder')) || txt(el.getAttribute('title')) || txt(c.name);
}
// The pick a type-ahead shows next to its (now empty) text box: the nearest small container's text without the placeholder.
function chosenText(el: Element): string {
  const ph = txt((el as Ctl).placeholder);
  let box = el.parentElement;
  for (let i = 0; i < 3 && box; i++, box = box.parentElement) {
    const sel = box.querySelector('[class*="single-value" i], [class*="selected-value" i], [class*="selectedValue" i], [class*="value-container" i] > div:not([class*="placeholder" i]):not([class*="input" i])');
    if (sel) {
      const t = txt(inner(sel));
      if (t && t !== ph) return t;
    }
    const t = txt(inner(box)).replace(ph, '').trim();
    if (t && t.length <= 80 && !box.querySelector('input:not([role=combobox]), select, textarea')) return t;
  }
  return '';
}
const required = (el: Element, doc: Document) => !!((el as Ctl).required || el.getAttribute('aria-required') === 'true' || /[*✱]\s*$/.test(labelText(el, doc)) || ((el as Ctl).labels?.[0] && /required/i.test((el as Ctl).labels![0]!.className)));
export function roleOf(el: Element): string {
  const r = el.getAttribute('role');
  if (r) return r;
  const t = el.tagName;
  if (t === 'A') return 'link';
  if (t === 'BUTTON') return 'button';
  if (t === 'SELECT') return 'combobox';
  if (t === 'TEXTAREA') return 'textbox';
  if (/^H[1-6]$/.test(t)) return 'heading';
  if (t === 'LABEL' || t === 'LEGEND') return 'text';
  if (t === 'INPUT') {
    const ty = ((el as Ctl).type || 'text').toLowerCase();
    return ty === 'checkbox' ? 'checkbox' : ty === 'radio' ? 'radio' : ty === 'file' ? 'file-input' : ty === 'submit' || ty === 'button' ? 'button' : ty === 'number' ? 'spinbutton' : el.getAttribute('aria-autocomplete') ? 'combobox' : 'textbox';
  }
  return 'generic';
}
const FIELD_ROLES = new Set(['textbox', 'combobox', 'checkbox', 'radio', 'spinbutton', 'file-input', 'listbox']);
// One line per control: role, name, required, its value/state, the page's own error, and the ref.
export function describe(el: Element, doc: Document): string {
  const role = roleOf(el);
  const c = el as Ctl;
  const parts: string[] = [];
  if (TYPED_ROLES.has(role)) seen.set(el, fieldValue(el)); // what the model is about to see is what it plans on
  const name = FIELD_ROLES.has(role) ? labelText(el, doc) : txt(inner(el) || valueOf(el) || el.getAttribute('aria-label') || (el as HTMLImageElement).alt || '');
  parts.push(`${role} "${name.slice(0, 120)}"`);
  if (FIELD_ROLES.has(role) && required(el, doc)) parts.push('required');
  if (el.tagName === 'SELECT') {
    const s = el as HTMLSelectElement;
    const sel = s.options[s.selectedIndex];
    if (sel && sel.value !== '') parts.push(`value="${txt(sel.text).slice(0, 60)}"`);
    const opts = [...s.options].filter((o) => o.value !== '').map((o) => txt(o.text)).slice(0, 12);
    if (opts.length) parts.push(`options: ${opts.join(' | ')}${s.options.length > 13 ? ' | …' : ''}`);
  } else if (role === 'checkbox' || role === 'radio') parts.push(c.checked || el.getAttribute('aria-checked') === 'true' ? 'checked' : 'unchecked');
  else if (role === 'file-input') parts.push(c.files?.length ? `file="${c.files[0]!.name}"` : 'no file');
  else if (role === 'combobox') {
    const shown = txt(c.value) || chosenText(el);
    if (shown) parts.push(`value="${shown.slice(0, 60)}"`);
  } else if ('value' in el && c.value && role !== 'button') parts.push(`value="${valueOf(el).slice(0, 60)}"`);
  if (el.getAttribute('aria-invalid') === 'true') {
    const e = byIds(doc, el.getAttribute('aria-errormessage') || el.getAttribute('aria-describedby'));
    parts.push(`error="${(e || 'invalid').slice(0, 100)}"`);
  } else if (typeof c.checkValidity === 'function' && !c.checkValidity() && c.validationMessage && !c.validity?.valueMissing) parts.push(`error="${txt(c.validationMessage).slice(0, 100)}"`); // a native constraint (pattern, type) on a value: the browser shows it only as a tooltip; an empty required field already says `required`
  if (c.disabled) parts.push('disabled');
  // what the field accepts, for the seeker's question about it (the backend's field-context.ts reads these)
  if (el.tagName === 'INPUT' && FIELD_ROLES.has(role)) {
    const ty = (c.type || '').toLowerCase();
    if (/^(date|email|url|tel)$/.test(ty)) parts.push(`input=${ty}`);
    const lim = (a: string) => txt(el.getAttribute(a)).slice(0, 40);
    if (lim('min')) parts.push(`min="${lim('min')}"`);
    if (lim('max')) parts.push(`max="${lim('max')}"`);
  }
  if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && c.maxLength > 0 && c.maxLength < 100_000) parts.push(`maxlength=${c.maxLength}`);
  const pattern = el.tagName === 'INPUT' ? txt(el.getAttribute('pattern')) : '';
  if (pattern && pattern.length <= 80 && !pattern.includes('"')) parts.push(`pattern="${pattern}"`);
  return `${parts.join(' ')} [${refOf(el)}]`;
}

const INTERACTIVE = 'a[href], button, input, select, textarea, [role=button], [role=link], [role=combobox], [role=textbox], [role=checkbox], [role=radio], [role=option], [contenteditable=true]';
export function readPage(doc: Document, filter?: string | null, scopeRef?: string | null): string {
  const root: ParentNode = (scopeRef ? elOf(scopeRef) : undefined) ?? doc;
  const sel = filter === 'interactive' ? INTERACTIVE : `${INTERACTIVE}, h1, h2, h3, h4, legend, label`;
  const lines: string[] = [];
  const h = doc.defaultView?.innerHeight ?? 900;
  for (const el of root.querySelectorAll(sel)) {
    if (!vis(el, doc)) continue;
    if (filter !== 'all') {
      const r = el.getBoundingClientRect();
      if (r.bottom < -2000 || r.top > h + 4000) continue;
    }
    if (el.tagName === 'LABEL' && (el as HTMLLabelElement).control) continue; // its control carries the text
    if (el.closest('[role=listbox]') && el.getAttribute('role') !== 'option') continue;
    lines.push(describe(el, doc));
  }
  const out = lines.join('\n');
  return out.length > 50_000 ? `${out.slice(0, 50_000)}\n…(truncated)` : out;
}
// A heuristic find (the tool allows one): the controls whose name/role/id share the most words with the query.
export function find(doc: Document, query: string): string {
  const words = txt(query).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  const scored: [number, string][] = [];
  for (const el of doc.querySelectorAll(`${INTERACTIVE}, h1, h2, h3, label`)) {
    if (!vis(el, doc) || (el.tagName === 'LABEL' && (el as HTMLLabelElement).control)) continue; // its control carries the text
    const line = describe(el, doc);
    const hay = `${line} ${labelText(el, doc)} ${(el as Ctl).name ?? ''} ${el.id}`.toLowerCase();
    const hits = words.reduce((s, w) => s + (hay.includes(w) ? 1 : 0), 0);
    if (hits) scored.push([hits + (el.matches(INTERACTIVE) ? 0.5 : 0), line]); // a control over a heading with the same words
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, 20).map((s) => s[1]).join('\n');
}
export const pageText = (doc: Document) => txt(inner(doc.querySelector('main') ?? doc.body)).slice(0, 50_000);

const setNative = (node: Element, v: string) => {
  const w = node.ownerDocument.defaultView!;
  const proto = node.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : node.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype;
  const d = Object.getOwnPropertyDescriptor(proto, 'value');
  if (d?.set) d.set.call(node, v);
  else (node as Ctl).value = v;
  node.dispatchEvent(new w.InputEvent('input', { bubbles: true, composed: true }));
  node.dispatchEvent(new w.Event('change', { bubbles: true }));
};
/** Set a value the way the tool contract describes; boxes come back with the point to press (a real click, not a scripted tick). */
export function formInput(doc: Document, ref: string, value: unknown): { ok: boolean; message: string; clickPoint?: Point } {
  const el = elOf(ref);
  if (!el) return { ok: false, message: STALE(ref) };
  if (isPassword(el)) return { ok: false, message: REFUSE_PASSWORD };
  const want = String(value);
  if (el.tagName === 'SELECT') {
    const s = el as HTMLSelectElement;
    const opts = [...s.options];
    const opt = opts.find((o) => o.value === want) ?? opts.find((o) => txt(o.text).toLowerCase() === want.toLowerCase()) ?? opts.find((o) => txt(o.text).toLowerCase().includes(want.toLowerCase()));
    if (!opt) return { ok: false, message: `No option matches "${want}". Options: ${opts.map((o) => txt(o.text)).join(' | ')}` };
    s.focus();
    setNative(s, opt.value);
    s.blur();
    seen.set(s, fieldValue(s));
    return s.value === opt.value ? { ok: true, message: `Selected "${txt(opt.text)}"` } : { ok: false, message: 'The select did not keep the value' };
  }
  const role = roleOf(el);
  const c = el as Ctl;
  if (role === 'checkbox' || role === 'radio') {
    const wantOn = value === true || /^(true|yes|on|checked|1)$/i.test(want);
    const isOn = c.checked || el.getAttribute('aria-checked') === 'true';
    if (isOn === wantOn) return { ok: true, message: wantOn ? 'Already checked' : 'Already unchecked' };
    const box = c.labels?.[0] && vis(c.labels[0], doc) && !vis(el, doc) ? c.labels[0] : el;
    box.scrollIntoView?.({ block: 'center', behavior: 'instant' as ScrollBehavior });
    const r = box.getBoundingClientRect();
    return { ok: true, message: wantOn ? 'Checked' : 'Unchecked', clickPoint: { x: r.left + Math.min(12, r.width / 2), y: r.top + r.height / 2 } };
  }
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
    c.focus();
    setNative(el, want);
    c.blur();
    seen.set(el, fieldValue(el));
    const shown = String(c.value);
    const digits = (s: string) => s.replace(/\D/g, '');
    const ok = shown === want || (c.type === 'tel' && !!digits(want) && (digits(shown) === digits(want) || digits(want).endsWith(digits(shown))));
    return ok ? { ok: true, message: `Set to "${shown.slice(0, 60)}"` } : { ok: false, message: `The field shows "${shown.slice(0, 60)}" instead; for a type-ahead list, click it, type, then click the matching option` };
  }
  return { ok: false, message: 'form_input works on inputs, selects, checkboxes and radios; use left_click and type for this element' };
}
/** Text fields the page filled or changed since the model last read them, and the field that is active (about to be typed into). */
export function changed(doc: Document): Changed {
  const fields: Changed['fields'] = [];
  for (const [ref, el] of R.byRef) {
    const last = seen.get(el);
    if (last === undefined || !el.isConnected) continue;
    const value = fieldValue(el);
    if (value !== last) fields.push({ ref, label: labelText(el, doc).slice(0, 80), value: value.slice(0, 60) });
  }
  const a = doc.activeElement;
  return { active: (a && R.byEl.get(a)) || null, password: !!a && isPassword(a), fields };
}
/** The executor typed or pressed keys in the active field: its value is ours now, not something the page did. */
export function typed(doc: Document): { ok: true } {
  const a = doc.activeElement;
  if (a && seen.has(a)) seen.set(a, fieldValue(a));
  return { ok: true };
}
/** Where to press a ref, after scrolling it into view. */
export function resolve(ref: string): Point | null {
  const el = elOf(ref);
  if (!el) return null;
  el.scrollIntoView?.({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}
export interface FieldRect {
  x: number;
  y: number;
  width: number;
  height: number;
  sx: number; // the page's scroll before: put back once the picture is taken (the model may aim by an older screenshot)
  sy: number;
}
/** The box of a field Plato pictures for the seeker (a question is about it); null when it is gone or hidden. */
export function rect(doc: Document, ref: string): FieldRect | null {
  const el = elOf(ref);
  if (!el || !vis(el, doc)) return null;
  const w = doc.defaultView!;
  const [sx, sy] = [w.scrollX, w.scrollY];
  el.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height, sx, sy } : null;
}
// Is a ref ready for a person's press? The checks a careful person makes without noticing: it is on screen,
// shown, enabled, has stopped moving (an animation, a layout shift after load), and nothing sits on top of it
// (a cookie banner, a modal, a sticky header). Waits up to capMs; a press that would miss is never sent.
export type Readiness = { ok: true; point: Point } | { ok: false; reason: string };
export async function ready(doc: Document, ref: string, capMs = 4000): Promise<Readiness> {
  const el = elOf(ref);
  if (!el) return { ok: false, reason: STALE(ref) };
  const view = doc.defaultView!;
  el.scrollIntoView?.({ block: 'center', inline: 'center', behavior: 'smooth' });
  const wait = (ms: number) => new Promise((r) => view.setTimeout(r, ms));
  const until = Date.now() + capMs;
  let last: DOMRect | null = null;
  let why: string;
  for (;;) {
    if (!el.isConnected) return { ok: false, reason: STALE(ref) };
    const r = el.getBoundingClientRect();
    const style = view.getComputedStyle(el as HTMLElement);
    const point = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const still = !!last && Math.abs(last.left - r.left) < 1 && Math.abs(last.top - r.top) < 1 && Math.abs(last.width - r.width) < 1;
    const inView = point.y >= 0 && point.x >= 0 && point.y <= view.innerHeight && point.x <= view.innerWidth;
    const top = inView && typeof doc.elementFromPoint === 'function' ? doc.elementFromPoint(point.x, point.y) : null;
    // the page lock sits over everything while Plato works; its own press passes through it (executor through())
    const hit = top && ownCovers.has(top) ? (doc.elementsFromPoint(point.x, point.y).find((e) => !ownCovers.has(e)) ?? null) : top;
    const label = (el as Ctl).labels?.[0];
    const reachable = !hit || hit === el || el.contains(hit) || hit.contains(el) || (!!label && (hit === label || label.contains(hit)));
    why =
      !(r.width > 0 && r.height > 0) || style.visibility === 'hidden' || style.display === 'none' ? 'it is hidden'
      : (el as Ctl).disabled || el.getAttribute('aria-disabled') === 'true' ? 'it is disabled (a field above may still need a value)'
      : !inView ? 'it could not be scrolled into view'
      : !reachable ? `something covers it: ${describeElement(hit!).tag.toLowerCase()} "${describeElement(hit!).text.slice(0, 50)}" (close or answer that first)`
      : !still ? 'it is still moving'
      : '';
    if (!why) return { ok: true, point };
    if (Date.now() >= until) return { ok: false, reason: `Not pressed: ${why}.` };
    last = r;
    await wait(90);
  }
}
// The Submit control, generic for any site and any number of pages: a control whose words SEND the application
// (Submit / Send / Finish, in the languages seekers meet). Every other control that submits a form is a STEP: a page of
// a multi-page form saved on the way (Next, Continue, Save & continue, Weiter, التالي...), pressed with no gate.
// Before 2026-11-24 any submit-type button counted as the Submit: Amazon's page-1 "Save & continue" was refused and
// the brain answered SUBMIT_READY on page 1 of 9. A submit button with no words at all stays the Submit (unknown = gated).
// ponytail: a word list; a site whose last button says only "Continue" sends without the gate (its review page still shows it)
const SUBMIT_TEXT = /\b(submit|send|finish|complete (my |the )?application)\b|envoyer|soumettre|absenden|abschicken|enviar|inviare|verzenden|indienen|gönder|إرسال|ارسال|تقديم الطلب/i;
const STEP_TEXT = /^(apply|apply now|apply for this job|start application|review\b.*|proceed|(save (&|and) )?(continue|next)( step| to next step)?)$/i;
export function describeElement(el: Element): ElementInfo {
  const c = el as Ctl;
  const text = txt(inner(el) || valueOf(el) || el.getAttribute('aria-label') || '').slice(0, 80);
  const submitType = (el.tagName === 'BUTTON' && c.type === 'submit' && !!(c.form || el.closest('form'))) || (el.tagName === 'INPUT' && (c.type === 'submit' || c.type === 'image'));
  const step = STEP_TEXT.test(text);
  const isSubmit = !step && (SUBMIT_TEXT.test(text) || (submitType && !text));
  return { tag: el.tagName, type: c.type || '', text, role: el.getAttribute('role') || '', isSubmit, ...(!isSubmit && (step || submitType) && { isStep: true }) };
}
export function describeAt(doc: Document, q: { ref?: string; x?: number; y?: number }): ElementInfo | null {
  let el: Element | null | undefined = q.ref ? elOf(q.ref) : typeof q.x === 'number' && typeof q.y === 'number' ? doc.elementFromPoint(q.x, q.y) : undefined;
  if (el && el.nodeType !== 1) el = null; // a text node: nothing a press is gated on
  const file = el ? pickerFor(el) : null;
  el = el?.closest('button, a, input, [role=button], [role=link]') ?? el;
  return el ? { ...describeElement(el), ...(file && { opensFile: true, fileRef: refOf(file) }) } : null;
}
const NOT_LINE = /^(checkbox|radio|file|button|submit|reset|image|hidden|range|color)$/i;
export function focusInfo(doc: Document): FocusInfo | null {
  let a = doc.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === doc.body || a === doc.documentElement) return null;
  if (a.matches('button, a[href], input[type=submit], input[type=button], input[type=image], [role=button], [role=link]')) return { line: false, combo: false, control: describeElement(a) };
  const c = a as Ctl;
  const line = a.tagName === 'INPUT' && !NOT_LINE.test(c.type) && !!(c.form || a.closest('form'));
  const listbox = (ids: string | null) => (ids ?? '').split(/\s+/).some((id) => {
    const l = id ? (a.getRootNode() as Document | ShadowRoot).getElementById?.(id) ?? doc.getElementById(id) : null;
    return !!l && vis(l, doc);
  });
  const ac = a.getAttribute('aria-autocomplete');
  const combo = roleOf(a) === 'combobox' || !!a.closest('[role=combobox]') || (!!ac && ac !== 'none') || a.getAttribute('aria-expanded') === 'true' || a.hasAttribute('list') || listbox(a.getAttribute('aria-controls')) || listbox(a.getAttribute('aria-owns'));
  return { line, combo };
}
const isFile = (e: Element | null | undefined): e is Ctl => !!e && e.tagName === 'INPUT' && (e as Ctl).type === 'file';
/** The file input `el` is, or names: the input itself, its label's control, the target of a for= attribute. */
function directFile(el: Element): Ctl | null {
  if (isFile(el)) return el;
  const label = el.closest('label') as HTMLLabelElement | null;
  if (isFile(label?.control)) return label.control as Ctl;
  const forId = (el.closest('[for]') as HTMLLabelElement | null)?.htmlFor;
  const byFor = forId ? (el.getRootNode() as Document | ShadowRoot).getElementById?.(forId) : null;
  return isFile(byFor) ? byFor : null;
}
// Which document an upload is (owner 26 Dec): the resume, or the cover-letter PDF Plato made. Each goes only into its own
// kind of input: the letter into an input named for a cover letter, the resume never into one. Same words as the
// backend's v3/upload-field.ts.
export type UploadDoc = 'resume' | 'cover_letter';
const RESUME_DOC = /resume|résumé|cv|curriculum|السيرة الذاتية|سيرة ذاتية/i;
const COVER_DOC = /cover(ing)?[\s_-]*letter|motivation|\bletter\b|خطاب|رسالة/i;
const fileText = (i: Ctl) => `${i.name} ${i.id} ${i.getAttribute('aria-label') ?? ''} ${labelText(i, i.ownerDocument)}`;
const coverOnly = (i: Ctl) => COVER_DOC.test(fileText(i)) && !RESUME_DOC.test(fileText(i));
const fits = (i: Ctl, doc: UploadDoc) => (doc === 'cover_letter' ? coverOnly(i) : !coverOnly(i));
const pickFile = (all: Ctl[], doc: UploadDoc = 'resume') =>
  doc === 'cover_letter' ? (all.find(coverOnly) ?? null) : (all.find((i) => RESUME_DOC.test(`${i.name} ${i.id} ${i.accept} ${i.getAttribute('aria-label') ?? ''}`) && !coverOnly(i)) ?? all.find((i) => !coverOnly(i)) ?? null);
// "تحميل" is left out: it also means download. "Browse" alone is a file button only as the whole label ("Browse…") or
// with a file word ("Browse files"): a "Browse jobs" link is not one.
const UPLOAD_TEXT = /\b(upload|attach|replace|choose (a )?files?|select (a )?files?|add (a )?(file|resume|cv)|browse (for )?(a |your )?(files?|documents?|resume|cv|computer|device))\b|^\W*browse\W*$|رفع|ارفع|إرفاق|ارفاق/i;
/** The file input an Upload / Attach / Browse button `el` has a few levels around it, or null (a plain button: none). */
function uploadNear(el: Element, doc: UploadDoc | 'any'): Ctl | null {
  const btn = el.closest('button, a, [role=button], input[type=button]') ?? el;
  if (!UPLOAD_TEXT.test(txt(inner(btn) || btn.getAttribute('aria-label') || (btn as Ctl).value || ''))) return null;
  for (let p = btn.parentElement, i = 0; p && i < 4; p = p.parentElement, i++) {
    const near = deepQueryAll<Ctl>(p, 'input[type=file]', 20);
    const pick = !near.length ? null : doc === 'any' ? near[0]! : pickFile(near, doc);
    if (pick || (near.length && doc === 'resume')) return pick;
  }
  return null;
}
/**
 * The file input whose picker a press on `el` would open, or null (the executor sends file_upload there instead of the
 * press): the input itself, the label for it, or an Upload / Attach / Browse button with one a few levels around it.
 * A plain button (Next, Submit) is never one, even next to a file input. Nor is an Upload button whose input already
 * holds a file: on many forms that button sends the chosen file, and it must be pressed.
 */
export function pickerFor(el: Element): Ctl | null {
  const direct = directFile(el);
  if (direct) return direct;
  const near = uploadNear(el, 'any');
  return near && !near.files?.length ? near : null;
}
/**
 * The file input behind what the model pointed at. Sites hide it behind a styled "Upload" button or label, often in a
 * dialog inside a shadow root (LinkedIn Easy Apply): the input itself, the label's control, the input by an Upload
 * button, the input the page asked for, the nearest ancestor that holds one (resume before cover letter), then any on
 * the page including open shadow roots.
 */
export function fileInputFor(el: Element, doc: Document, kind: UploadDoc = 'resume'): Ctl | null {
  const direct = directFile(el);
  if (direct) return fits(direct, kind) ? direct : null; // the input itself, when it is this document's
  const named = uploadNear(el, kind); // what the model pointed at comes before an older ask
  if (named) return named;
  // the page itself asked for this input (its picker was canceled: content/file-guard.ts)
  const asked = askedInput();
  if (asked && fits(asked, kind)) return asked;
  const pick = (all: Ctl[]) => (all.length ? pickFile(all, kind) : null);
  for (let p = el.parentElement; p; p = p.parentElement) {
    const found = pick(deepQueryAll<Ctl>(p, 'input[type=file]', 20));
    if (found) return found;
  }
  return pick(deepQueryAll<Ctl>(el.getRootNode() as Document | ShadowRoot, 'input[type=file]', 20)) ?? pick(deepQueryAll<Ctl>(doc, 'input[type=file]', 20));
}

/** A staged document (the resume, or the cover letter) into the file input the ref names (or the nearest one of its kind: sites hide the input behind a styled button). */
export function setFile(doc: Document, ref: string, file: { name: string; mime: string; data: string; doc?: UploadDoc }): { ok: boolean; message: string } {
  const el = elOf(ref);
  if (!el) return { ok: false, message: STALE(ref) };
  const input = fileInputFor(el, doc, file.doc);
  if (!input && file.doc === 'cover_letter') return { ok: false, message: 'file_upload: no cover-letter file input there (the input at that ref is not for a cover letter). Do not put the letter anywhere else: leave the field.' };
  if (!input) return { ok: false, message: 'file_upload: no file input on this page. If an "Upload" button opens a file picker, the form has not loaded its upload field yet: read the page again.' };
  const w = doc.defaultView!;
  const dt = new w.DataTransfer();
  dt.items.add(new w.File([Uint8Array.from(atob(file.data), (ch) => ch.charCodeAt(0)) as BlobPart], file.name, { type: file.mime }));
  input.files = dt.files;
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
  clearAsked();
  return input.files?.[0]?.name === file.name ? { ok: true, message: `Uploaded ${file.name}` } : { ok: false, message: 'file_upload: the input did not take the file' };
}

// ---- an emailed code (v3/email-step.ts) ----
const CODE_BOX = /\b(otp|one.?time|passcode|pin|(verification|security|confirmation|access|e-?mail).?(code|pin)|(enter|the) (\d.digit )?code|code)\b|رمز|كود/i;
const OTHER_CODE = /zip|post(al|code)|country|area|dial|promo|coupon|referral|discount|e-?mail address/i;
const CODE_BUTTON = /^(verify|confirm|validate|activate|continue|next|proceed|sign in|log in)( (my |your |the )?(e-?mail|code|account|address|e-?mail address))?( (and|&) (continue|proceed|sign in))?$|^(تحقق|تأكيد|تاكيد|متابعة|التالي)$/i;
const CODE_SUBMIT = /^submit( (the )?code)?$|^إرسال$/i; // only where the code is the page's one field: never an application's own Submit
let codeBoxes: Ctl[] = [];
const codeShown = (doc: Document) => codeBoxes.some((b) => b.isConnected && vis(b, doc));
/** Puts the code in and says which button takes it. Null (nothing typed) when the page has no single obvious place. */
export function fillCode(doc: Document, code: string): { submit: string | null } | null {
  const fields = deepQueryAll<Ctl>(doc, 'input,textarea,select', 200).filter((c) => !/^(hidden|submit|button|image|reset|checkbox|radio|file)$/.test(c.type) && !c.disabled && vis(c, doc));
  const open = fields.filter((c) => !c.readOnly && c.tagName === 'INPUT' && /^(text|tel|number|)$/.test(c.type));
  const text = (c: Ctl) => `${c.name} ${c.id} ${c.getAttribute('aria-label') ?? ''} ${c.getAttribute('placeholder') ?? ''} ${labelText(c, doc)}`.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  const single = open.filter((c) => c.getAttribute('maxlength') === '1');
  let boxes: Ctl[];
  if (single.length >= 4) boxes = single;
  else {
    const auto = open.filter((c) => c.getAttribute('autocomplete') === 'one-time-code');
    boxes = auto.length ? auto : open.filter((c) => CODE_BOX.test(text(c)) && !OTHER_CODE.test(text(c)));
    if (!boxes.length && fields.length === 1 && !OTHER_CODE.test(text(fields[0]!)) && pageState(doc).kind === 'EMAIL_VERIFICATION') boxes = open;
    if (boxes.length !== 1) return null;
  }
  const others = fields.length - boxes.length;
  const plain = code.replace(/[\s-]/g, '');
  if (others > 1 || (boxes.length > 1 && plain.length !== boxes.length)) return null; // a form with a code in it is the model's and the seeker's
  codeBoxes = boxes;
  boxes.forEach((b, i) => {
    b.focus();
    setNative(b, boxes.length > 1 ? plain[i]! : code);
  });
  const buttons = deepQueryAll<HTMLElement>(doc, 'button,input[type=submit],input[type=button],[role=button]', 200).filter((b) => vis(b, doc));
  const says = (b: HTMLElement) => txt(inner(b) || (b as HTMLInputElement).value || b.getAttribute('aria-label'));
  const form = boxes[0]!.closest('form');
  const fit = buttons.filter((b) => CODE_BUTTON.test(says(b)) || (!others && CODE_SUBMIT.test(says(b))));
  const submit = fit.find((b) => form?.contains(b)) ?? (form ? undefined : fit[0]);
  return { submit: submit ? refOf(submit) : null };
}

export const pageInfo = (doc: Document): PageInfo => ({ url: doc.location?.href ?? '', title: txt(doc.title), width: doc.defaultView?.innerWidth ?? 0, height: doc.defaultView?.innerHeight ?? 0 });

/** One entry point for the content script. */
export function handle(doc: Document, m: V3Op): unknown {
  switch (m.op) {
    case 'read_page':
      return readPage(doc, m.filter, m.ref);
    case 'find':
      return find(doc, m.query);
    case 'page_text':
      return pageText(doc);
    case 'form_input':
      return formInput(doc, m.ref, m.value);
    case 'resolve':
      return resolve(m.ref);
    case 'ready':
      return ready(doc, m.ref, m.capMs);
    case 'describe':
      return describeAt(doc, m);
    case 'set_file':
      return setFile(doc, m.ref, m);
    case 'changed':
      return changed(doc);
    case 'typed':
      return typed(doc);
    case 'focus':
      return focusInfo(doc);
    case 'code_fill':
      return fillCode(doc, m.code);
    case 'code_there':
      return codeShown(doc);
    case 'code_clear':
      for (const b of codeBoxes) if (b.isConnected) setNative(b, '');
      codeBoxes = [];
      return true;
    case 'info':
      return pageInfo(doc);
    case 'state':
      return pageState(doc) satisfies PageState;
    case 'rect':
      return rect(doc, m.ref);
    case 'scroll_back':
      return void doc.defaultView?.scrollTo({ left: m.x, top: m.y, behavior: 'instant' as ScrollBehavior });
    case 'asked': {
      const el = takeNewAsk();
      return el ? refOf(el) : null;
    }
  }
}
