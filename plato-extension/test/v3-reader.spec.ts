// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { describeAt, describeElement, fillCode, find, focusInfo, formInput, handle, readPage, ready, resolve } from '../src/content/v3-reader';
import { ownCovers } from '../src/content/overlay';

// A synthetic application form (not a copy of any site): labels, a select that reveals a field, a file input,
// a required consent box, an off-screen honeypot, a step button and the Submit control.
const FORM = `<h1>Engineer</h1><form id="f" method="post" action="/submit">
  <label for="fn">First name *</label><input id="fn" name="fn" required />
  <label for="em">Email *</label><input id="em" name="em" type="email" required />
  <label for="ph">Phone</label><input id="ph" name="ph" type="tel" />
  <label for="co">Country</label><select id="co" name="co"><option value="">Select…</option><option value="EG">Egypt</option><option value="US">United States</option></select>
  <div id="cw" hidden><label for="ci">City</label><input id="ci" name="ci" /></div>
  <label for="cv">Resume *</label><input id="cv" type="file" required />
  <label><input type="checkbox" id="terms" name="terms" required /> I agree to the terms *</label>
  <div aria-hidden="true"><input id="trap" aria-label="Website" /></div>
  <button type="button" id="apply">Apply now</button>
  <button type="submit" id="next">Next</button>
  <button type="submit" id="submit">Submit application</button>
</form>`;
const $ = (id: string) => document.getElementById(id)!;
const refOf = (tree: string, label: string) => new RegExp(`"${label.replace(/[*]/g, '\\*')}"[^\\n]*\\[(ref_\\d+)\\]`).exec(tree)![1]!;

beforeEach(() => {
  document.body.innerHTML = FORM;
  // jsdom lays nothing out: a visible element is 100x20 at (10,10); anything under [hidden] has no box
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const h = this.closest('[hidden]') ? 0 : 20;
    return { x: 10, y: 10, left: 10, top: 10, right: 10 + 5 * h, bottom: 10 + h, width: 5 * h, height: h, toJSON: () => ({}) } as DOMRect;
  };
});

describe('read_page: the tree the model plans on', () => {
  it('lists visible controls with role, name, required, state and a ref; hides the honeypot and the not-yet-revealed field', () => {
    const t = readPage(document, 'interactive');
    expect(t).toMatch(/^textbox "First name \*" required \[ref_\d+\]$/m); // empty + required: no native error line (it would only repeat `required`)
    expect(t).toMatch(/^combobox "Country" options: Egypt \| United States \[ref_\d+\]$/m);
    expect(t).toMatch(/^file-input "Resume \*" required no file \[ref_\d+\]$/m);
    expect(t).toMatch(/^checkbox "I agree to the terms \*" required unchecked \[ref_\d+\]$/m);
    expect(t).toMatch(/^button "Submit application" \[ref_\d+\]$/m);
    expect(t).not.toMatch(/Website|"City"/); // aria-hidden honeypot, hidden city
    expect(t).not.toMatch(/heading/); // interactive filter: no headings
    expect(readPage(document)).toMatch(/^heading "Engineer"/m);
  });
  it('keeps the same ref for the same element across reads and gives a new one to a new element', () => {
    const a = refOf(readPage(document, 'interactive'), 'Email *');
    $('co').addEventListener('change', () => (($('cw') as HTMLElement).hidden = !($('co') as HTMLSelectElement).value));
    formInput(document, refOf(readPage(document, 'interactive'), 'Country'), 'Egypt');
    const t = readPage(document, 'interactive');
    expect(refOf(t, 'Email *')).toBe(a);
    expect(t).toMatch(/^textbox "City" \[ref_\d+\]$/m); // revealed by the country
    expect(t).toMatch(/^combobox "Country" value="Egypt"/m);
  });
});

