// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { describeElement, type V3Op } from '../src/content/v3-reader';
import { createExecutor, REFUSE_LOCKED, REFUSE_SUBMIT, type ExecDeps } from '../src/v3/executor';

// Review 4: the press lock judged on what the real page reader says about each button (describeElement in a DOM),
// on a one-page application form with 6 fields while a placeholder is open.
// Review 5: steps that name the next page or speak Arabic / German / French move the form on; one that also sends does not.
const NEXTS = ['التالي', 'متابعة', 'Next: Experience', 'Continue to questions', 'Weiter', 'Suivant', 'Next', 'Next Step', 'Save and next'];
const SENDING = ['Continue and submit', 'متابعة وإرسال'];
document.body.innerHTML = `<form>${[1, 2, 3, 4, 5, 6].map((i) => `<input name="f${i}">`).join('')}
  <button id="apply-s" type="submit">Apply</button><button id="apply-b" type="button">Apply</button>
  <button id="confirm" type="submit">Confirm</button><button id="done" type="submit">Done</button><button id="save" type="submit">Save</button>
  <button id="apply-now" type="submit">Apply now</button><button id="apply-job" type="button">Apply for this job</button>
  <button id="submit" type="submit">Submit application</button><button id="send" type="submit">Send</button>
  <button id="next" type="submit">Next</button><button id="cont" type="button">Save &amp; continue</button>
  <button id="picker-done" type="button">Done</button>
  ${NEXTS.map((t, i) => `<button id="n${i}" type="submit">${t}</button>`).join('')}
  ${SENDING.map((t, i) => `<button id="x${i}" type="submit">${t}</button>`).join('')}</form>`;

function run(id: string) {
  const el = describeElement(document.getElementById(id)!);
  const deps: ExecDeps = {
    send: async <T,>(msg: V3Op): Promise<T> => {
      switch (msg.op) {
        case 'info': return { url: 'https://jobs.example/apply', title: 'Apply', width: 1280, height: 900 } as T;
        case 'ready': return { ok: true, point: { x: 100, y: 200 } } as T;
        case 'resolve': return { x: 100, y: 200 } as T;
        case 'describe': return el as T;
        case 'state': return { captcha: false, kind: 'APPLICATION_FORM', fields: 6 } as T;
        case 'page_text': return 'Apply for Engineer · Name · Email' as T;
        default: return null as T;
      }
    },
    cdp: async () => ({}),
    navigate: async () => undefined,
    settle: async () => undefined,
    activate: async () => undefined,
    resume: async () => null,
    sleep: async () => undefined,
    quick: true,
  };
  return createExecutor(deps).exec({ call_id: 'c', name: 'left_click', input: { target: { type: 'ref', ref: 'ref_1' }, plato_locked: true } }, false);
}

describe('executor: the press lock on a one-page form, buttons as the page reader describes them', () => {
  it.each(['apply-s', 'apply-b', 'confirm', 'done', 'save', 'apply-now', 'apply-job', 'submit', 'send'])('%s is refused while locked', async (id) => {
    const r = await run(id);
    expect(r.ok).toBe(false);
    expect([REFUSE_LOCKED, REFUSE_SUBMIT]).toContain(r.error);
  });
  it.each(SENDING.map((t, i) => [t, `x${i}`]))('%s (a next word with a send word) is refused while locked', async (_t, id) => {
    expect((await run(id)).ok).toBe(false);
  });
  it.each(NEXTS.map((t, i) => [t, `n${i}`]))('%s is pressed on a page with fields while locked', async (_t, id) => {
    expect((await run(id)).ok).toBe(true);
  });
  it.each(['next', 'cont', 'picker-done'])('%s (a step on a page with fields, a picker\'s Done) is pressed', async (id) => {
    expect((await run(id)).ok).toBe(true);
  });
});
