import { describe, expect, it } from 'vitest';
import { REFUSE_PASSWORD, type Changed, type FocusInfo, type V3Op } from '../src/content/v3-reader';
import { createExecutor, FIELD_SHOT, REFUSE_LOCKED, REFUSE_REVIEW, NEW_PASSWORD, REFUSE_PLACEHOLDER, SAVED_PASSWORD, REFUSE_AGAIN, REFUSE_ARMED, REFUSE_ENTER, REFUSE_FILLED, REFUSE_ONE_KEY, REFUSE_SUBMIT, MAX_SIDE, type ExecDeps } from '../src/v3/executor';

// A fake tab: the content script answers refs by a small table; chrome.debugger calls are recorded.
function tab(o: { code?: { fill: { submit: string | null } | null; there: boolean[] }; submitRef?: string; focus?: FocusInfo | null; armed?: boolean; shotFailsFirst?: boolean; resume?: boolean; letter?: string | null; formInput?: { ok: boolean; message: string; clickPoint?: { x: number; y: number } }; changed?: Changed; password?: ExecDeps['password']; viewport?: number[]; pageText?: string; state?: Record<string, unknown>; els?: Record<string, Record<string, unknown>> } = {}) {
  const cdp: { method: string; params: Record<string, unknown> }[] = [];
  const ops: V3Op[] = [];
  const nav: string[] = [];
  let activated = 0, settled = 0, shots = 0;
  const deps: ExecDeps = {
    send: async <T,>(msg: V3Op): Promise<T> => {
      ops.push(msg);
      switch (msg.op) {
        case 'info': return { url: 'https://jobs.example/apply', title: 'Apply', width: 1280, height: 900 } as T;
        case 'resolve': return (msg.ref === 'ref_gone' ? null : { x: 100, y: 200 }) as T;
        case 'ready': return (msg.ref === 'ref_gone' ? { ok: false, reason: `Unknown or stale ref: ${msg.ref}. Call read_page again for current refs.` } : msg.ref === 'ref_covered' ? { ok: false, reason: 'Not pressed: something covers it: div "We use cookies" (close or answer that first).' } : { ok: true, point: { x: 100, y: 200 } }) as T;
        case 'describe': return (msg.ref && o.els?.[msg.ref] ? o.els[msg.ref] : msg.ref === o.submitRef ? { tag: 'BUTTON', type: 'submit', text: 'Submit application', role: '', isSubmit: true } : msg.ref === 'ref_gone' ? null : msg.ref === 'ref_step' ? { tag: 'BUTTON', type: 'submit', text: 'Save & continue', role: '', isSubmit: false, isStep: true } : msg.ref === 'ref_sendstep' ? { tag: 'BUTTON', type: 'button', text: 'Submit application', role: '', isSubmit: false, isStep: true } : { tag: 'BUTTON', type: 'button', text: 'Next', role: '', isSubmit: false }) as T;
        case 'read_page': return 'textbox "Name" required [ref_1]\nbutton "Next" [ref_2]' as T;
        case 'find': return `button "Next" [ref_2]` as T;
        case 'page_text': return (o.pageText ?? 'Apply here · CV.pdf uploaded') as T;
        case 'form_input': return (o.formInput ?? { ok: true, message: 'Set to "x"' }) as T;
        case 'set_file': return { ok: true, message: `Uploaded ${msg.name}` } as T;
        case 'changed': return (o.changed ?? { active: null, password: false, fields: [] }) as T;
        case 'typed': return { ok: true } as T;
        case 'state': return (o.state ?? { captcha: false }) as T;
        case 'focus': return (o.focus ?? null) as T;
        case 'asked': return null as T; // no file picker the page tried to open
        case 'rect': return (msg.ref === 'ref_gone' ? null : { x: 300, y: 400, width: 200, height: 30, sx: 0, sy: 50 }) as T;
        case 'scroll_back': return undefined as T;
        case 'code_fill': return (o.code?.fill ?? null) as T;
        case 'code_there': return (o.code?.there.shift() ?? false) as T;
        case 'code_clear': return true as T;
      }
    },
    cdp: async (method, params = {}) => {
      cdp.push({ method, params });
      if (method === 'Page.captureScreenshot') {
        shots++;
        if (o.shotFailsFirst && shots === 1) throw new Error('Unable to capture screenshot');
        return { data: '/9j/4AAQ' };
      }
      if (method === 'Runtime.evaluate' && o.viewport) return { result: { value: o.viewport } };
      return {};
    },
    navigate: async (url) => void nav.push(url),
    settle: async () => void settled++,
    activate: async () => void activated++,
    resume: async () => (o.resume === false ? null : { name: 'cv.pdf', mime: 'application/pdf', data: 'JVBERi0=' }),
    coverLetter: async () => (o.letter === undefined ? { name: 'Test_Seeker_Cover_Letter.pdf', mime: 'application/pdf', data: 'JVBERi0x' } : o.letter),
    sleep: async () => undefined,
    quick: true,
    password: o.password,
    armed: () => !!o.armed,
  };
  const ex = createExecutor(deps);
  const run = (name: string, input: Record<string, unknown> = {}, allowed = false) => ex.exec({ call_id: `c-${name}`, name, input }, allowed);
  const clicks = () => cdp.filter((c) => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mousePressed');
  return { ex, run, cdp, ops, nav, clicks, counts: () => ({ activated, settled, shots }) };
}
const ref = (r: string) => ({ target: { type: 'ref', ref: r } });

describe('executor: the Submit gate (code, not prompt)', () => {
  it('refuses a press on the Submit control until the backend allowed it; nothing reaches the page', async () => {
    const t = tab({ submitRef: 'ref_s' });
    const r = await t.run('left_click', ref('ref_s'), false);
    expect(r).toEqual({ call_id: 'c-left_click', ok: false, error: REFUSE_SUBMIT });
    expect(t.clicks()).toEqual([]);
    expect(t.ex.submitPressed()).toBe(false);
  });
  it('allowed: presses once with real mouse events, reports the press as Submit, then refuses a second press for good', async () => {
    const t = tab({ submitRef: 'ref_s' });
    const r = await t.run('left_click', ref('ref_s'), true);
    expect(r).toMatchObject({ ok: true, text: 'Clicked "Submit application" (Submit)' });
    expect(t.clicks().length).toBe(1);
    expect(t.ex.submitPressed()).toBe(true);
    expect(await t.run('left_click', ref('ref_s'), true)).toMatchObject({ ok: false, error: REFUSE_AGAIN });
    expect(t.clicks().length).toBe(1);
  });
  it('a coordinate click is gated the same way (what is under the point is asked first)', async () => {
    const t = tab({ submitRef: 'ref_s' });
    // the fake answers "Next" for any coordinate: an ordinary press, the brain's own call
    const r = await t.run('left_click', { target: { type: 'coordinate', x: 10, y: 20 } }, false);
    expect(r.ok).toBe(true);
    expect(t.ops.some((o) => o.op === 'describe' && 'x' in o && o.x === 10)).toBe(true);
  });
  it('no page guard: any other press or key goes through before Submit is allowed (a step of a multi-page form, an Enter)', async () => {
    const t = tab();
    expect(await t.run('left_click', ref('ref_2'), false)).toMatchObject({ ok: true });
    expect(await t.run('key', { text: 'Return' }, false)).toMatchObject({ ok: true });
    expect(t.ops.some((o) => (o.op as string) === 'guard')).toBe(false);
  });
  it('after the one Submit press, the Submit control is refused for good; other presses still work', async () => {
    const t = tab({ submitRef: 'ref_s' });
    expect(await t.run('left_click', ref('ref_s'), true)).toMatchObject({ ok: true, text: 'Clicked "Submit application" (Submit)' });
    expect(await t.run('left_click', ref('ref_s'), true)).toMatchObject({ ok: false, error: REFUSE_AGAIN });
    expect(await t.run('left_click', ref('ref_2'), true)).toMatchObject({ ok: true });
    expect(await t.run('key', { text: 'Tab' }, true)).toMatchObject({ ok: true });
  });
});

describe('executor: the Submit gate on keys and on steps once armed (review before Submit)', () => {
  const keys = (t: ReturnType<typeof tab>) => t.cdp.filter((c) => c.method === 'Input.dispatchKeyEvent');
  const textBox: FocusInfo = { line: true, combo: false };
  it('Enter in a single-line box of a form is refused until Submit is allowed; nothing reaches the page', async () => {
    const t = tab({ focus: textBox });
    expect(await t.run('key', { text: 'Enter' }, false)).toEqual({ call_id: 'c-key', ok: false, error: REFUSE_ENTER });
    expect(await t.run('key', { text: 'Return' }, false)).toMatchObject({ ok: false, error: REFUSE_ENTER });
    expect(keys(t)).toEqual([]);
    expect(t.ex.submitPressed()).toBe(false);
  });
  it('Enter in a combobox / type-ahead picks an option: allowed', async () => {
    const t = tab({ focus: { line: true, combo: true } });
    expect(await t.run('key', { text: 'Enter' }, false)).toMatchObject({ ok: true, text: 'Pressed' });
    expect(keys(t).length).toBe(2);
    expect(t.ex.submitPressed()).toBe(false);
  });
  it('Enter outside a form box (nothing focused, a textarea) and other keys are not gated', async () => {
    const t = tab({ focus: { line: false, combo: false } });
    expect(await t.run('key', { text: 'Enter' }, false)).toMatchObject({ ok: true });
    expect(await t.run('key', { text: 'Tab' }, false)).toMatchObject({ ok: true });
  });
  it('Enter on a focused Submit button is the Submit press: refused until allowed', async () => {
    const t = tab({ focus: { line: false, combo: false, control: { tag: 'BUTTON', type: 'submit', text: 'Submit application', role: '', isSubmit: true } } });
    expect(await t.run('key', { text: 'Enter' }, false)).toMatchObject({ ok: false, error: REFUSE_SUBMIT });
    expect(await t.run('key', { text: 'space' }, false)).toMatchObject({ ok: false, error: REFUSE_SUBMIT });
    expect(keys(t)).toEqual([]);
  });
  it('after permission, Enter in the form box is the one press, reported as such; a second is refused; it must be alone', async () => {
    const t = tab({ focus: textBox, armed: true });
    expect(await t.run('key', { text: 'Enter Enter' }, true)).toMatchObject({ ok: false, error: REFUSE_ONE_KEY });
    expect(await t.run('key', { text: 'Enter' }, true)).toMatchObject({ ok: true, text: 'Pressed (Submit)', submit_pressed: true });
    expect(t.ex.submitPressed()).toBe(true);
    expect(await t.run('key', { text: 'Enter' }, true)).toMatchObject({ ok: false, error: REFUSE_AGAIN });
  });
  it('armed (SUBMIT_READY sent) and not allowed: a step (Continue) or submit-type button is refused; ordinary presses still work', async () => {
    const t = tab({ armed: true });
    expect(await t.run('left_click', ref('ref_step'), false)).toMatchObject({ ok: false, error: REFUSE_ARMED });
    expect(await t.run('double_click', ref('ref_step'), false)).toMatchObject({ ok: false, error: REFUSE_ARMED });
    expect(t.clicks()).toEqual([]);
    expect(await t.run('left_click', ref('ref_2'), false)).toMatchObject({ ok: true }); // "Next" of type=button: not a step of the form
    expect(t.ex.submitPressed()).toBe(false);
  });
  it('not armed: the same step is the brain’s own call (multi-page forms move on)', async () => {
    const t = tab({ armed: false });
    expect(await t.run('left_click', ref('ref_step'), false)).toMatchObject({ ok: true });
    expect(t.ex.submitPressed()).toBe(false);
  });
  it('after permission: the Submit press goes through once and is reported to the backend; a step pressed then counts as that press', async () => {
    const t = tab({ submitRef: 'ref_s', armed: true });
    expect(await t.run('left_click', ref('ref_s'), true)).toMatchObject({ ok: true, text: 'Clicked "Submit application" (Submit)', submit_pressed: true });
    expect(t.clicks().length).toBe(1);
    const u = tab({ armed: true });
    expect(await u.run('left_click', ref('ref_step'), true)).toMatchObject({ ok: true, text: 'Clicked "Save & continue" (Submit)', submit_pressed: true });
    expect(await u.run('left_click', ref('ref_step'), true)).toMatchObject({ ok: false, error: REFUSE_AGAIN });
    expect(u.clicks().length).toBe(1);
  });
  it('an ordinary press never carries the report', async () => {
    const t = tab({ armed: true });
    expect((await t.run('left_click', ref('ref_2'), true)).submit_pressed).toBeUndefined();
  });
});

describe('executor: a person\'s pace (the reliability layer)', () => {
  it('a press rests on the control first, then presses and releases, then lets the page settle', async () => {
    const t = tab();
    await t.run('left_click', ref('ref_2'), false);
    const mouse = t.cdp.filter((c) => c.method === 'Input.dispatchMouseEvent').map((c) => c.params.type);
    expect(mouse).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
    expect(t.counts().settled).toBeGreaterThan(0);
  });
  it('a control that is covered is never pressed; the model hears what covers it', async () => {
    const t = tab();
    const r = await t.run('left_click', ref('ref_covered'), false);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('something covers it') });
    expect(t.clicks()).toEqual([]);
  });
  it('typing and a changed value both wait for the page (suggestions, revealed fields) before the next look', async () => {
    const t = tab();
    await t.run('type', { text: 'Cairo' });
    const afterType = t.counts().settled;
    expect(afterType).toBe(1);
    await t.run('form_input', { ...ref('ref_1'), value: 'Egypt' });
    expect(t.counts().settled).toBe(afterType + 1);
    expect(t.cdp.filter((c) => c.method === 'Input.insertText').map((c) => c.params.text).join('')).toBe('Cairo');
  });
});

