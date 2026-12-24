// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { createFileGuard, clearAsked, PICKER_ATTR } from '../src/content/file-guard';
import { createOverlay } from '../src/content/overlay';
import { describeAt, handle, readPage } from '../src/content/v3-reader';
import { noPicker } from '../src/v3/same-tab';
import { createExecutor, PICKER_ASKED, PICKER_HINT, type ExecDeps } from '../src/v3/executor';
import type { V3Op } from '../src/content/v3-reader';

if (!('replaceSync' in CSSStyleSheet.prototype)) {
  (globalThis as unknown as { CSSStyleSheet: unknown }).CSSStyleSheet = class { replaceSync() {} };
}

// A synthetic upload step (no site's markup): a styled label for a hidden file input, a JS "Upload" button, a Next.
const STEP = `<form><div class="up"><label for="cv" id="lab" class="btn">Upload resume</label><input type="file" id="cv" name="resume" hidden></div>
  <div><button type="button" id="js">Attach a file</button><input type="file" id="cover" hidden></div>
  <button type="button" id="next">Next</button></form>`;
const $ = (id: string) => document.getElementById(id)!;
// Whether a click on the file input reached its default action (the picker) or was canceled first.
const canceled = (input: HTMLElement, press: () => void) => {
  let seen: boolean | null = null;
  const on = (e: Event) => void (seen = e.defaultPrevented);
  input.addEventListener('click', on);
  press();
  input.removeEventListener('click', on);
  return seen;
};

// jsdom has no DataTransfer and takes only its own FileList: a stand-in for both
const stubFiles = (...ids: string[]) => {
  (window as unknown as { DataTransfer: unknown }).DataTransfer = class { list: File[] = []; items = { add: (f: File) => void this.list.push(f) }; get files() { return this.list; } };
  for (const id of ids) {
    let v: unknown = null;
    Object.defineProperty($(id), 'files', { get: () => v, set: (x) => void (v = x), configurable: true });
  }
};
const fileOf = (id: string) => (($(id) as HTMLInputElement).files ?? [])[0]?.name;
const upload = (ref: string) => handle(document, { op: 'set_file', ref, name: 'cv.pdf', mime: 'application/pdf', data: 'JVBERi0=' }) as { ok: boolean };
const refFor = (tree: string, text: string) => new RegExp(`"${text}" \\[(ref_\\d+)\\]`).exec(tree)![1]!;

beforeEach(() => {
  document.body.innerHTML = STEP;
  clearAsked();
  // jsdom lays nothing out: every element gets a small visible box
  Element.prototype.getBoundingClientRect = () => ({ x: 10, y: 10, left: 10, top: 10, right: 110, bottom: 30, width: 100, height: 20, toJSON: () => ({}) }) as DOMRect;
});