describe('form_input: values the way the contract describes', () => {
  it('selects by option text, sets text through the native setter with input+change events, tolerates phone formatting', () => {
    const t = readPage(document, 'interactive');
    const seen: string[] = [];
    $('fn').addEventListener('input', () => seen.push('input'));
    $('fn').addEventListener('change', () => seen.push('change'));
    expect(formInput(document, refOf(t, 'First name *'), 'Youssif')).toEqual({ ok: true, message: 'Set to "Youssif"' });
    expect(seen).toEqual(['input', 'change']);
    expect(formInput(document, refOf(t, 'Country'), 'united states')).toEqual({ ok: true, message: 'Selected "United States"' });
    expect(formInput(document, refOf(t, 'Country'), 'Mars').message).toMatch(/No option matches "Mars". Options: Select… \| Egypt/);
    ($('ph') as HTMLInputElement).addEventListener('input', (e) => (((e.target as HTMLInputElement).value = (e.target as HTMLInputElement).value.replace(/^\+20/, '0')))); // the page reformats the number
    expect(formInput(document, refOf(t, 'Phone'), '+201001234567')).toEqual({ ok: true, message: 'Set to "01001234567"' });
  });
  it('a box is never ticked by script: the answer is the point to press (a real click)', () => {
    const t = readPage(document, 'interactive');
    const r = formInput(document, refOf(t, 'I agree to the terms *'), true);
    expect(r).toMatchObject({ ok: true, message: 'Checked', clickPoint: { x: 22, y: 20 } }); // inside the box's left edge
    expect(($('terms') as HTMLInputElement).checked).toBe(false);
    ($('terms') as HTMLInputElement).checked = true;
    expect(formInput(document, refOf(t, 'I agree to the terms *'), 'yes')).toEqual({ ok: true, message: 'Already checked' });
  });
  it('a stale ref is named so the model reads the page again', () => {
    expect(formInput(document, 'ref_99999', 'x').message).toBe('Unknown or stale ref: ref_99999. Call read_page again for current refs.');
    expect(resolve('ref_99999')).toBeNull();
  });
});

describe('the Submit gate on keys: what an Enter would act on', () => {
  it('a text box of a form is a line (Enter submits it); a type-ahead is a combo; a textarea or a box outside a form is not', () => {
    document.body.insertAdjacentHTML('beforeend', '<form><input id="city" role="combobox" aria-expanded="true" /><input id="ac" aria-autocomplete="list" /><input id="dl" list="opts" /><textarea id="ta"></textarea></form><input id="loose" />');
    $('fn').focus();
    expect(focusInfo(document)).toEqual({ line: true, combo: false });
    $('city').focus();
    expect(focusInfo(document)).toMatchObject({ line: true, combo: true });
    $('ac').focus();
    expect(focusInfo(document)?.combo).toBe(true);
    $('dl').focus();
    expect(focusInfo(document)?.combo).toBe(true);
    $('ta').focus();
    expect(focusInfo(document)?.line).toBe(false);
    $('loose').focus();
    expect(focusInfo(document)?.line).toBe(false);
    ($('loose') as HTMLInputElement).blur();
    expect(focusInfo(document)).toBeNull();
  });
  it('a focused button is described like a press on it; a submit button tied to the form by its form attribute is a step', () => {
    $('submit').focus();
    expect(focusInfo(document)).toMatchObject({ control: { isSubmit: true } });
    document.body.insertAdjacentHTML('beforeend', '<button type="submit" form="f" id="outside">Save</button>');
    expect(describeElement($('outside'))).toMatchObject({ isSubmit: false, isStep: true });
    expect(handle(document, { op: 'focus' })).toMatchObject({ control: { isSubmit: true } });
  });
});