describe('executor: members', () => {
  it('every successful result carries the one-tab browser state', async () => {
    const t = tab();
    for (const [name, input] of [['read_page', { filter: 'interactive' }], ['find', { query: 'next' }], ['get_page_text', {}], ['scroll_to', ref('ref_1')], ['wait', { duration: 1 }], ['list_tabs', {}], ['navigate', { url: 'https://jobs.example/apply' }]] as const) {
      const r = await t.run(name, input as Record<string, unknown>);
      expect(r.ok, name).toBe(true);
      expect(r.state?.tabs, name).toEqual([{ tab_id: 'tab_1', title: 'Apply', url: 'https://jobs.example/apply', active: true }]);
    }
    expect(t.nav).toEqual(['https://jobs.example/apply']);
    expect(t.counts().settled).toBe(1); // wait settles the page
  });
  it('type inserts text through CDP; key presses chords with modifiers', async () => {
    const t = tab();
    await t.run('type', { text: 'Cairo' });
    expect(t.cdp.filter((c) => c.method === 'Input.insertText').map((c) => c.params.text).join('')).toBe('Cairo');
    await t.run('key', { text: 'ctrl+a Backspace' }, true);
    const keys = t.cdp.filter((c) => c.method === 'Input.dispatchKeyEvent').map((c) => `${c.params.type}:${c.params.key}:${c.params.modifiers}`);
    expect(keys).toEqual(['rawKeyDown:a:2', 'keyUp:a:2', 'rawKeyDown:Backspace:0', 'keyUp:Backspace:0']);
  });
  it('form_input: a box comes back with a point and gets a real click; a refused value is the model’s error', async () => {
    const box = tab({ formInput: { ok: true, message: 'Checked', clickPoint: { x: 5, y: 6 } } });
    expect(await box.run('form_input', { ...ref('ref_7'), value: true })).toMatchObject({ ok: true, text: 'Checked' });
    expect(box.clicks().map((c) => [c.params.x, c.params.y])).toEqual([[5, 6]]);
    const bad = tab({ formInput: { ok: false, message: 'No option matches "Mars"' } });
    expect(await bad.run('form_input', { ...ref('ref_5'), value: 'Mars' })).toMatchObject({ ok: false, error: 'No option matches "Mars"' });
  });
  it('a stale ref is an error the model can act on', async () => {
    const t = tab();
    const r = await t.run('left_click', ref('ref_gone'));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Unknown or stale ref: ref_gone/);
  });
  it('file_upload takes only the staged resume onto a ref', async () => {
    const t = tab();
    expect((await t.run('file_upload', { ...ref('ref_6'), paths: ['/etc/passwd'] })).error).toMatch(/only the staged resume/);
    expect((await t.run('file_upload', { ...ref('ref_6'), document_ids: ['cover'] })).error).toMatch(/only the staged resume/);
    expect(await t.run('file_upload', { ...ref('ref_6'), document_ids: ['resume'] })).toMatchObject({ ok: true, text: 'Uploaded cv.pdf' });
    expect(t.ops.find((o) => o.op === 'set_file')).toMatchObject({ ref: 'ref_6', name: 'cv.pdf', data: 'JVBERi0=' });
    const none = tab({ resume: false });
    expect((await none.run('file_upload', { ...ref('ref_6'), document_ids: ['resume'] })).error).toMatch(/could not fetch the seeker's resume: no resume was chosen/); // the reason, never a bare "no resume"
  });
  it('file_upload ["cover_letter"]: the cover-letter PDF, marked for the cover-letter input; none = no file, never the resume', async () => {
    const t = tab({ pageText: 'Resume · cv.pdf · Cover letter · Test_Seeker_Cover_Letter.pdf' });
    expect(await t.run('file_upload', { ...ref('ref_7'), document_ids: ['cover_letter'] })).toMatchObject({ ok: true, text: 'Uploaded Test_Seeker_Cover_Letter.pdf' });
    expect(t.ops.find((o) => o.op === 'set_file')).toMatchObject({ ref: 'ref_7', name: 'Test_Seeker_Cover_Letter.pdf', doc: 'cover_letter' });
    const none = tab({ letter: 'Plato answered 404: No cover letter for this job' });
    const r = await none.run('file_upload', { ...ref('ref_7'), document_ids: ['cover_letter'] });
    expect(r.error).toMatch(/no cover letter file for this application: Plato answered 404.*never upload the resume there/);
    expect(none.ops.some((o) => o.op === 'set_file')).toBe(false);
    expect((await t.run('file_upload', { ...ref('ref_7'), document_ids: ['resume', 'cover_letter'] })).error).toMatch(/^Refused/);
  });
  it('screenshot: a tab Chrome did not paint is brought forward once and captured again; zoom clips', async () => {
    const t = tab({ shotFailsFirst: true });
    const r = await t.run('screenshot');
    expect(r).toMatchObject({ ok: true, image: { media_type: 'image/jpeg', data: '/9j/4AAQ' } });
    expect(t.counts()).toMatchObject({ activated: 1, shots: 2 });
    await t.run('zoom', { region: [100, 200, 740, 600] });
    expect(t.cdp.at(-1)?.params).toEqual({ format: 'jpeg', quality: 80, clip: { x: 100, y: 200, width: 640, height: 400, scale: 2 } });
  });
  it('screenshots: 30+ captures on a big high-DPI viewport, scrolled; the viewport only, no image side over MAX_SIDE, clicks mapped back', async () => {
    // 2560x1440 CSS px at devicePixelRatio 2 = 5120x2880 device px, scrolled 3000 px down
    const t = tab({ viewport: [0, 3000, 2560, 1440, 2], submitRef: 'ref_s' });
    const sizes: number[] = [];
    for (let i = 0; i < 32; i++) {
      await t.run(i % 4 === 3 ? 'zoom' : 'screenshot', i % 4 === 3 ? { region: [0, 0, 1568 / (1 + i), 100] } : {});
      const { clip } = t.cdp.at(-1)!.params as { clip: { x: number; y: number; width: number; height: number; scale: number } };
      sizes.push(Math.round(clip.width * clip.scale * 2), Math.round(clip.height * clip.scale * 2)); // what Chrome renders
      expect(clip.y).toBeGreaterThanOrEqual(3000); // the visible viewport, not the top of the page
    }
    expect(Math.max(...sizes)).toBeLessThanOrEqual(MAX_SIDE);
    expect(sizes.slice(0, 2)).toEqual([1568, 882]); // aspect kept
    await t.run('screenshot');
    expect(await t.run('left_click', { target: { type: 'coordinate', x: 784, y: 441 } })).toMatchObject({ ok: true }); // the middle of that screenshot
    expect(t.clicks().at(-1)?.params).toMatchObject({ x: 1280, y: 720 }); // the middle of the viewport, in CSS px
  });
  it("a multi-page form's step (Save & continue) is pressed before Submit is allowed: the page moves on", async () => {
    const t = tab();
    const r = await t.run('left_click', { target: { type: 'ref', ref: 'ref_step' } }, false);
    expect(r).toMatchObject({ ok: true, text: 'Clicked "Save & continue" (next step)' });
    expect(t.clicks()).toHaveLength(1);
  });
  it('members this browser does not serve are refused, never thrown', async () => {
    const t = tab();
    expect(await t.run('new_tab', { url: 'https://x' })).toEqual({ call_id: 'c-new_tab', ok: false, error: 'new_tab is not available in this browser.' });
    expect(await t.run('javascript_exec', { code: '1' })).toMatchObject({ ok: false });
    expect((await t.run('wait', { duration: 99 })).error).toMatch(/between 0 and 30/);
  });
});

