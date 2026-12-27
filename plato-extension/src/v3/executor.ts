// Engine v3 executor: runs one browser use tool call in the job's tab and answers it the way the tool
// contract expects. Reads and value-setting go to the content script (content/v3-reader.ts); presses,
// keys and screenshots go through chrome.debugger (real input events, the same a hand produces).
// Pure over its deps so the flows are tested without a browser.
//
// Code-enforced, whatever the model asks:
//   - the Submit gate: a press on the Submit control runs only when the backend allowed it, and only once. Until then
//     an Enter in a single-line box of a form (it submits the form; a type-ahead's Enter picks an option) is refused,
//     and once the item is armed (SUBMIT_READY: the seeker may be checking the list) so is every step or submit-type
//     button: a last page whose button says only "Continue" must not send the form past the review;
//   - before the item is armed, steps of a multi-page form are the brain's own call (the page guard that cancelled
//     form submits was removed 2026-11-24: it stopped Amazon's Continue / Save & continue);
//   - file_upload takes only the staged documents: the resume (document id "resume") or the cover-letter PDF Plato made
//     ("cover_letter", only into a cover-letter input: content/v3-reader.ts fileInputFor);
//   - the device's file picker never opens: a press on a file input, its label or an Upload button by one is not sent
//     (the model is told to use file_upload there), and a picker the page opens anyway is canceled in the page
//     (content/file-guard.ts) and named to the model the same way;
//   - tabs: one tab, the job's; nothing opens or closes.
//
// Pacing (the "human" layer, for reliability): a short reading pause before each action, a press only once
// the control is ready (in view, shown, enabled, still, not covered: content/v3-reader.ts `ready`), a hover
// before the press, a pause for the page to settle after it, typing at a person's speed, and a wait after
// typing for suggestion lists. Nothing here is made to look human to bot detection: no random mouse paths,
// no fingerprint changes, and a human check still stops the run for the seeker.
import type { BrowserCall, CallResult } from './contract';
import type { PageState } from '../dom/page-state';
import { REFUSE_PASSWORD, type Changed, type ElementInfo, type FieldRect, type FocusInfo, type PageInfo, type Point, type Readiness, type V3Op } from '../content/v3-reader';

