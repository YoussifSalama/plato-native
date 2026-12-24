jest.mock('../apply-tokens', () => ({ requireApplyTokens: jest.fn() }));
jest.mock('../../usage/usage', () => ({ recordUsage: jest.fn() }));
import { recordUsage } from '../../usage/usage';
import { V3SessionService } from './v3-session.service';
import { planReplay } from './refill';

// The closed-tab replay (owner 2026-12-23): the job's tab was closed before the end; the backend reopens the form's own
// saved links (the last page first, then the form's first page) and refills the recorded pages by script. The model
// is called only at the first mismatch, or once at the end.

const P = { jobSeekerId: 's1', deviceId: 'd1' } as never;
type Calls = { calls: { call_id: string; name: string; input: Record<string, unknown> }[] };
const base = () => ({
  itemId: 'i1', jobSeekerId: 's1', model: 'claude-sonnet-5-5', system: '', messages: [] as unknown[], turns: 0, window: Date.now(), timeAsked: false,
  hosts: ['x.test'], pending: new Map(), createAccounts: false, submitAllowed: false, submitPressed: false, batchId: 'b1',
  sources: { cv: 'Youssif Salama, Cairo', profile: [], job: 'Engineer at Initech', today: '2026-12-23', coverLetter: true, saved: [] },
  said: [] as unknown[], resumeUploaded: false, listAsked: false, startedAt: Date.now(), lastAt: Date.now(),
  placeholders: [] as unknown[], asked: [] as unknown[], fixAsked: false, progress: [] as unknown[], stepRetry: 0, refs: {}, fills: [] as unknown[],
});

function setup() {
  process.env.ANTHROPIC_API_KEY ??= 'test';
  const batches = { setWaiting: jest.fn(async () => undefined), assertWorking: jest.fn(() => Promise.resolve({ job_id: 'j1', batch_id: 'b1', detail: {} })), submitModeOf: jest.fn(() => Promise.resolve('auto')) };
  const prisma = {
    job: { findUnique: jest.fn(() => Promise.resolve({ url: 'https://x.test/job', apply_url: null })) },
    applySession: { upsert: jest.fn(() => Promise.resolve()), findUnique: jest.fn(() => Promise.resolve(null)), deleteMany: jest.fn(() => Promise.resolve({ count: 0 })) },
  };
  const svc = new V3SessionService(prisma as never, batches as never, {} as never);
  const create = jest.fn(() => Promise.resolve({ content: [{ type: 'text', text: 'BLOCKED handed back' }], usage: { input_tokens: 1, output_tokens: 1 } }));
  (svc as unknown as { client: unknown }).client = { beta: { messages: { create } } };
  const old = Object.assign(base(), {
    formUrl: 'https://x.test/apply/1',
    progress: [
      { at: '', url: 'https://x.test/apply/1', step: 'Contact', fields: [{ label: 'Full name', value: 'Youssif Salama', source: 'cv' }], fills: [{ ref: 'ref_2', label: 'Full name', value: 'Youssif Salama' }] },
      { at: '', url: 'https://x.test/apply/2', step: 'Screening', fields: [{ label: 'Notice period', value: 'Pending', source: 'placeholder' }], fills: [{ ref: 'ref_3', label: 'Notice period', value: 'Pending' }] },
    ],
    placeholders: [{ step: 'Screening', label: 'Notice period', value: 'Pending' }],
    asked: [{ id: 'notice', label: 'What is your notice period?', type: 'text', fields: ['Notice period'] }],
  });
  const sessions = (svc as unknown as { sessions: Map<string, unknown> }).sessions;
  sessions.set('i1', old);
  let fresh: ReturnType<typeof base> | undefined;
  (svc as unknown as { open: () => Promise<unknown> }).open = () => {
    fresh = base();
    sessions.set('i1', fresh);
    return Promise.resolve(fresh);
  };
  const replay = () => svc.turn(P, 'i1', { event: 'replay', answers: [{ id: 'notice', label: 'What is your notice period?', value: '1 month' }] });
  const step = (r: unknown, tree?: string) =>
    svc.turn(P, 'i1', { event: 'results', results: (r as Calls).calls.map((c) => ({ call_id: c.call_id, ok: true, text: c.name === 'read_page' ? tree : 'done' })) });
  const lastUser = () => {
    const msgs = (create.mock.calls.at(-1) as unknown as [{ messages: { role: string; content: { text?: string }[] }[] }])[0].messages;
    return msgs.filter((m) => m.role === 'user').at(-1)!.content.map((c) => c.text ?? '').join('\n');
  };
  return { svc, create, replay, step, lastUser, s: () => fresh! };
}
const CONTACT = (v = '') => `heading "Contact" [ref_1]\ntextbox "Full name" required${v ? ` value="${v}"` : ''} [ref_2]\nbutton "Next" [ref_5]`;
const SCREEN = (v = '') => `heading "Screening" [ref_1]\ntextbox "Notice period" required${v ? ` value="${v}"` : ''} [ref_3]\nbutton "Submit application" [ref_9]`;
const names = (r: unknown) => (r as Calls).calls.map((c) => c.name);