describe('a value the page filled since the last read is never typed over (Lever fills name, email and phone from the resume)', () => {
  const filled: Changed = { active: 'ref_1', password: false, fields: [{ ref: 'ref_1', label: 'Full name *', value: 'Test Seeker' }] };
  it('type into such a field is refused with the value the field holds; nothing is inserted', async () => {
    const t = tab({ changed: filled });
    expect(await t.run('type', { text: 'Test Seeker' })).toEqual({ call_id: 'c-type', ok: false, error: REFUSE_FILLED('Full name *', 'Test Seeker') });
    expect(t.cdp.filter((c) => c.method === 'Input.insertText')).toEqual([]);
  });
  it('type into another field goes ahead, and the typed value is marked as ours', async () => {
    const t = tab({ changed: { ...filled, active: 'ref_2' } });
    expect(await t.run('type', { text: 'Cairo' })).toMatchObject({ ok: true, text: 'Typed' });
    expect(t.cdp.filter((c) => c.method === 'Input.insertText').length).toBe(5);
    expect(t.ops.map((o) => o.op)).toContain('typed');
  });
  it('file_upload reports the fields the page then filled from the file', async () => {
    const t = tab({ changed: { active: null, password: false, fields: filled.fields } });
    expect((await t.run('file_upload', { ...ref('ref_6'), document_ids: ['resume'] })).text).toBe('Uploaded cv.pdf. The page then filled from it: Full name * = "Test Seeker". Do not type into those; read the page again.');
    expect(await tab().run('file_upload', { ...ref('ref_6'), document_ids: ['resume'] })).toMatchObject({ ok: true, text: 'Uploaded cv.pdf' });
  });
  it('file_upload fails when the page never shows the file (the input took it, the site did not)', async () => {
    const r = await tab({ pageText: 'Resume · Choose a file or drop it here' }).run('file_upload', { ...ref('ref_6'), document_ids: ['resume'] });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/page does not show it.*NEEDS_USER/);
  });
});