export interface ExecDeps {
  send<T>(msg: V3Op): Promise<T>; // the content script of the job's tab
  cdp(method: string, params?: Record<string, unknown>): Promise<unknown>; // chrome.debugger on the job's tab
  navigate(url: string): Promise<void>; // 'back' | 'forward' | 'reload' | a URL; resolves when the page is loaded and quiet
  settle(): Promise<void>; // resolves when the page is quiet
  activate(): Promise<void>; // bring the tab to the front (Chrome does not paint a background tab for a screenshot)
  resume(): Promise<{ name: string; mime: string; data: string } | string | null>; // the staged resume (base64), or the reason it could not be fetched
  coverLetter?(): Promise<{ name: string; mime: string; data: string } | string | null>; // the cover-letter PDF (base64), or why there is none
  sleep(ms: number): Promise<void>;
  tabInfo?(): Promise<{ url: string; title: string } | null>; // Chrome's own view of the tab, when the page reader is not on the page
  password?(kind: 'new' | 'saved', host: string): Promise<string | null>; // core/vault.ts, only with the seeker's "create accounts" setting on; null = none
  quick?: boolean; // the test build moves fast; real builds at a human pace
  armed?: () => boolean; // the item is armed for Submit (AWAITING_SUBMIT): no step or submit-type press until allowed
  // The page is locked while Plato works (content/overlay.ts: the seeker's clicks and keys are blocked). Plato's own
  // presses are real input events that hit the same lock, so each one runs inside pass(): the lock lifts for it only.
  pass?<T>(fn: () => Promise<T>): Promise<T>;
}
type Target = { type: 'ref'; ref: string } | { type: 'coordinate'; x: number; y: number };
const TAB = 'tab_1';
export const MAX_SIDE = 1568; // longest side of any image sent to the model, in pixels
/** Not a model tool: run.ts asks for it when the backend wants a field pictured for the seeker's question. */
export const FIELD_SHOT = 'plato_field_shot';
const SHOT_WIDTH = 800; // the field's picture: at most this many pixels wide, JPEG quality 60
// The model never sees or picks a password: it types one of these into a password box and the password goes in here.
export const NEW_PASSWORD = '{{PLATO_NEW_PASSWORD}}';
export const SAVED_PASSWORD = '{{PLATO_PASSWORD}}';
export const REFUSE_PLACEHOLDER = 'Refused: a password placeholder goes only into a password box. Click the password box first, then type it.';
export const REFUSE_SUBMIT = 'Not pressed: this control sends the application, and Plato sends it only after you answer SUBMIT_READY. If this is the last page and every required field holds a correct value, answer SUBMIT_READY; otherwise keep going.';
export const REFUSE_AGAIN = 'Refused: Submit was already pressed once. Read the page and report what it says.';
export const REFUSE_ARMED = 'Not pressed: you answered SUBMIT_READY, so this form waits for the seeker before anything sends or leaves it. To change a field, edit it on this page; then answer SUBMIT_READY again with the full list.';
export const REFUSE_LOCKED = 'Not pressed: fields still hold a placeholder, and this press could send the application (a send-type control, or a step on what looks like the last page). Replace the placeholders first, or answer ASK with every question; nothing that may send the form is pressed until then.';
// While a placeholder is open (the run marks the call `plato_locked`), a press that might send is refused, whatever it is
// called: send-type words on the control, or a step on a page that looks like the last one (owner 2026-12-23).
const SENDS = /\b(submit|send|apply|finish|complete|confirm|done)\b|review (and|&) submit|إرسال|ارسال|تقديم|تأكيد|تاكيد|إنهاء|انهاء/i;
// A one-word close of a picker or dialog ("Done" under a date picker) is no send by its word (isSubmit still is); a step
// that opens the form (Apply, Start application) is no send on a page without fields.
const PICKER = /^\W*(done|ok|okay|confirm|select|close|cancel|set|تم)\W*$/i; // only a plain button (no submit type, no step)
const OPENS = /\b(apply|start application)\b/i; // off the form only
// A step that starts with a next / continue word (the backend's refill.ts NEXT, same languages as the page reader's
// SUBMIT_TEXT) moves the form on; any other step on the form ("Save", "Apply") may be its last press. "Continue and
// submit" has a send word and stays refused.
const NEXT_WORD = /^\W*(next|continue|proceed|review|save (and|&) (continue|next)|weiter|suivant|continuer|siguiente|continuar|avanti|continua|volgende|verder|ileri|devam|التالي|التالى|متابعة|استمرار|متابعه)(?![\p{L}])/iu;
export const REFUSE_REVIEW = 'Not pressed: this page has no fields left, so this step may send the application. If this is the last page and every field holds the right value, write its STEP note and answer SUBMIT_READY; otherwise read the page again.';
const FINAL_PAGE_TEXT = /review (your |my |the )?application|application summary|summary of your application|confirm (your )?(details|information|application)|almost (done|there)|review (and|&) submit|مراجعة الطلب|ملخص الطلب/i;
export const REFUSE_ENTER = 'Not pressed: Enter in this box would submit the form, and Plato sends it only after you answer SUBMIT_READY. Press the form’s own button (Next, Continue) instead, or answer SUBMIT_READY when the form is complete.';
export const REFUSE_ONE_KEY = 'Refused: this key submits the form. Press it alone, once (no other keys, no repeat).';
// Typing appends. A field the page filled after the model's last read (a resume parse, a script) would end up doubled.
export const REFUSE_FILLED = (label: string, value: string) => `Refused: "${label}" already holds "${value}", filled by the page after your last read. Typing would append to it. Read the page again; to replace a value use form_input.`;
// A press that would open the device's file picker is never sent. ok: the model goes on (the rest of its turn still runs).
export const PICKER_HINT = (ref: string) => `Not clicked: this opens the device's file picker, which Plato never opens. Use file_upload on ${ref} instead: document_ids ["resume"] for the resume, ["cover_letter"] if it is the cover-letter field.`;
export const PICKER_ASKED = (ref: string) => ` The page tried to open the device's file picker; Plato blocked it. To attach the resume use file_upload with document_ids ["resume"] on ${ref} (["cover_letter"] if it is the cover-letter field).`;
const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Return: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  Delete: { key: 'Delete', code: 'Delete', vk: 46 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
  PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
};
const MODS: Record<string, number> = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, shift: 8 };