describe('the Submit gate reads the element, not the model', () => {
  it('a submit button in a form, an input type=submit, or a control that says Submit/Send is the Submit control; Apply/Next/Continue are steps', () => {
    expect(describeElement($('submit'))).toMatchObject({ isSubmit: true, text: 'Submit application' });
    expect(describeElement($('apply')).isSubmit).toBe(false);
    expect(describeElement($('next')).isSubmit).toBe(false); // type=submit but it says Next: a step
    document.body.insertAdjacentHTML('beforeend', '<input type="submit" id="send" value="Send" /><a id="lnk" href="#">Submit</a><a id="cont" href="#">Continue</a>');
    expect(describeElement($('send')).isSubmit).toBe(true);
    expect(describeElement($('lnk')).isSubmit).toBe(true);
    expect(describeElement($('cont')).isSubmit).toBe(false);
    // a multi-page form's own step button, even type=submit in a form (Amazon "Save & continue"): a step, not the Submit
    document.body.insertAdjacentHTML('beforeend', '<form><button type="submit" id="save">Save &amp; continue</button><button type="submit" id="snext">Save and Next</button></form>');
    expect(describeElement($('save'))).toMatchObject({ isSubmit: false, isStep: true });
    expect(describeElement($('snext'))).toMatchObject({ isSubmit: false, isStep: true });
    expect(describeElement($('submit')).isStep).toBeUndefined();
    // generic: any other words on a form-submitting button are a step; the words that send the application, in any of
    // the seekers' languages, are the Submit; a review tab is a step even when it says "Review & submit"
    document.body.insertAdjacentHTML('beforeend', '<form><button type="submit" id="w">Weiter</button><button type="submit" id="ar">التالي</button><button type="submit" id="arsend">إرسال الطلب</button><button type="submit" id="fin">Finish</button><button type="submit" id="rev">Review &amp; submit</button><button type="submit" id="blank"></button></form>');
    expect(describeElement($('w'))).toMatchObject({ isSubmit: false, isStep: true });
    expect(describeElement($('ar'))).toMatchObject({ isSubmit: false, isStep: true });
    expect(describeElement($('arsend')).isSubmit).toBe(true);
    expect(describeElement($('fin')).isSubmit).toBe(true);
    expect(describeElement($('rev'))).toMatchObject({ isSubmit: false, isStep: true });
    expect(describeElement($('blank')).isSubmit).toBe(true); // no words: unknown, so gated
  });
  it('a coordinate is resolved to the control under it', () => {
    document.elementFromPoint = () => $('submit').firstChild as Element; // the text node's parent is found via closest()
    expect(describeAt(document, { x: 5, y: 5 })).toBeNull(); // a text node is not an element
    document.elementFromPoint = () => $('submit');
    expect(describeAt(document, { x: 5, y: 5 })).toMatchObject({ isSubmit: true });
    expect(describeAt(document, { ref: refOf(readPage(document, 'interactive'), 'Apply now') })).toMatchObject({ isSubmit: false, text: 'Apply now' });
  });
});

describe('find and resolve', () => {
  it('find ranks controls by the words they share with the query', () => {
    const lines = find(document, 'country select').split('\n');
    expect(lines[0]).toMatch(/^combobox "Country"/);
    expect(find(document, 'zzz')).toBe('');
  });
  it('resolve gives the centre of the element’s box', () => {
    expect(resolve(refOf(readPage(document, 'interactive'), 'Email *'))).toEqual({ x: 60, y: 20 });
  });
});

describe('ready: a press only once the control can really be pressed', () => {
  const at = (el: Element | null) => (document.elementFromPoint = (() => el) as typeof document.elementFromPoint);
  it('in view, shown, enabled, still and on top: the point to press', async () => {
    const ref = refOf(readPage(document, 'interactive'), 'First name *');
    at($('fn'));
    expect(await ready(document, ref, 500)).toEqual({ ok: true, point: { x: 60, y: 20 } });
  });
  it('a cookie banner or a modal on top: not pressed, and the model is told what covers it', async () => {
    const ref = refOf(readPage(document, 'interactive'), 'Submit application');
    const banner = document.createElement('div');
    banner.textContent = 'We use cookies';
    document.body.append(banner);
    at(banner);
    const r = await ready(document, ref, 300);
    expect(r).toEqual({ ok: false, reason: 'Not pressed: something covers it: div "We use cookies" (close or answer that first).' });
  });
  it('Plato’s own page lock on top is looked through; a banner under it still counts', async () => {
    const ref = refOf(readPage(document, 'interactive'), 'Submit application');
    const lock = document.createElement('div');
    ownCovers.add(lock);
    at(lock);
    const under = (...els: Element[]) => (document.elementsFromPoint = () => els);
    under(lock, $('submit'), document.body);
    expect(await ready(document, ref, 500)).toMatchObject({ ok: true });
    const banner = document.createElement('div');
    banner.textContent = 'We use cookies';
    under(lock, banner, $('submit'));
    expect(await ready(document, ref, 300)).toMatchObject({ ok: false });
  });
  it('a disabled control waits, then says why (a field above may still need a value)', async () => {
    const ref = refOf(readPage(document, 'interactive'), 'Submit application');
    ($('submit') as HTMLButtonElement).disabled = true;
    at($('submit'));
    const r = await ready(document, ref, 250);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/disabled/);
  });
  it('a control that becomes ready while waiting is pressed then, not refused', async () => {
    const ref = refOf(readPage(document, 'interactive'), 'Submit application');
    ($('submit') as HTMLButtonElement).disabled = true;
    at($('submit'));
    setTimeout(() => (($('submit') as HTMLButtonElement).disabled = false), 120);
    expect((await ready(document, ref, 1500)).ok).toBe(true);
  });
  it('a ref from before the page changed is named stale', async () => {
    expect(await ready(document, 'ref_9999', 100)).toEqual({ ok: false, reason: 'Unknown or stale ref: ref_9999. Call read_page again for current refs.' });
  });
});