describe('job-site passwords: the model types a placeholder, the password comes from the vault and never back', () => {
  const pwBox: Changed = { active: 'ref_p', password: true, fields: [] };
  const vault = (got: string[]) => async (kind: 'new' | 'saved', host: string) => (got.push(`${kind}@${host}`), kind === 'new' ? 'S3cret!pass' : null);
  it('the new-password placeholder in a password box inserts the vault password; the result never contains it', async () => {
    const got: string[] = [];
    const t = tab({ changed: pwBox, password: vault(got) });
    const r = await t.run('type', { text: NEW_PASSWORD });
    expect(r).toMatchObject({ ok: true, text: 'Typed the password (hidden)' });
    expect(JSON.stringify(r)).not.toContain('S3cret');
    expect(got).toEqual(['new@jobs.example']);
    expect(t.cdp.filter((c) => c.method === 'Input.insertText').map((c) => c.params.text)).toEqual(['S3cret!pass']);
  });
  it('anything else typed into a password box is refused; a placeholder outside one is refused', async () => {
    expect(await tab({ changed: pwBox, password: vault([]) }).run('type', { text: 'hunter2' })).toMatchObject({ ok: false, error: REFUSE_PASSWORD });
    const t = tab({ password: vault([]) });
    expect(await t.run('type', { text: NEW_PASSWORD })).toMatchObject({ ok: false, error: REFUSE_PLACEHOLDER });
    expect(t.cdp.filter((c) => c.method === 'Input.insertText')).toEqual([]);
  });
  it('no saved password, or the setting off (no vault): the model is told to stop', async () => {
    expect((await tab({ changed: pwBox, password: vault([]) }).run('type', { text: SAVED_PASSWORD })).error).toMatch(/did not make an account on jobs\.example.*LOGIN_REQUIRED/);
    expect((await tab({ changed: pwBox }).run('type', { text: NEW_PASSWORD })).error).toMatch(/has not allowed it/);
  });
});