describe('no file picker during a run (owner 24 Dec: LinkedIn "Upload resume" opened the file system dialog)', () => {
  it('a click on a file input is canceled while the page is locked, and the input is remembered for file_upload', () => {
    const g = createFileGuard(document);
    g.set(true);
    expect(canceled($('cv'), () => $('cv').click())).toBe(true); // also what a page's input.click() sends
    expect(handle(document, { op: 'asked' })).toMatch(/^ref_\d+$/); // named once to the executor
    expect(handle(document, { op: 'asked' })).toBeNull();
    g.set(false);
  });
  it('a click on its label is canceled too (the label activates the input with a click)', () => {
    const g = createFileGuard(document);
    g.set(true);
    expect(canceled($('cv'), () => $('lab').click())).toBe(true);
    g.set(false);
  });
  it('outside a run the seeker\'s own click opens the picker as always; the guard follows the page lock', () => {
    expect(canceled($('cv'), () => $('cv').click())).toBe(false);
    const g = createFileGuard(document);
    const o = createOverlay(document, () => undefined, (on) => g.set(on));
    o.lock(true);
    expect(document.documentElement.hasAttribute(PICKER_ATTR)).toBe(true);
    o.pass(true); // Plato's own press: the lock lets it through, the picker still never opens
    expect(canceled($('cv'), () => $('lab').click())).toBe(true);
    o.pass(false);
    o.needsYou('Attach your resume'); // the seeker acts now: their picker works
    expect(document.documentElement.hasAttribute(PICKER_ATTR)).toBe(false);
    expect(canceled($('cv'), () => $('lab').click())).toBe(false);
    o.lock(true);
    o.lock(false); // the run ended
    expect(canceled($('cv'), () => $('cv').click())).toBe(false);
  });
  it('the reader says which presses open the picker: the input, its label, an Upload button by one; never Next', () => {
    readPage(document, 'interactive');
    const at = (el: Element) => {
      document.elementFromPoint = () => el;
      return describeAt(document, { x: 1, y: 1 });
    };
    expect(at($('lab'))).toMatchObject({ opensFile: true, fileRef: expect.stringMatching(/^ref_\d+$/) });
    expect(at($('cv'))).toMatchObject({ opensFile: true });
    expect(at($('js'))).toMatchObject({ opensFile: true });
    expect(at($('next'))?.opensFile).toBeUndefined();
  });
  it('page world: showPicker() and a click on a file input never put on the page do nothing during a run', () => {
    let shown = 0;
    (HTMLInputElement.prototype as unknown as { showPicker: () => void }).showPicker = () => void shown++;
    noPicker(window);
    const loose = document.createElement('input');
    loose.type = 'file';
    let clicked = 0;
    loose.addEventListener('click', () => void clicked++);
    document.documentElement.setAttribute(PICKER_ATTR, '');
    loose.showPicker();
    loose.click();
    expect([shown, clicked]).toEqual([0, 0]);
    document.documentElement.removeAttribute(PICKER_ATTR);
    loose.showPicker();
    loose.click();
    expect([shown, clicked]).toEqual([1, 1]);
  });
  it('page world: showOpenFilePicker() rejects as a closed dialog (AbortError) during a run, opens outside it', async () => {
    let opened = 0;
    const win = { HTMLInputElement: function () {}, document, DOMException, showOpenFilePicker: async () => void opened++ } as unknown as Window & typeof globalThis;
    noPicker(win);
    const open = (win as unknown as { showOpenFilePicker: () => Promise<unknown> }).showOpenFilePicker;
    document.documentElement.setAttribute(PICKER_ATTR, '');
    await expect(open()).rejects.toMatchObject({ name: 'AbortError' });
    expect(opened).toBe(0);
    document.documentElement.removeAttribute(PICKER_ATTR);
    await open();
    expect(opened).toBe(1);
  });
  it('an Upload button whose input already holds the file is pressed (on many forms it sends the chosen file)', async () => {
    stubFiles('cv', 'cover');
    const tree = readPage(document, 'interactive');
    const js = refFor(tree, 'Attach a file');
    const t = tab((ref) => handle(document, { op: 'describe', ref }));
    expect(await t.run(js)).toMatchObject({ ok: true, text: expect.stringMatching(/^Not clicked/) }); // no file yet: file_upload
    expect(upload(js).ok).toBe(true);
    expect(fileOf('cover')).toBe('cv.pdf');
    expect(await t.run(js)).toMatchObject({ ok: true, text: 'Clicked "Attach a file"' });
    expect(t.presses.length).toBe(1);
  });
  it('file_upload at an Upload button goes into the input by it, not into an older ask for another input', () => {
    $('lab').outerHTML = '<button type="button" id="up">Upload</button>'; // the resume's button names no input by itself
    stubFiles('cv', 'cover');
    const g = createFileGuard(document);
    g.set(true);
    $('cover').click(); // the page asked for the cover letter
    g.set(false);
    expect(upload(refFor(readPage(document, 'interactive'), 'Upload')).ok).toBe(true);
    expect([fileOf('cv'), fileOf('cover')]).toEqual(['cv.pdf', undefined]);
  });
  it('"Browse" is a file button only with a file word or as the whole label; "تحميل" (also download) is not one', () => {
    document.body.innerHTML = `<div><input type="file" id="f">
      <button id="b1">Browse files</button><button id="b2">Browse…</button><a id="b3" href="/jobs">Browse jobs</a><button id="b4">تحميل</button><button id="b5">ارفع السيرة الذاتية</button></div>`;
    readPage(document, 'interactive');
    const opens = (id: string) => {
      document.elementFromPoint = () => $(id);
      return !!describeAt(document, { x: 1, y: 1 })?.opensFile;
    };
    expect(['b1', 'b2', 'b3', 'b4', 'b5'].map(opens)).toEqual([true, true, false, false, true]);
  });
  it('file_upload still sets the file (into the input the page asked for, when the button names none)', () => {
    stubFiles('cv', 'cover');
    const g = createFileGuard(document);
    g.set(true);
    $('cover').click(); // the page's own script opened the cover-letter input
    g.set(false);
    const tree = readPage(document, 'interactive');
    const next = /"Next" \[(ref_\d+)\]/.exec(tree)![1]!;
    const r = handle(document, { op: 'set_file', ref: next, name: 'cv.pdf', mime: 'application/pdf', data: 'JVBERi0=' }) as { ok: boolean };
    expect(r.ok).toBe(true);
    expect((($('cover') as HTMLInputElement).files ?? [])[0]?.name).toBe('cv.pdf');
    // the hint's ref (the label's input) takes it directly
    document.elementFromPoint = () => $('lab');
    const fileRef = describeAt(document, { x: 1, y: 1 })!.fileRef!;
    expect(handle(document, { op: 'set_file', ref: fileRef, name: 'cv.pdf', mime: 'application/pdf', data: 'JVBERi0=' })).toMatchObject({ ok: true });
    expect((($('cv') as HTMLInputElement).files ?? [])[0]?.name).toBe('cv.pdf');
  });
});

