// While Plato applies in a job's tab, everything the page would open in a NEW tab opens in THIS tab instead:
// an Apply link with target=_blank, a script's window.open, a form posting to a new window. The run then simply
// reads the next page where it already works, through as many pages as the application takes (listing -> company
// job page -> Apply -> form). Runs in the page's own JS world (the content script's world can't replace
// window.open), installed through the debugger Plato already holds on that tab, on every page the tab loads.
// Only while the run holds the tab: detaching the debugger removes it for the next page.

export function sameTab(win: Window & typeof globalThis) {
  const w = win as Window & typeof globalThis & { __platoSameTab?: boolean };
  if (w.__platoSameTab) return;
  w.__platoSameTab = true;
  const go = (url: string | URL) => {
    const href = new URL(String(url), w.location.href).href;
    if (/^https?:/i.test(href)) w.location.assign(href);
  };
  const open = w.open;
  // A stand-in for the new window: pages often open a blank one, then set its location.
  const standIn = () => {
    const loc = { assign: go, replace: go, set href(v: string) { go(v); }, get href() { return w.location.href; } };
    const fake: Record<string, unknown> = { closed: false, opener: null, focus() {}, blur() {}, close() {}, document: { write() {}, close() {} } };
    Object.defineProperty(fake, 'location', { get: () => loc, set: (v: string) => go(v) });
    return fake as unknown as Window;
  };
  w.open = function (url?: string | URL, target?: string, features?: string) {
    if (target === '_self' || target === '_parent' || target === '_top') return open.call(w, url, target, features);
    if (url && String(url) !== 'about:blank') {
      go(url);
      return w;
    }
    return standIn();
  } as typeof w.open;
  // Links and forms that name another window: same window. Capture phase, before the page's own handlers.
  const retarget = (el: Element | null) => {
    if (el && 'target' in el && (el as HTMLAnchorElement).target && !/^_(self|parent|top)$/i.test((el as HTMLAnchorElement).target)) (el as HTMLAnchorElement).target = '_self';
  };
  w.document.addEventListener('click', (e) => retarget((e.target as Element | null)?.closest?.('a[target],area[target]') ?? null), true);
  w.document.addEventListener('submit', (e) => retarget(e.target as Element | null), true);
}

// The file picker's page-world half (the content script's half is content/file-guard.ts, which cancels the click a
// picker needs). showPicker() opens it with no click, and a page may click a file input it never put on the page
// (document.createElement('input').click()): no click reaches the content script then; window.showOpenFilePicker()
// needs no input at all. All three do nothing while the content script marks the page as the run's (PICKER_ATTR on <html>, set and removed with the page lock).
export function noPicker(win: Window & typeof globalThis) {
  const w = win as Window & typeof globalThis & { __platoNoPicker?: boolean };
  if (w.__platoNoPicker || !w.HTMLInputElement) return;
  w.__platoNoPicker = true;
  const proto = w.HTMLInputElement.prototype;
  const held = (el: HTMLInputElement) => el.type === 'file' && w.document.documentElement.hasAttribute('data-plato-no-picker');
  const show = proto.showPicker;
  if (show) proto.showPicker = function (this: HTMLInputElement) {
    if (!held(this)) return show.call(this);
  };
  const click = proto.click;
  proto.click = function (this: HTMLInputElement) {
    if (!(held(this) && !this.isConnected)) return click.call(this); // on the page: the content script cancels it
  };
  // the File System Access picker: no input at all. Rejected as if the seeker closed the dialog (AbortError).
  const fsa = w as unknown as { showOpenFilePicker?: (...a: unknown[]) => Promise<unknown> };
  const open = fsa.showOpenFilePicker;
  if (open) fsa.showOpenFilePicker = function (this: unknown, ...a: unknown[]) {
    if (w.document.documentElement.hasAttribute('data-plato-no-picker')) return Promise.reject(new w.DOMException('', 'AbortError'));
    return open.apply(this, a);
  };
}

/** Both functions as page source, for CDP (Runtime.evaluate / Page.addScriptToEvaluateOnNewDocument). */
export const SAME_TAB_SOURCE = `(${sameTab.toString()})(window);(${noPicker.toString()})(window);`;