describe('executor: the page lock lifts only for Plato\'s own presses', () => {
  it('a click, a key and a scroll each run inside pass(); typing (insertText) needs no pass', async () => {
    const log: string[] = [];
    const cdp: string[] = [];
    let inside = false;
    const ex = createExecutor({
      send: async <T,>(msg: V3Op): Promise<T> => (msg.op === 'ready' ? { ok: true, point: { x: 10, y: 10 } } : msg.op === 'describe' ? { tag: 'BUTTON', type: 'button', text: 'Next', role: '', isSubmit: false } : msg.op === 'changed' ? { active: null, password: false, fields: [] } : msg.op === 'info' ? { url: 'https://x.test', title: 'x', width: 1280, height: 900 } : { ok: true }) as T,
      cdp: async (method, params = {}) => {
        if (method.startsWith('Input.dispatch')) cdp.push(`${inside ? 'in' : 'OUT'}:${String(params.type)}`);
        if (method === 'Input.insertText') cdp.push('insertText');
        return method === 'Page.captureScreenshot' ? { data: '/9j/' } : {};
      },
      navigate: async () => undefined,
      settle: async () => undefined,
      activate: async () => undefined,
      resume: async () => null,
      sleep: async () => undefined,
      quick: true,
      pass: async (fn) => {
        log.push('lift');
        inside = true;
        try {
          return await fn();
        } finally {
          inside = false;
          log.push('close');
        }
      },
    });
    await ex.exec({ call_id: 'a', name: 'left_click', input: ref('ref_1') }, false);
    await ex.exec({ call_id: 'b', name: 'key', input: { text: 'Tab' } }, false);
    await ex.exec({ call_id: 'c', name: 'scroll', input: { ...ref('ref_1'), scroll_direction: 'down' } }, false);
    await ex.exec({ call_id: 'd', name: 'type', input: { text: 'hi' } }, false);
    expect(cdp.filter((c) => c.startsWith('OUT'))).toEqual([]); // no real input event ever lands while the page is locked
    expect(cdp).toEqual(expect.arrayContaining(['in:mouseMoved', 'in:mousePressed', 'in:mouseReleased', 'in:rawKeyDown', 'in:keyUp', 'in:mouseWheel', 'insertText']));
    expect(log.filter((l) => l === 'lift').length).toBe(3); // one per press / key / scroll, not one per event
  });
});

