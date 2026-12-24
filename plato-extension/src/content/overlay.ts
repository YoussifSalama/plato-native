// Visible "Plato is working here" layer, like an assistant cursor: a soft glow around the
// tab, a labelled pill with a Stop button, and a cursor that glides to each field Plato
// filled. It changes no timing of the real fill and reads nothing.
// The lock (lock(true), 2 Dec 2026): while Plato works the page takes no clicks or keys from
// the person (a transparent shield + a keyboard guard), so a click mid-form (opening the CV
// preview) cannot pull the page from under Plato. Plato's own presses are real input events
// too: each runs inside pass(true) .. pass(false). Stop, a "needs you", and the end unlock.
// Styles use a constructable stylesheet so a page's CSP cannot strip them.
const CSS = `
:host { all: initial; }
.frame { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; box-shadow: inset 0 0 0 3px rgba(0,91,167,.55), inset 0 0 38px rgba(0,91,167,.28); animation: pulse 2.4s ease-in-out infinite; opacity: 0; transition: opacity .25s; }
.on .frame { opacity: 1; }
.pill { position: fixed; top: 12px; left: 50%; transform: translate(-50%,-80px); display: flex; align-items: center; gap: 10px; padding: 7px 8px 7px 14px; font: 600 13px/1 system-ui, sans-serif; white-space: nowrap; color: #fff; background: linear-gradient(135deg, #005ba7, #0a7fd0 55%, #00a1e2); border-radius: 999px; box-shadow: 0 6px 20px rgba(0,91,167,.4); pointer-events: auto; z-index: 2147483647; transition: transform .3s cubic-bezier(.2,1.2,.4,1); }
.on .pill { transform: translate(-50%,0); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #fff; animation: blink 1.2s infinite; }
.stop { all: unset; cursor: pointer; padding: 5px 11px; font: 600 12px/1 system-ui, sans-serif; color: #005ba7; background: #fff; border-radius: 999px; }
.cursor { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; opacity: 0; transition: transform .7s cubic-bezier(.25,.8,.25,1), opacity .25s; }
.cursor svg { display: block; filter: drop-shadow(0 2px 4px rgba(0,0,0,.35)); }
.cursor span { position: absolute; left: 18px; top: 16px; padding: 2px 7px; font: 600 11px/1.3 system-ui, sans-serif; color: #fff; background: linear-gradient(135deg, #005ba7, #0a7fd0 55%, #00a1e2); border-radius: 6px; white-space: nowrap; }
.shield { position: fixed; inset: 0; z-index: 2147483644; background: transparent; pointer-events: auto; cursor: not-allowed; display: none; }
.locked .shield { display: block; }
.passing .shield { display: none; }
.ring { position: fixed; z-index: 2147483645; pointer-events: none; border: 2px solid #00a1e2; border-radius: 6px; background: rgba(0,91,167,.1); opacity: 0; transition: opacity .25s, left .5s ease, top .5s ease, width .5s ease, height .5s ease; }
/* needs you: amber so it reads as a request, not progress */
.alert .pill { background: #d97706; }
.alert .frame { box-shadow: inset 0 0 0 3px rgba(217,119,6,.8), inset 0 0 44px rgba(217,119,6,.35); }
.alert .stop { color: #d97706; }
@keyframes pulse { 50% { box-shadow: inset 0 0 0 3px rgba(0,91,167,.85), inset 0 0 52px rgba(0,91,167,.4); } }
@keyframes blink { 50% { opacity: .3; } }
@media (prefers-reduced-motion: reduce) { .frame, .dot { animation: none; } .cursor { transition: none; } }
`;

export interface Overlay {
  show(): void;
  hide(): void;
  /** Auto-submit gave up: say so on the page and stay visible until the person acts. */
  needsYou(text?: string): void;
  /** Plato acts on the page again (after the person pressed Fix this or Continue): drop the amber "needs you". */
  working(): void;
  /** Glide the cursor over these elements one after another (visual only, never blocks). */
  tour(els: Element[]): void;
  /** The cursor moves to this field right before it is filled (the person sees the form being filled). */
  focus(el: Element): Promise<void>;
  /** The cursor glides to a point (a real press is about to land there). */
  pointAt(x: number, y: number): Promise<void>;
  /** Block the person's clicks and keys on the page (true) or give the page back (false). */
  lock(on: boolean): void;
  /** Let Plato's own press or key through the lock (true), then close it again (false). */
  pass(on: boolean): void;
}