describe('changed and typed: values the page set since the model last read them', () => {
  it('lists a field the page filled after the read, names the active field, and forgets it once the model reads again or we set it', () => {
    const t = readPage(document, 'interactive');
    const fn = refOf(t, 'First name *');
    expect(handle(document, { op: 'changed' })).toEqual({ active: null, password: false, fields: [] });
    ($('fn') as HTMLInputElement).value = 'Test Seeker'; // the page's own autofill (a resume parse)
    $('fn').focus();
    expect(handle(document, { op: 'changed' })).toEqual({ active: fn, password: false, fields: [{ ref: fn, label: 'First name *', value: 'Test Seeker' }] });
    readPage(document, 'interactive'); // the model saw it
    expect(handle(document, { op: 'changed' })).toEqual({ active: fn, password: false, fields: [] });
    ($('em') as HTMLInputElement).value = 'a@b.c';
    expect((handle(document, { op: 'changed' }) as { fields: unknown[] }).fields).toHaveLength(1);
    formInput(document, refOf(t, 'Email *'), 'x@y.z'); // ours now
    expect(handle(document, { op: 'changed' })).toMatchObject({ fields: [] });
  });
  it('typed: what the executor typed into the active field is ours, so a second type into it (a type-ahead) is not refused', () => {
    const t = readPage(document, 'interactive');
    $('ph').focus();
    ($('ph') as HTMLInputElement).value = 'Cai'; // what our key events produced
    expect((handle(document, { op: 'changed' }) as { fields: unknown[] }).fields).toHaveLength(1);
    handle(document, { op: 'typed' });
    expect(handle(document, { op: 'changed' })).toEqual({ active: refOf(t, 'Phone'), password: false, fields: [] });
  });
  it('never fills or types into a password box', () => {
    const pw = document.createElement('input');
    pw.type = 'password';
    pw.setAttribute('aria-label', 'Create password');
    document.body.append(pw);
    const t = readPage(document, 'interactive');
    expect(formInput(document, refOf(t, 'Create password'), 'x').ok).toBe(false);
    pw.focus();
    expect(handle(document, { op: 'changed' })).toMatchObject({ password: true });
    pw.value = 'hunter2'; // a value the browser's autofill (or our vault) put there never reaches the model
    const seen = JSON.stringify([readPage(document, 'interactive'), handle(document, { op: 'changed' }), handle(document, { op: 'describe', ref: refOf(t, 'Create password') })]);
    expect(seen).not.toContain('hunter2');
    expect(JSON.stringify(readPage(document, 'interactive'))).toContain('(filled, hidden)');
    pw.remove();
  });
});