describe('executor: nothing that may send is pressed while a placeholder is open (risk 9)', () => {
  const locked = (r: string) => ({ ...ref(r), plato_locked: true });
  const review = { pageText: 'Review your application · Name: Pending', state: { captcha: false, fields: 3 } };
  it('refuses a step press (Next) on a review page while locked; nothing reaches the page', async () => {
    const t = tab(review);
    expect(await t.run('left_click', locked('ref_step'))).toEqual({ call_id: 'c-left_click', ok: false, error: REFUSE_LOCKED });
    expect(t.clicks()).toHaveLength(0);
  });
  it('the same press with no placeholder open goes through', async () => {
    const t = tab(review);
    expect((await t.run('left_click', ref('ref_step'))).ok).toBe(true);
    expect(t.clicks()).toHaveLength(1);
  });
  it('refuses a send-type label even when the page calls it a step', async () => {
    const t = tab({ state: { captcha: false, kind: 'APPLICATION_FORM', fields: 3 } });
    expect((await t.run('left_click', locked('ref_sendstep'))).error).toBe(REFUSE_LOCKED);
    expect(t.clicks()).toHaveLength(0);
  });
  it('a step press on a page with fields left (not a review page) goes through while locked', async () => {
    const t = tab({ state: { captcha: false, fields: 4 } });
    expect((await t.run('left_click', locked('ref_step'))).ok).toBe(true);
    expect(t.clicks()).toHaveLength(1);
  });
  it('a step press on a page with no fields left is refused while locked', async () => {
    const t = tab({ state: { captcha: false, fields: 0 } });
    expect((await t.run('left_click', locked('ref_step'))).error).toBe(REFUSE_LOCKED);
  });
});