export const LOCK_TEXT = 'Plato is filling this form. Press Stop to take over.';
const GUARDED = ['keydown', 'keyup', 'keypress', 'paste', 'drop', 'mousedown', 'mouseup', 'click', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu'];

// Plato's own cover over the page: the "is something on top of this button?" check must look through it.
export const ownCovers = new WeakSet<Element>();

export function createOverlay(doc: Document, onStop: () => void, onLock?: (on: boolean) => void): Overlay {
  let host: HTMLElement | undefined;
  let root: ShadowRoot | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let tourId = 0;
  let locked = false;
  let passing = false;
  // The keyboard (and any element stacked above the shield): blocked at the window, first, unless it is the pill's Stop.
  const guard = (e: Event) => {
    if (!locked || passing || (host && e.composedPath().includes(host))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  const build = () => {
    host = doc.createElement('div');
    ownCovers.add(host);
    root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
    const wrap = doc.createElement('div');
    wrap.className = 'wrap';
    const frame = doc.createElement('div');
    frame.className = 'frame';
    const pill = doc.createElement('div');
    pill.className = 'pill';
    const dot = doc.createElement('span');
    dot.className = 'dot';
    const label = doc.createElement('span');
    label.className = 'label';
    label.textContent = 'Plato is working on this tab';
    const stop = doc.createElement('button');
    stop.className = 'stop';
    stop.textContent = 'Stop';
    stop.addEventListener('click', () => {
      api.lock(false); // Stop gives the page back at once
      api.hide();
      onStop();
    });
    pill.append(dot, label, stop);
    const cursor = doc.createElement('div');
    cursor.className = 'cursor';
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '22');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 2l16 9-7 2-3 7z');
    path.setAttribute('fill', '#005ba7');
    path.setAttribute('stroke', '#fff');
    path.setAttribute('stroke-width', '1.5');
    svg.append(path);
    const tag = doc.createElement('span');
    tag.textContent = 'Plato';
    cursor.append(svg, tag);
    const ring = doc.createElement('div');
    ring.className = 'ring';
    const shield = doc.createElement('div');
    shield.className = 'shield';
    wrap.append(shield, frame, ring, cursor, pill);
    root.append(wrap);
    doc.documentElement.append(host);
  };

  const q = (c: string) => root!.querySelector<HTMLElement>(`.${c}`)!;
  const bump = () => {
    clearTimeout(idle);
    idle = setTimeout(() => !locked && api.hide(), 6000); // quiet for 6s: get out of the way (a locked page keeps its pill)
  };

  const api: Overlay = {
    lock(on) {
      if (on === locked) return;
      locked = on;
      passing = false;
      onLock?.(on); // content/file-guard.ts: no file picker while the page is Plato's
      const win = doc.defaultView;
      for (const t of GUARDED) (on ? win?.addEventListener : win?.removeEventListener)?.call(win, t, guard, true);
      if (on) {
        api.working();
        clearTimeout(idle);
        q('label').textContent = LOCK_TEXT;
      } else if (root) q('label').textContent = 'Plato is working on this tab';
      if (root) q('wrap').classList.toggle('locked', on);
      if (root) q('wrap').classList.remove('passing');
    },
    pass(on) {
      passing = on && locked;
      if (root) q('wrap').classList.toggle('passing', passing);
    },
    show() {
      if (!host) build();
      if (!host!.isConnected) doc.documentElement.append(host!);
      q('wrap').classList.add('on');
      bump();
    },
    needsYou(text = 'Plato needs you here') {
      api.lock(false); // the person has to act on the page now
      api.show();
      clearTimeout(idle); // stay until the person acts
      q('label').textContent = text.slice(0, 80);
      q('wrap').classList.add('alert');
    },
    working() {
      api.show();
      if (!q('wrap').classList.contains('alert')) return;
      q('wrap').classList.remove('alert');
      q('label').textContent = locked ? LOCK_TEXT : 'Plato is working on this tab';
    },
    hide() {
      tourId++;
      clearTimeout(idle);
      if (!root) return;
      q('wrap').classList.remove('on');
      q('cursor').style.opacity = '0';
      q('ring').style.opacity = '0';
    },
    focus(el) {
      api.show();
      tourId++; // a live fill cancels any replay
      const cursor = q('cursor');
      const ring = q('ring');
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return Promise.resolve(); // hidden control (a file input behind a button): nothing to point at
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const r2 = el.getBoundingClientRect();
      cursor.style.opacity = '1';
      cursor.style.transform = `translate(${Math.round(r2.left + Math.min(r2.width / 2, 40))}px, ${Math.round(r2.top + r2.height / 2)}px)`;
      Object.assign(ring.style, { opacity: '1', left: `${r2.left - 3}px`, top: `${r2.top - 3}px`, width: `${r2.width + 6}px`, height: `${r2.height + 6}px` });
      bump();
      return new Promise((resolve) => setTimeout(resolve, typeof __FLAVOR__ !== 'undefined' && __FLAVOR__ === 'fixtures' ? 20 : 750)); // the glide (.7s), then it starts
    },
    pointAt(x, y) {
      api.show();
      tourId++;
      const cursor = q('cursor');
      cursor.style.opacity = '1';
      cursor.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      q('ring').style.opacity = '0';
      bump();
      return new Promise((resolve) => setTimeout(resolve, typeof __FLAVOR__ !== 'undefined' && __FLAVOR__ === 'fixtures' ? 20 : 650));
    },
    tour(els) {
      api.show();
      const id = ++tourId;
      const cursor = q('cursor');
      const ring = q('ring');
      const step = (i: number) => {
        if (id !== tourId || i >= Math.min(els.length, 10)) {
          if (id === tourId) {
            cursor.style.opacity = '0';
            ring.style.opacity = '0';
          }
          return;
        }
        const el = els[i]!;
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const r = el.getBoundingClientRect();
        cursor.style.opacity = '1';
        cursor.style.transform = `translate(${Math.round(r.left + Math.min(r.width / 2, 40))}px, ${Math.round(r.top + r.height / 2)}px)`;
        Object.assign(ring.style, { opacity: '1', left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
        bump();
        setTimeout(() => step(i + 1), 520);
      };
      step(0);
    },
  };
  return api;
}