describe('v3: the closed-tab replay', () => {
  beforeEach(() => (recordUsage as jest.Mock).mockClear());

  it('opens the last page first, refills 2 pages by script with the answer in place of the dummy, no model call until the end', async () => {
    const { replay, step, create, lastUser, s } = setup();
    let r = await replay();
    expect((r as Calls).calls).toMatchObject([{ name: 'navigate', input: { url: 'https://x.test/apply/2' } }, { name: 'read_page' }]);
    r = await step(r, CONTACT()); // the site started over at the first page
    expect((r as Calls).calls[0]).toMatchObject({ name: 'form_input', input: { target: { ref: 'ref_2' }, value: 'Youssif Salama' } });
    r = await step(r, CONTACT('Youssif Salama'));
    expect((r as Calls).calls).toMatchObject([{ name: 'left_click', input: { target: { ref: 'ref_5' } } }]);
    r = await step(r);
    expect(names(r)).toEqual(['read_page']);
    r = await step(r, SCREEN());
    expect((r as Calls).calls[0]).toMatchObject({ name: 'form_input', input: { target: { ref: 'ref_3' }, value: '1 month' } });
    expect(create).not.toHaveBeenCalled();
    await step(r, SCREEN('1 month'));
    expect(s().placeholders).toEqual([]);
    expect(create).toHaveBeenCalledTimes(1); // the hand-over at the last recorded page; the Submit was never pressed
    expect(lastUser()).toContain('It reached the last page it had recorded');
    expect(lastUser()).toContain('put "1 month" into "Notice period" on "Screening"');
    expect(lastUser()).toContain('Full name = "Youssif Salama" (cv)'); // P3: the recorded source survives the replay
    expect(s().progress.at(-2)).toMatchObject({ step: 'Contact', scripted: true, fields: [{ label: 'Full name', source: 'cv' }] });
    expect(lastUser()).toContain('What the seeker told Plato in this application:\n- What is your notice period?: 1 month'); // P5
    expect((recordUsage as jest.Mock).mock.calls.filter(([u]) => (u as { meta: { scripted?: boolean } }).meta.scripted)).toHaveLength(5); // open+read, fill, Next, read, fill: 5 turns at 0 tokens
  });

  it("a site's saved draft: values already on the page are not typed again", async () => {
    const { replay, step } = setup();
    let r = await replay();
    r = await step(r, SCREEN('1 month')); // the last page came back with the answer on it
    expect(JSON.stringify(r)).not.toContain('form_input');
  });

  it("the last page's link expired: the form's first page next", async () => {
    const { replay, step, create } = setup();
    let r = await replay();
    r = await step(r, 'heading "Your session has expired" [ref_1]\nlink "Back to jobs" [ref_2]');
    expect((r as Calls).calls).toMatchObject([{ name: 'navigate', input: { url: 'https://x.test/apply/1' } }, { name: 'read_page' }]);
    expect(create).not.toHaveBeenCalled();
  });

  it('a mismatch on page 2 hands over to the model with what the script did and what is left', async () => {
    const { replay, step, create, lastUser } = setup();
    let r = await replay();
    r = await step(r, CONTACT('Youssif Salama'));
    r = await step(r);
    await step(r, 'heading "Screening" [ref_1]\ntextbox "Something else" [ref_4]');
    expect(create).toHaveBeenCalledTimes(1);
    expect(lastUser()).toContain('pressed "Next" on "Contact"');
    expect(lastUser()).toContain('It stopped because "Notice period" was not found on "Screening"');
    expect(lastUser()).toContain('page "Screening", field "Notice period" (holds "Pending")');
  });

  it('never presses a send-like button: a page whose only way on is "Continue & submit" goes to the model', async () => {
    const { replay, step, create, lastUser } = setup();
    const r = await replay();
    await step(r, CONTACT('Youssif Salama').replace('button "Next"', 'button "Continue & submit"'));
    expect(create).toHaveBeenCalledTimes(1);
    expect(lastUser()).toContain('no Next button on the page');
  });
});