// The executor never sends a press that opens the picker; it tells the model to use file_upload there.
function tab(els: Record<string, Record<string, unknown>> | ((ref: string) => unknown), asked: string | null = null) {
  const ops: V3Op[] = [];
  const presses: unknown[] = [];
  const deps: ExecDeps = {
    send: async <T,>(msg: V3Op): Promise<T> => {
      ops.push(msg);
      if (msg.op === 'describe') return (typeof els === 'function' ? els(msg.ref ?? '') : els[msg.ref ?? ''] ?? null) as T;
      if (msg.op === 'ready') return { ok: true, point: { x: 5, y: 5 } } as T;
      if (msg.op === 'asked') return asked as T;
      if (msg.op === 'info') return { url: 'https://jobs.example/apply', title: 'Apply', width: 1280, height: 900 } as T;
      if (msg.op === 'state') return { kind: 'APPLICATION_FORM', fields: 3 } as T;
      return undefined as T;
    },
    cdp: async (method, params) => void (method === 'Input.dispatchMouseEvent' && params?.type === 'mousePressed' && presses.push(params)),
    navigate: async () => undefined,
    settle: async () => undefined,
    activate: async () => undefined,
    resume: async () => null,
    sleep: async () => undefined,
    quick: true,
  };
  const ex = createExecutor(deps);
  return { run: (ref: string) => ex.exec({ call_id: 'c', name: 'left_click', input: { target: { type: 'ref', ref } } }, false), presses, ops };
}

describe('executor: a press that would open the file picker becomes a file_upload hint', () => {
  it('left_click on an Upload button is not sent; the model is told to file_upload on its input', async () => {
    const t = tab({ ref_1: { tag: 'LABEL', type: '', text: 'Upload resume', role: '', isSubmit: false, opensFile: true, fileRef: 'ref_7' } });
    const r = await t.run('ref_1');
    expect(r).toMatchObject({ ok: true, text: PICKER_HINT('ref_7') });
    expect(t.presses).toEqual([]);
  });
  it('an ordinary button is pressed as before; a picker the page opened anyway is named to the model', async () => {
    const next = { ref_2: { tag: 'BUTTON', type: 'button', text: 'Next', role: '', isSubmit: false } };
    expect(await tab(next).run('ref_2')).toMatchObject({ ok: true, text: 'Clicked "Next"' });
    const t = tab(next, 'ref_9');
    expect(await t.run('ref_2')).toMatchObject({ ok: true, text: `Clicked "Next"${PICKER_ASKED('ref_9')}` });
    expect(t.presses.length).toBe(1);
  });
});