describe('file_upload finds the hidden input behind an Upload button (LinkedIn Easy Apply, 2026-11-13)', () => {
  it('inside an open shadow-root dialog, away from the button the model pointed at', async () => {
    const { fileInputFor } = await import('../src/content/v3-reader');
    document.body.innerHTML = '<div id="interop-outlet"></div>';
    const root = document.getElementById('interop-outlet')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<div role="dialog"><section><div><button id="up">Upload resume</button></div></section><div class="hidden"><input type="file" id="cover" name="cover-letter"><input type="file" id="jobs-document-upload-file-input-upload-resume"></div></div>';
    const button = root.getElementById('up')!;
    expect(fileInputFor(button, document)?.id).toBe('jobs-document-upload-file-input-upload-resume');
  });
  it('a form with a resume and a cover-letter input: each document goes into its own (owner 26 Dec)', async () => {
    const { handle, readPage } = await import('../src/content/v3-reader');
    document.body.innerHTML = `<form>
      <div class="field"><label for="resume">Resume/CV *</label><button type="button" id="ru">Attach</button><input type="file" id="resume" name="resume" hidden></div>
      <div class="field"><h3>Cover Letter</h3><button type="button" id="cu">Attach</button><input type="file" id="cl" hidden></div>
    </form>`;
    (window as unknown as { DataTransfer: unknown }).DataTransfer = class { list: File[] = []; items = { add: (f: File) => void this.list.push(f) }; get files() { return this.list; } };
    for (const id of ['resume', 'cl']) {
      let v: unknown = null;
      Object.defineProperty(document.getElementById(id)!, 'files', { get: () => v, set: (x) => void (v = x), configurable: true });
    }
    const fileOf = (id: string) => ((document.getElementById(id) as HTMLInputElement).files ?? [])[0]?.name;
    const tree = readPage(document, 'interactive');
    const attach = [...tree.matchAll(/button "Attach" \[(ref_\d+)\]/g)].map((m) => m[1]!);
    const put = (ref: string, name: string, doc?: 'resume' | 'cover_letter') => handle(document, { op: 'set_file', ref, name, mime: 'application/pdf', data: 'JVBERi0=', ...(doc && { doc }) }) as { ok: boolean; message: string };
    // the cover letter by the cover letter's Attach button, the resume by the resume's
    expect(put(attach[1]!, 'Jane_Doe_Cover_Letter.pdf', 'cover_letter').ok).toBe(true);
    expect(put(attach[0]!, 'cv.pdf').ok).toBe(true);
    expect([fileOf('resume'), fileOf('cl')]).toEqual(['cv.pdf', 'Jane_Doe_Cover_Letter.pdf']);
  });
  it('both inputs hidden side by side behind two buttons: the cover letter is preferred for the cover letter (the resume used to win)', async () => {
    const { fileInputFor } = await import('../src/content/v3-reader');
    document.body.innerHTML = '<div role="dialog"><button id="ur">Upload resume</button><button id="uc">Upload cover letter</button><div class="hidden"><input type="file" id="res" name="resume"><input type="file" id="cov" name="cover-letter"></div></div>';
    expect(fileInputFor(document.getElementById('uc')!, document, 'cover_letter')?.id).toBe('cov');
    expect(fileInputFor(document.getElementById('ur')!, document)?.id).toBe('res');
    expect(fileInputFor(document.getElementById('uc')!, document)?.id).toBe('res'); // the resume never into the letter's input
  });
  it('the cover letter never goes into the resume input, the resume never into the cover-letter input', async () => {
    const { fileInputFor } = await import('../src/content/v3-reader');
    document.body.innerHTML = '<label for="cv">Resume</label><input type="file" id="cv"><label for="cl">Cover letter</label><input type="file" id="cl">';
    const cv = document.getElementById('cv')!, cl = document.getElementById('cl')!;
    expect(fileInputFor(cl, document, 'cover_letter')?.id).toBe('cl');
    expect(fileInputFor(cv, document, 'cover_letter')).toBeNull(); // pointed at the resume input: refused, not moved
    expect(fileInputFor(cl, document, 'resume')).toBeNull();
    expect(fileInputFor(cv, document)?.id).toBe('cv');
    document.body.innerHTML = '<label for="cv">Resume</label><input type="file" id="cv"><button id="up">Upload</button>';
    expect(fileInputFor(document.getElementById('up')!, document, 'cover_letter')).toBeNull(); // no cover-letter input on the page
  });
  it('a label names its input with for=', async () => {
    const { fileInputFor } = await import('../src/content/v3-reader');
    document.body.innerHTML = '<label for="cv" id="l">Attach CV</label><div><input type="file" id="other"></div><input type="file" id="cv">';
    expect(fileInputFor(document.getElementById('l')!, document)?.id).toBe('cv');
  });
});