export function createExecutor(d: ExecDeps) {
  let pressed = false; // Submit pressed once in this run: never again
  const pace = (ms: number) => d.sleep(d.quick ? Math.min(ms, 5) : ms);
  // a person's timing: never the same twice, within a calm range
  const human = (min: number, max: number) => pace(min + Math.random() * (max - min));
  // Where the tab is: from the page reader, else from Chrome, so the model always knows the page after a hand-off.
  const info = async (): Promise<Pick<PageInfo, 'url' | 'title'> | null> => (await d.send<PageInfo | null>({ op: 'info' }).catch(() => null)) ?? (await d.tabInfo?.().catch(() => null)) ?? null;
  const state = async () => {
    const i = await info();
    return { tabs: [{ tab_id: TAB, title: i?.title ?? '', url: i?.url ?? '', active: true }] };
  };
  let k = 1; // screenshot px per CSS px, set by the last screenshot: the model's coordinates are screenshot px
  const point = async (t: Target): Promise<Point> => {
    if (t.type === 'coordinate') return { x: t.x / k, y: t.y / k }; // screenshot px -> CSS px
    // waits until the control can really be pressed; a press that would miss is never sent
    const r = await d.send<Readiness | null>({ op: 'ready', ref: t.ref, capMs: d.quick ? 600 : 4000 });
    if (!r) throw new Error(`Unknown or stale ref: ${t.ref}. Call read_page again for current refs.`);
    if (!r.ok) throw new Error(r.reason);
    return r.point;
  };
  const mouse = (type: string, p: Point, extra: Record<string, unknown> = {}) => d.cdp('Input.dispatchMouseEvent', { type, x: Math.round(p.x), y: Math.round(p.y), ...extra });
  const through = <T>(fn: () => Promise<T>) => (d.pass ? d.pass(fn) : fn()); // lifts the page lock for one press, hover, scroll or key
  // A person's click: rest on the control (hover effects, menus open), press, hold, release, then let the page
  // react. The hover is capped: a background tab can hold a CDP mouse move until its next frame.
  const click = async (p: Point, count = 1) => {
    // the whole hover-press-release under one pass: a release landing on the lock would lose the click
    await through(async () => {
      await Promise.race([mouse('mouseMoved', p).catch(() => undefined), d.sleep(400)]);
      await human(90, 220);
      for (let i = 1; i <= count; i++) {
        await mouse('mousePressed', p, { button: 'left', clickCount: i });
        await human(55, 130);
        await mouse('mouseReleased', p, { button: 'left', clickCount: i });
        if (i < count) await human(60, 110);
      }
    });
    await human(150, 300);
    await d.settle(); // the page answers a press (a menu opens, a step loads) before anything else happens
  };
  const describe = (t: Target) => d.send<ElementInfo | null>(t.type === 'ref' ? { op: 'describe', ref: t.ref } : { op: 'describe', x: t.x / k, y: t.y / k }).catch(() => null);
  const chord = async (c: string) => {
    const parts = c.split('+');
    const name = parts.pop()!;
    const modifiers = parts.reduce((m, p) => m | (MODS[p.toLowerCase()] ?? 0), 0);
    const def = KEYS[name] ?? KEYS[name.toLowerCase()] ?? (name.length === 1 ? { key: name, code: `Key${name.toUpperCase()}`, vk: name.toUpperCase().charCodeAt(0), text: name } : undefined);
    if (!def) throw new Error(`key: unknown key ${name}`);
    const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.vk, nativeVirtualKeyCode: def.vk, modifiers };
    const printable = !!def.text && !modifiers;
    await through(async () => {
      await d.cdp('Input.dispatchKeyEvent', { type: printable ? 'keyDown' : 'rawKeyDown', ...base, ...(printable && { text: def.text, unmodifiedText: def.text }) });
      await d.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    });
  };
  // Every image the model sees: the visible viewport only (never the full page), JPEG, longest side <= MAX_SIDE px
  // (the API's per-image limits). CDP clips in document CSS px and renders at clip.scale x devicePixelRatio, so the
  // scale divides the device pixel ratio back out.
  const shot = async (region?: { x: number; y: number; width: number; height: number }) => {
    const m = (await d.cdp('Runtime.evaluate', { expression: '[visualViewport.pageLeft, visualViewport.pageTop, visualViewport.width, visualViewport.height, devicePixelRatio]', returnByValue: true })) as { result?: { value?: number[] } } | undefined;
    const [px = 0, py = 0, vw = 1280, vh = 900, dpr = 1] = m?.result?.value ?? [];
    let c = { x: 0, y: 0, width: vw, height: vh }, scale: number;
    if (region) {
      c = { x: region.x / k, y: region.y / k, width: region.width / k, height: region.height / k };
      scale = Math.min(2, MAX_SIDE / Math.max(c.width, c.height)); // a zoom may enlarge a small region, up to 2x
    } else scale = k = Math.min(1, MAX_SIDE / Math.max(vw, vh));
    const clip = { x: px + c.x, y: py + c.y, width: c.width, height: c.height, scale: scale / dpr };
    const take = () => d.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80, clip }) as Promise<{ data: string }>;
    try {
      return await take();
    } catch {
      await d.activate(); // ponytail: a background tab is not painted; bring it forward once and try again
      await d.sleep(300);
      return take();
    }
  };

  // The picture of one field for the seeker (their question is about it): the field and some of the form around it, as it
  // looks now, never sent to the model. The page's scroll is put back afterwards.
  const fieldShot = async (ref: string): Promise<Omit<CallResult, 'call_id'>> => {
    const r = await d.send<FieldRect | null>({ op: 'rect', ref });
    if (!r) return { ok: false, error: `Unknown, stale or hidden ref: ${ref}` };
    try {
      await d.sleep(d.quick ? 0 : 120); // the scroll paints
      const m = (await d.cdp('Runtime.evaluate', { expression: '[visualViewport.pageLeft, visualViewport.pageTop, visualViewport.width, visualViewport.height, devicePixelRatio]', returnByValue: true })) as { result?: { value?: number[] } } | undefined;
      const [px = 0, py = 0, vw = 1280, vh = 900, dpr = 1] = m?.result?.value ?? [];
      const padX = Math.max(120, (480 - r.width) / 2);
      const x = Math.max(0, r.x - padX);
      const y = Math.max(0, r.y - 90); // its label is usually above it
      const width = Math.min(vw - x, r.width + 2 * padX);
      const height = Math.min(vh - y, r.height + 140, 420);
      if (!(width > 0 && height > 0)) return { ok: false, error: 'The field is outside the page' };
      const clip = { x: px + x, y: py + y, width, height, scale: Math.min(1, SHOT_WIDTH / width) / dpr };
      const take = () => d.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 60, clip }) as Promise<{ data: string }>;
      const img = await take().catch(async () => {
        await d.activate(); // a background tab is not painted
        await d.sleep(300);
        return take();
      });
      return { ok: true, image: { media_type: 'image/jpeg', data: img.data } };
    } finally {
      await d.send({ op: 'scroll_back', x: r.sx, y: r.sy }).catch(() => undefined);
    }
  };

  // The Submit gate for a press on a control. gated: a press that may send the form (the Submit; once armed, a step or
  // submit-type button too). gate: why the press is refused now, or null.
  const gated = (el: ElementInfo | null) => !!el && (el.isSubmit || (!!el.isStep && !!d.armed?.()));
  const gate = (el: ElementInfo | null, allowed: boolean) => (!gated(el) ? null : !allowed ? (el!.isSubmit ? REFUSE_SUBMIT : REFUSE_ARMED) : pressed ? REFUSE_AGAIN : null);

  // A press that may send the application. `locked`: a placeholder is open (send words on the form, steps on a review
  // page); else (answers were put in) only a step on a page with no fields. Unknown page state = may send.
  const mayFinish = async (el: ElementInfo | null, locked: boolean) => {
    if (!el) return false; // not a control: a click on the page itself
    if (el.isSubmit) return locked;
    const button = el.tag === 'BUTTON' || el.tag === 'A' || /^(button|link)$/.test(el.role) || (el.tag === 'INPUT' && /^(submit|button|image)$/i.test(el.type));
    if (!button) return false; // radios, checkboxes, options never send
    const page = await d.send<PageState | undefined>({ op: 'state' }).catch(() => undefined);
    if (page?.kind === 'JOB_DESCRIPTION') return false; // its Apply ways open the form
    const onForm = !page || page.kind === 'APPLICATION_FORM' || (page.kind === 'UNKNOWN' && page.fields > 0);
    if (locked && onForm && SENDS.test(el.text) && (el.isStep || !PICKER.test(el.text))) return true;
    if (locked && onForm && el.isStep && !(NEXT_WORD.test(el.text) && !SENDS.test(el.text))) return true;
    if (!el.isStep || (!onForm && OPENS.test(el.text))) return false;
    if (!page || page.fields === 0) return true; // nothing left to fill: a review page
    return locked && FINAL_PAGE_TEXT.test((await d.send<string>({ op: 'page_text' }).catch(() => '')).slice(0, 20_000));
  };
  const guard = async (el: ElementInfo | null, input: Record<string, unknown>, allowed: boolean) => {
    const locked = input.plato_locked === true;
    if (!locked && (allowed || input.plato_careful !== true)) return null;
    return (await mayFinish(el, locked)) ? (locked ? REFUSE_LOCKED : REFUSE_REVIEW) : null;
  };

  // Actions a person would look at the page before doing: a short reading pause first.
  const LOOK_FIRST = new Set(['left_click', 'double_click', 'type', 'key', 'form_input', 'file_upload', 'scroll', 'hover']);

  async function run(name: string, input: Record<string, unknown>, allowed: boolean): Promise<Omit<CallResult, 'call_id'>> {
    if (name === FIELD_SHOT) return fieldShot(String(input.ref ?? ''));
    const t = input.target as Target;
    if (LOOK_FIRST.has(name)) await human(350, 850);
    switch (name) {
      case 'navigate': {
        await d.navigate(String(input.url ?? ''));
        const i = await info();
        return { ok: true, text: `Navigated to ${i?.url ?? String(input.url)}${i?.title ? ` — ${i.title}` : ''}`, state: await state() };
      }
      case 'read_page':
        return { ok: true, text: await d.send<string>({ op: 'read_page', filter: input.filter as string | undefined, ref: input.ref as string | undefined }), state: await state() };
      case 'find':
        return { ok: true, text: await d.send<string>({ op: 'find', query: String(input.query ?? '') }), state: await state() };
      case 'get_page_text':
        return { ok: true, text: await d.send<string>({ op: 'page_text' }), state: await state() };
      case 'left_click':
      case 'double_click': {
        const el = await describe(t);
        const count = name === 'double_click' ? 2 : 1;
        if (el?.opensFile) return { ok: true, text: PICKER_HINT(el.fileRef ?? (t.type === 'ref' ? t.ref : 'that field')), state: await state() };
        const stop = gate(el, allowed);
        if (stop) return { ok: false, error: stop };
        const held = await guard(el, input, allowed);
        if (held) return { ok: false, error: held };
        if (gated(el)) {
          pressed = true; // recorded BEFORE the press: a failure after this is still one press
          await click(await point(t), count);
          return { ok: true, text: `Clicked "${el!.text}" (Submit)`, state: await state(), submit_pressed: true };
        }
        // everything else is the brain's call: a step of a multi-page form, a checkbox, a menu (no gate, 2026-11-24)
        await click(await point(t), count);
        const asked = await d.send<string | null>({ op: 'asked' }).catch(() => null); // a picker the page opened: canceled
        return { ok: true, text: `Clicked${el?.text ? ` "${el.text.slice(0, 60)}"` : ''}${el?.isStep ? ' (next step)' : ''}${typeof asked === 'string' ? PICKER_ASKED(asked) : ''}`, state: await state() };
      }
      case 'hover': {
        const at = await point(t);
        await through(() => Promise.race([mouse('mouseMoved', at).catch(() => undefined), d.sleep(400)]));
        await human(250, 500);
        return { ok: true, text: 'Hovered', state: await state() };
      }
      case 'type': {
        const text = String(input.text ?? '');
        // a person looks at the field first: a value the page put there since the last read is not typed over
        const ch = await d.send<Changed | null>({ op: 'changed' }).catch(() => null);
        const hit = ch?.active ? ch.fields.find((f) => f.ref === ch.active) : undefined;
        // passwords: only a placeholder, only into a password box; the real one comes from this browser's vault
        const secret = text.trim() === NEW_PASSWORD ? 'new' : text.trim() === SAVED_PASSWORD ? 'saved' : null;
        if (ch?.password || secret) {
          if (!secret) return { ok: false, error: REFUSE_PASSWORD };
          if (!ch?.password) return { ok: false, error: REFUSE_PLACEHOLDER };
          const url = (await info())?.url ?? '';
          const host = URL.canParse(url) ? new URL(url).hostname : '';
          const pw = host ? await d.password?.(secret, host).catch(() => null) : null;
          if (!pw) return { ok: false, error: secret === 'new' ? 'Refused: Plato cannot make an account here (the seeker has not allowed it). Answer ACCOUNT_REQUIRED <the site>.' : `Refused: Plato did not make an account on ${host || 'this site'} (no saved password in this browser), so the account that exists is the seeker's own. Answer LOGIN_REQUIRED <that an account for the seeker's email already exists on this site>.` };
          await d.cdp('Input.insertText', { text: pw });
          await d.send({ op: 'typed' }).catch(() => undefined);
          await human(200, 400);
          return { ok: true, text: 'Typed the password (hidden)', state: await state() };
        }
        if (hit) return { ok: false, error: REFUSE_FILLED(hit.label, hit.value) };
        // short values letter by letter, long answers word by word, at a typing pace
        for (const piece of text.length > 60 ? (text.match(/\S+\s*/g) ?? [text]) : [...text]) {
          await d.cdp('Input.insertText', { text: piece });
          await (text.length > 60 ? human(20, 60) : human(45, 120));
        }
        await d.send({ op: 'typed' }).catch(() => undefined); // the value is ours now
        await human(200, 400);
        await d.settle(); // a type-ahead fetches its suggestions now: let them arrive before the next look
        return { ok: true, text: 'Typed', state: await state() };
      }
      case 'key': {
        const chords = String(input.text ?? '').split(/\s+/).filter(Boolean);
        const repeat = Number(input.repeat ?? 1);
        // Enter (or a space on a button) acts on what has focus: the same gate as a press on it
        const sends = chords.filter((c) => /^(enter|return|space)$/i.test(c.split('+').pop() ?? ''));
        let send = false;
        if (sends.length) {
          const f = await d.send<FocusInfo | null>({ op: 'focus' }).catch(() => null);
          const enter = sends.some((c) => !/space$/i.test(c));
          if (f?.control) {
            const stop = gate(f.control, allowed);
            if (stop) return { ok: false, error: stop };
            const held = await guard(f.control, input, allowed);
            if (held) return { ok: false, error: held };
            send = gated(f.control);
          } else if (enter && f?.line && !f.combo) {
            if (!allowed) return { ok: false, error: REFUSE_ENTER };
            if (pressed) return { ok: false, error: REFUSE_AGAIN };
            send = true;
          }
          if (send && (chords.length > 1 || repeat > 1)) return { ok: false, error: REFUSE_ONE_KEY };
          if (send) pressed = true;
        }
        for (let r = 0; r < repeat; r++) for (const c of chords) await chord(c);
        await d.send({ op: 'typed' }).catch(() => undefined); // a Backspace or a shortcut changed the value: ours
        await human(150, 300);
        await d.settle();
        return { ok: true, text: send ? 'Pressed (Submit)' : 'Pressed', state: await state(), ...(send && { submit_pressed: true }) };
      }
      case 'scroll': {
        const p = await point(t);
        const n = Number(input.scroll_amount ?? 3) * 100;
        const dir = String(input.scroll_direction ?? 'down');
        await through(() => mouse('mouseWheel', p, { deltaX: dir === 'left' ? -n : dir === 'right' ? n : 0, deltaY: dir === 'up' ? -n : dir === 'down' ? n : 0 }));
        await human(300, 600);
        await d.settle(); // content that loads as it comes into view
        return { ok: true, text: 'Scrolled', state: await state() };
      }
      case 'scroll_to':
        await point(t); // resolving scrolls it into view
        return { ok: true, text: 'Scrolled into view', state: await state() };
      case 'form_input': {
        if (t?.type !== 'ref') return { ok: false, error: 'form_input needs a ref target' };
        const r = await d.send<{ ok: boolean; message: string; clickPoint?: Point } | null>({ op: 'form_input', ref: t.ref, value: input.value });
        if (!r) return { ok: false, error: 'form_input: the page did not answer' };
        if (r.clickPoint) {
          await click(r.clickPoint); // boxes get a real click, not a scripted tick
          return { ok: true, text: r.message, state: await state() };
        }
        if (!r.ok) return { ok: false, error: r.message };
        await d.settle(); // a choice can reveal or reload fields (a city after a country)
        return { ok: true, text: r.message, state: await state() };
      }
      case 'screenshot':
        return { ok: true, image: { media_type: 'image/jpeg', data: (await shot()).data }, state: await state() };
      case 'zoom': {
        const [x0 = 0, y0 = 0, x1 = 1280, y1 = 900] = (input.region as number[] | undefined) ?? [];
        const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
        return { ok: true, image: { media_type: 'image/jpeg', data: (await shot({ x: x0, y: y0, width: w, height: h })).data }, state: await state() };
      }
      case 'file_upload': {
        const ids = (input.document_ids as string[] | undefined) ?? [];
        const doc = ids[0];
        if (t?.type !== 'ref' || input.paths || ids.length !== 1 || (doc !== 'resume' && doc !== 'cover_letter')) return { ok: false, error: 'Refused: upload only the staged resume (document_ids: ["resume"]) or, on a cover-letter field, the cover letter (["cover_letter"]) onto a ref.' };
        const file = doc === 'cover_letter' ? ((await d.coverLetter?.()) ?? 'this browser cannot fetch it') : await d.resume();
        if (doc === 'cover_letter' && (!file || typeof file === 'string')) return { ok: false, error: `Plato has no cover letter file for this application: ${file || 'none was made'}. Do not retry and never upload the resume there: leave the field; if it is required, ask the seeker for it at the end (ASK).` };
        if (!file || typeof file === 'string') return { ok: false, error: `Plato could not fetch the seeker's resume: ${file || 'no resume was chosen for this application'}. Do not retry the upload; stop with BLOCKED and quote this reason.` };
        const r = await d.send<{ ok: boolean; message: string }>({ op: 'set_file', ref: t.ref, ...file, ...(doc === 'cover_letter' && { doc }) });
        if (!r.ok) return { ok: false, error: r.message };
        // The page may parse the file and fill fields from it, a few seconds later (Lever: name, email, phone,
        // links). Wait for that and say which fields it filled, so the model reads them instead of typing over them.
        await d.sleep(d.quick ? 50 : 1500);
        const filledBy = async () => (await d.send<Changed | null>({ op: 'changed' }).catch(() => null))?.fields ?? [];
        let filled = await filledBy();
        for (let i = 0; !filled.length && i < (d.quick ? 0 : 8); i++) {
          await d.sleep(500);
          filled = await filledBy();
        }
        if (filled.length && !d.quick) {
          await d.sleep(1000); // the rest of the parse lands
          filled = await filledBy();
        }
        // The input taking the file is not the site taking it: some (SmartRecruiters) keep their own list and show
        // nothing. Count it as uploaded only when the page shows the file's name (the review trusts this).
        const key = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').replace(/[^\p{L}\p{N}]+/gu, '');
        const shown = async () => key((await d.send<string>({ op: 'page_text' }).catch(() => '')) ?? '').includes(key(file.name));
        let seen = await shown();
        for (let i = 0; !seen && i < (d.quick ? 0 : 6); i++) {
          await d.sleep(500);
          seen = await shown();
        }
        if (!seen)
          return { ok: false, error: `The file input took ${file.name}, but the page does not show it, so the site did not take it. Try file_upload once on the upload area or its Upload button instead; if the page still does not show ${file.name}, stop with NEEDS_USER and ask the seeker to attach their ${doc === 'cover_letter' ? 'cover letter' : 'resume'}.` };
        const note = filled.length ? `. The page then filled from it: ${filled.map((f) => `${f.label} = "${f.value}"`).join('; ')}. Do not type into those; read the page again.` : '';
        return { ok: true, text: r.message + note, state: await state() };
      }
      case 'wait': {
        const s = Number(input.duration ?? 1);
        if (!(s >= 0 && s <= 30)) return { ok: false, error: 'duration: must be between 0 and 30 seconds' };
        await d.sleep(d.quick ? Math.min(s * 1000, 50) : s * 1000);
        await d.settle();
        return { ok: true, text: 'Waited', state: await state() };
      }
      case 'list_tabs':
        return { ok: true, text: 'Tabs listed', state: await state() };
      default:
        return { ok: false, error: `${name} is not available in this browser.` };
    }
  }

  return {
    /** One call, never thrown: a failure is the model's tool result. */
    async exec(call: BrowserCall, submitAllowed: boolean): Promise<CallResult> {
      try {
        return { call_id: call.call_id, ...(await run(call.name, call.input ?? {}, submitAllowed)) };
      } catch (e) {
        return { call_id: call.call_id, ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 500) };
      }
    },
    /**
     * An emailed code, not a model tool (v3/email-step.ts): into the page's code box, then its Verify / Continue button.
     * True once the box is gone. A code the page keeps is cleared again, so no later page read carries it.
     */
    async enterCode(code: string): Promise<boolean> {
      if (d.armed?.() || !/^[a-z0-9][a-z0-9 -]{2,14}$/i.test(code)) return false;
      const there = () => d.send<boolean>({ op: 'code_there' }).then((x) => x === true, () => true); // no answer: not proven gone
      try {
        await human(350, 850);
        const r = await d.send<{ submit: string | null } | null>({ op: 'code_fill', code });
        if (!r) return false;
        await human(500, 900);
        await d.settle();
        if (r.submit && (await there())) await click(await point({ type: 'ref', ref: r.submit })); // some pages go on by themselves
        for (let i = 0; i < 10; i++) {
          if (!(await there())) {
            await d.settle();
            await pace(500);
            if (!(await there())) return true; // still gone: not a spinner over a refused code
          }
          await pace(1000);
        }
      } catch {
        /* a press that could not be made: the same as a code not taken */
      }
      await d.send({ op: 'code_clear' }).catch(() => undefined);
      return false;
    },
    submitPressed: () => pressed,
  };
}
export type Executor = ReturnType<typeof createExecutor>;