describe('v3: the scripted Next in other languages (review 5)', () => {
  const page = { step: 'Contact', fills: [], fields: [] };
  it('presses "التالي" or "Next: Experience", never "متابعة وإرسال"', () => {
    expect(planReplay('heading "Contact" [ref_1]\nbutton "التالي" [ref_5]', undefined, [page, { ...page, step: 'Two' }], 0, (_l, v) => v)).toMatchObject({ kind: 'move', ref: 'ref_5' });
    expect(planReplay('heading "Contact" [ref_1]\nbutton "Next: Experience" [ref_5]', undefined, [page, { ...page, step: 'Two' }], 0, (_l, v) => v)).toMatchObject({ kind: 'move', ref: 'ref_5' });
    expect(planReplay('heading "Contact" [ref_1]\nbutton "متابعة وإرسال" [ref_5]', undefined, [page, { ...page, step: 'Two' }], 0, (_l, v) => v)).toMatchObject({ kind: 'fallback' });
  });
});

describe('v3: the replay\'s saved links (review 6)', () => {
  it('Z2a: a form link longer than 300 characters is kept whole', async () => {
    const t = setup();
    const long = `https://x.test/apply/1?token=${'a'.repeat(400)}`;
    const sessions = (t.svc as unknown as { sessions: Map<string, { formUrl?: string }> }).sessions;
    delete sessions.get('i1')!.formUrl;
    await t.svc.turn(P, 'i1', { event: 'replay', page: { kind: 'APPLICATION_FORM', url: long, fields: 3 } });
    expect((t.s() as { formUrl?: string }).formUrl).toBe(long);
  });
  it("Z2b: neither saved link opens the form: the job's apply page is opened, then the model takes over", async () => {
    const { replay, step, create, lastUser } = setup();
    let r = await replay();
    r = await step(r, 'heading "Page not found" [ref_1]');
    expect((r as Calls).calls[0]).toMatchObject({ name: 'navigate', input: { url: 'https://x.test/apply/1' } });
    r = await step(r, 'heading "Page not found" [ref_1]');
    expect((r as Calls).calls).toMatchObject([{ name: 'navigate', input: { url: 'https://x.test/job' } }]);
    expect(create).not.toHaveBeenCalled();
    await step(r);
    expect(create).toHaveBeenCalledTimes(1);
    expect(lastUser()).not.toContain('read just now'); // P2: the dead page is not shown as the page now
    expect(lastUser()).not.toContain('Page not found');
  });
  it('Z2c: the first link does not even load: the form link is tried next', async () => {
    const { svc, replay } = setup();
    const r = (await replay()) as Calls;
    const next = await svc.turn(P, 'i1', { event: 'results', results: r.calls.map((c) => ({ call_id: c.call_id, ok: false, error: 'net::ERR_NAME_NOT_RESOLVED' })) });
    expect((next as Calls).calls[0]).toMatchObject({ name: 'navigate', input: { url: 'https://x.test/apply/1', plato_next_link: true } });
  });
});

describe('v3: a replay with nothing saved (review 6)', () => {
  it('a brand new job in a new tab starts normally: the model gets "Apply to this job"', async () => {
    const t = setup();
    const sessions = (t.svc as unknown as { sessions: Map<string, { progress: unknown[]; placeholders: unknown[] }> }).sessions;
    Object.assign(sessions.get('i1')!, { progress: [], placeholders: [] });
    await t.svc.turn(P, 'i1', { event: 'replay' });
    expect(t.create).toHaveBeenCalledTimes(1);
    expect(t.lastUser()).toContain('Apply to this job: https://x.test/job');
  });
});

describe('v3: the hand-over summary marks what it cuts (review 8)', () => {
  it("a seeker's long answer is cut at 200 characters with \"…\"", async () => {
    const t = setup();
    const long = 'x'.repeat(250);
    const r = await t.svc.turn(P, 'i1', { event: 'replay', answers: [{ id: 'notice', label: 'What is your notice period?', value: long }] });
    await t.step(r, 'heading "Contact" [ref_1]\ntextbox "Other" [ref_4]'); // a mismatch: the hand-over
    expect(t.lastUser()).toContain(`${'x'.repeat(200)}…`);
  });
});
