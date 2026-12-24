// While Plato applies on this tab, the device's file picker never opens (owner 2026-12-24: LinkedIn's "Upload resume"
// opened the file system dialog). The upload itself never needs it: file_upload puts the staged resume straight into
// the file input (content/v3-reader.ts setFile). A click on a file input, whoever sends it (the model's press on an
// "Upload" label, the label's activation, a page script's input.click()), is canceled here before the browser acts on
// it, and the input is remembered as the one the page asked for, so the run follows with file_upload to it.
// showPicker() fires no click: the page-world half (v3/same-tab.ts noPicker) stops it, keyed on PICKER_ATTR.
// Only while the page is locked for a run (content/overlay.ts lock): outside a run, and while the seeker is asked to act
// ("needs you"), their own clicks open the picker as always.

export const PICKER_ATTR = 'data-plato-no-picker';
const isFile = (e: unknown): e is HTMLInputElement => !!e && (e as Element).tagName === 'INPUT' && (e as HTMLInputElement).type === 'file';

let asked: { el: HTMLInputElement; at: number; fresh: boolean } | null = null;
const FRESH_MS = 60_000;

/** The file input the page last asked for (a canceled picker), while it is on the page and the ask is recent. */
export function askedInput(now = Date.now()): HTMLInputElement | null {
  return asked && asked.el.isConnected && now - asked.at < FRESH_MS ? asked.el : null;
}
/** The input asked for since the last call (once per ask): the executor tells the model to upload into it. */
export function takeNewAsk(): HTMLInputElement | null {
  const el = asked?.fresh ? askedInput() : null;
  if (asked) asked.fresh = false;
  return el;
}
export function clearAsked() {
  asked = null;
}

export function createFileGuard(doc: Document) {
  let on = false;
  const cancel = (e: Event) => {
    const t = e.composedPath()[0] ?? e.target; // the real target, also inside an open shadow root (LinkedIn's dialog)
    if (!isFile(t)) return;
    e.preventDefault(); // a canceled click skips the input's activation: no picker
    asked = { el: t, at: Date.now(), fresh: true };
  };
  return {
    set(next: boolean) {
      if (next === on) return;
      on = next;
      const win = doc.defaultView;
      (on ? win?.addEventListener : win?.removeEventListener)?.call(win, 'click', cancel, true);
      if (on) doc.documentElement.setAttribute(PICKER_ATTR, '');
      else doc.documentElement.removeAttribute(PICKER_ATTR);
    },
    active: () => on,
  };
}