describe('executor: review 3, the lock leaves the way to the form and the form controls alone', () => {
  const locked = (r: string) => ({ ...ref(r), plato_locked: true });
  const btn = (text: string, isStep = false) => ({ tag: 'BUTTON', type: 'button', text, role: '', isSubmit: false, ...(isStep && { isStep: true }) });
  it("R3: the job page's Apply ways open the form while locked (Try again after a carried placeholder)", async () => {
    for (const text of ['Apply on company site', 'Apply manually', 'Apply with resume', 'Quick apply']) {
      const t = tab({ state: { captcha: false, kind: 'JOB_DESCRIPTION', fields: 0 }, els: { ref_a: btn(text) } });
      expect((await t.run('left_click', locked('ref_a'))).ok).toBe(true);
    }
    const t = tab({ state: { captcha: false, kind: 'UNKNOWN', fields: 0 }, els: { ref_a: btn('Apply', true) } });
    expect((await t.run('left_click', locked('ref_a'))).ok).toBe(true); // a plain Apply on a page classified otherwise
  });
  it('R3: the same words on the form itself stay refused', async () => {
    const t = tab({ state: { captcha: false, kind: 'APPLICATION_FORM', fields: 3 }, els: { ref_a: btn('Apply with resume') } });
    expect((await t.run('left_click', locked('ref_a'))).error).toBe(REFUSE_LOCKED);
  });
  it('R4: a confirm checkbox and a date picker Done are pressed on the form while locked', async () => {
    const form = { captcha: false, kind: 'APPLICATION_FORM', fields: 5 };
    const t = tab({ state: form, els: { ref_c: { tag: 'INPUT', type: 'checkbox', text: 'I confirm the information is correct', role: '', isSubmit: false }, ref_d: btn('Done') } });
    expect((await t.run('left_click', locked('ref_c'))).ok).toBe(true);
    expect((await t.run('left_click', locked('ref_d'))).ok).toBe(true);
  });
  it('R7: answers put in (careful): a step on a page with no fields is refused, on a page with fields it goes', async () => {
    const careful = { ...ref('ref_step'), plato_careful: true };
    expect((await tab({ state: { captcha: false, kind: 'UNKNOWN', fields: 0 } }).run('left_click', careful)).error).toBe(REFUSE_REVIEW);
    expect((await tab({ state: { captcha: false, kind: 'APPLICATION_FORM', fields: 4 } }).run('left_click', careful)).ok).toBe(true);
    expect((await tab({ state: { captcha: false, kind: 'UNKNOWN', fields: 0 } }).run('left_click', ref('ref_step'))).ok).toBe(true); // not marked: as before
  });
});