describe('what a field accepts (26 Dec): the seeker’s question about it is checked against it', () => {
  it('type, limits and length are on the field’s line', () => {
    document.body.innerHTML = `<form><label for="y">Years</label><input id="y" type="number" min="0" max="50" />
      <label for="d">Start</label><input id="d" type="date" min="2026-12-26" />
      <label for="b">Bio</label><textarea id="b" maxlength="200"></textarea>
      <label for="z">Code</label><input id="z" pattern="[A-Z]{3}" /></form>`;
    const tree = readPage(document);
    expect(tree).toMatch(/spinbutton "Years" min="0" max="50" \[ref_\d+\]/);
    expect(tree).toMatch(/textbox "Start" input=date min="2026-12-26" \[ref_\d+\]/);
    expect(tree).toMatch(/textbox "Bio" maxlength=200 \[ref_\d+\]/);
    expect(tree).toMatch(/textbox "Code" pattern="\[A-Z\]\{3\}" \[ref_\d+\]/);
  });
  it('a field scrolled into view for its picture says its box and the scroll to put back; a gone ref says nothing', () => {
    const tree = readPage(document);
    const r = handle(document, { op: 'rect', ref: refOf(tree, 'First name *') }) as { width: number; sx: number };
    expect(r).toMatchObject({ x: 10, y: 10, width: 100, height: 20, sx: 0, sy: 0 });
    expect(handle(document, { op: 'rect', ref: 'ref_9999' })).toBeNull();
  });
});

describe('an emailed code: the one obvious place, or nothing', () => {
  const val = (sel: string) => [...document.querySelectorAll<HTMLInputElement>(sel)].map((i) => i.value).join('|');
  it('one code box and its Verify button; Resend is never the button; there / clear', () => {
    document.body.innerHTML = '<form><label for="c">Verification code</label><input id="c" /><button type="button">Resend code</button><button>Verify</button></form>';
    const r = fillCode(document, '493817');
    expect(val('#c')).toBe('493817');
    expect(describeAt(document, { ref: r!.submit! })!.text).toBe('Verify');
    expect(handle(document, { op: 'code_there' })).toBe(true);
    handle(document, { op: 'code_clear' });
    expect(val('#c')).toBe('');
  });
  it('one-digit boxes each take their digit; a code of another length is not typed', () => {
    document.body.innerHTML = `<p>Enter the code we sent</p>${'<input maxlength="1" autocomplete="one-time-code" />'.repeat(6)}`;
    expect(fillCode(document, '49381')).toBeNull();
    expect(val('input')).toBe('|||||');
    expect(fillCode(document, '493817')).toEqual({ submit: null });
    expect(val('input')).toBe('4|9|3|8|1|7');
  });
  it('an application form with a code in it, or a postal code: not touched, its Submit is not offered', () => {
    document.body.innerHTML = '<form><input name="first" /><input name="last" /><label for="c">Security code</label><input id="c" /><button>Submit application</button></form>';
    expect(fillCode(document, '493817')).toBeNull();
    expect(val('input')).toBe('||');
    document.body.innerHTML = '<p>We sent you a code</p><label for="z">Postal code</label><input id="z" />';
    expect(fillCode(document, '493817')).toBeNull();
    document.body.innerHTML = '<form><label for="c">Security code</label><input id="c" /><button>Submit application</button></form>';
    expect(fillCode(document, '493817')).toEqual({ submit: null });
  });
  it('a page that says a code was sent but only has an email box: not touched', () => {
    document.body.innerHTML = '<p>Check your email</p><label for="e">Email</label><input id="e" type="email" />';
    expect(fillCode(document, '493817')).toBeNull();
  });
});