describe('executor: the picture of a field for the seeker’s question (26 Dec)', () => {
  it('a small JPEG around the field, at most 800 px wide, quality 60; the page scroll is put back', async () => {
    const t = tab({ viewport: [0, 1000, 1280, 900, 2] });
    const r = await t.run(FIELD_SHOT, { ref: 'ref_4' });
    expect(r).toMatchObject({ ok: true, image: { media_type: 'image/jpeg', data: '/9j/4AAQ' } });
    const shot = t.cdp.find((c) => c.method === 'Page.captureScreenshot')!.params as { format: string; quality: number; clip: { x: number; y: number; width: number; height: number; scale: number } };
    expect(shot).toMatchObject({ format: 'jpeg', quality: 60 });
    // the field (300,400 200x30) with room for its label above and the form around it, in page coordinates
    expect(shot.clip).toMatchObject({ x: 160, y: 1310, width: 480, height: 170 });
    expect(shot.clip.width * shot.clip.scale * 2).toBeLessThanOrEqual(800);
    expect(t.ops.at(-1)).toEqual({ op: 'scroll_back', x: 0, y: 50 });
    expect(t.clicks()).toHaveLength(0); // nothing pressed
  });
  it('a field that is gone: no picture, no failure beyond the result', async () => {
    const t = tab();
    const r = await t.run(FIELD_SHOT, { ref: 'ref_gone' });
    expect(r.ok).toBe(false);
    expect(t.counts().shots).toBe(0);
  });
});

describe('executor: an emailed code', () => {
  it('fills it, presses the page’s own button once, true when the box is gone; no Submit counted', async () => {
    const t = tab({ code: { fill: { submit: 'ref_v' }, there: [true, false, false] } });
    expect(await t.ex.enterCode('493817')).toBe(true);
    expect(t.clicks().length).toBe(1);
    expect(t.ex.submitPressed()).toBe(false);
  });
  it('a code the page keeps is cleared and counts as not taken', async () => {
    const t = tab({ code: { fill: { submit: 'ref_v' }, there: Array(30).fill(true) } });
    expect(await t.ex.enterCode('493817')).toBe(false);
    expect(t.clicks().length).toBe(1);
    expect(t.ops.at(-1)).toEqual({ op: 'code_clear' });
  });
  it('no obvious place, an armed form, or something that is no code: nothing pressed', async () => {
    const t = tab({ code: { fill: null, there: [] } });
    expect(await t.ex.enterCode('493817')).toBe(false);
    const armed = tab({ armed: true, code: { fill: { submit: 'ref_v' }, there: [] } });
    expect(await armed.ex.enterCode('493817')).toBe(false);
    expect(await t.ex.enterCode('<script>')).toBe(false);
    expect([...t.clicks(), ...armed.clicks()]).toEqual([]);
    expect(armed.ops).toEqual([]);
  });
});
