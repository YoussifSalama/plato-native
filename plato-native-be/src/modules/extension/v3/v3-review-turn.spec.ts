import { ConflictException } from '@nestjs/common';
import { storedHistory, V3SessionService, withCache } from './v3-session.service';
import { REASK } from './review';

// turn() around SUBMIT_READY: the field list, the re-ask, the hold, the approval, and the executor's submit_pressed.
// The model, the database and the batch service are stubs; a session is opened by hand (open() needs the real DB).

const LIST = '```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"},{"label":"Will you require visa sponsorship?","value":"No","source":"guess"}]}\n```';
const P = { jobSeekerId: 's1', deviceId: 'd1' } as never;

function setup(replies: string[]) {
  process.env.ANTHROPIC_API_KEY ??= 'test';
  const saved: unknown[] = [];
  const batches = {
    setWaiting: jest.fn(async () => undefined),
    assertWorking: jest.fn(() => Promise.resolve({ job_id: 'j1', batch_id: 'b1', detail: {} })),
    saveReview: jest.fn((_id: string, r: unknown) => Promise.resolve(void saved.push(structuredClone(r)))),
  };
  const rows = new Map<string, { item_id: string; job_seeker_id: string; data: unknown; placeholders: string[] }>();
  const applySession = {
    upsert: jest.fn((a: { where: { item_id: string }; create: { item_id: string; job_seeker_id: string; data: unknown; placeholders: string[] }; update: object }) => Promise.resolve(void rows.set(a.where.item_id, { ...(rows.get(a.where.item_id) ?? a.create), ...a.update }))),
    findUnique: jest.fn((a: { where: { item_id: string } }) => Promise.resolve(rows.get(a.where.item_id) ?? null)),
    deleteMany: jest.fn((a: { where: { item_id: string } }) => Promise.resolve({ count: Number(rows.delete(a.where.item_id)) })),
  };
  const prisma = {
    // an old saved "check each one" choice: Plato always sends now, so it changes nothing
    jobSeeker: { findUnique: jest.fn(() => Promise.resolve({ extension_settings: { submitMode: 'review', autoSubmit: false } })) },
    job: { findUnique: jest.fn(() => Promise.resolve({ url: 'https://x.test/job', apply_url: null })) },
    applySession,
  };
  const svc = new V3SessionService(prisma as never, batches as never, {} as never);
  const create = jest.fn(() => Promise.resolve({ content: [{ type: 'text', text: replies.shift() ?? 'BLOCKED out of replies' }], usage: { input_tokens: 1, output_tokens: 1 } }));
  (svc as unknown as { client: unknown }).client = { beta: { messages: { create } } };
  const s = {
    itemId: 'i1', jobSeekerId: 's1', model: 'claude-sonnet-5-5', system: '', messages: [], turns: 0, window: Date.now(), timeAsked: false,
    hosts: ['x.test'], pending: new Map(), createAccounts: false, submitAllowed: false, submitPressed: false, batchId: 'b1',
    sources: { cv: 'Youssif Salama, Cairo', profile: [], job: 'Engineer at Initech', today: '2026-11-26', coverLetter: true, saved: [] },
    said: [], resumeUploaded: false, listAsked: false, startedAt: Date.now(), lastAt: Date.now(),
    placeholders: [] as { step: string; label: string; value: string }[], asked: [] as { id: string; answer?: string }[], fixAsked: false, progress: [] as unknown[], review: undefined as unknown,
    stepRetry: 0, refs: {} as Record<string, string>, fills: [] as unknown[], page: undefined as string | undefined, stepAgain: undefined as boolean | undefined,
  };
  (svc as unknown as { sessions: Map<string, unknown> }).sessions.set('i1', s);
  return { svc, create, saved, s, batches, rows, prisma };
}
const lastUserText = (create: jest.Mock) => {
  const msgs = (create.mock.calls.at(-1) as [{ messages: { role: string; content: { type: string; text?: string }[] }[] }])[0].messages;
  return msgs.filter((m) => m.role === 'user').at(-1)!.content.map((c) => c.text ?? '').join('\n');
};

describe('v3 turn: review before Submit', () => {
  it('a valid list: checked, stored on the item; a guessed visa answer holds it', async () => {
    const { svc, saved } = setup([`SUBMIT_READY all set\n${LIST}`]);
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect('outcome' in r && r.outcome).toMatchObject({ kind: 'submit_ready', summary: 'all set', review: { complete: true, hold: true, holdReason: 'sensitive' } });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ complete: true, fields: [{ status: 'ok' }, { status: 'guess', sensitive: true, category: 'sponsorship' }] });
  });

  it('no list: asks once more; a list on the second try is used', async () => {
    const { svc, create } = setup(['SUBMIT_READY done', `SUBMIT_READY done\n${LIST}`]);
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect(create).toHaveBeenCalledTimes(2);
    expect(lastUserText(create)).toBe(REASK);
    expect('outcome' in r && r.outcome).toMatchObject({ review: { complete: true, hold: true, holdReason: 'sensitive' } }); // the visa answer is a guess
  });

  it('no list twice: complete false, held; the next SUBMIT_READY may be asked again', async () => {
    const { svc, create, s } = setup(['SUBMIT_READY done', 'SUBMIT_READY done, really']);
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect(create).toHaveBeenCalledTimes(2);
    expect('outcome' in r && r.outcome).toMatchObject({ review: { fields: [], complete: false, hold: true, holdReason: 'no_list' } });
    expect(s.listAsked).toBe(false);
  });

  it('submit: refused before any SUBMIT_READY, and while a held review is not approved', async () => {
    const { svc } = setup([`SUBMIT_READY x\n${LIST}`, 'CONFIRMED Thanks for applying']);
    await expect(svc.turn(P, 'i1', { event: 'submit' })).rejects.toThrow(new ConflictException('submit_not_ready'));
    await svc.turn(P, 'i1', { event: 'continue' });
    await expect(svc.turn(P, 'i1', { event: 'submit' })).rejects.toThrow(new ConflictException('review_needed')); // a sensitive guess
  });

  it('submit with the seeker\'s approval: approvedBy user, Submit allowed', async () => {
    const { svc, saved, s } = setup([`SUBMIT_READY x\n${LIST}`, 'CONFIRMED Thanks for applying']);
    await svc.turn(P, 'i1', { event: 'continue' });
    const r = await svc.turn(P, 'i1', { event: 'submit', approved: true });
    expect('outcome' in r && r.outcome.kind).toBe('confirmed');
    expect(s.submitAllowed).toBe(true);
    expect(saved.at(-1)).toMatchObject({ approvedBy: 'user', approvedAt: expect.any(String) as string });
  });

  it('a complete, verified form is sent with no review step: never held, Submit goes without the seeker\'s OK', async () => {
    const { svc, saved, s } = setup(['SUBMIT_READY x\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"}]}\n```', 'CONFIRMED ok']);
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect('outcome' in r && r.outcome).toMatchObject({ kind: 'submit_ready', review: { complete: true, hold: false } });
    expect('outcome' in r && r.outcome && 'review' in r.outcome && r.outcome.review.holdReason).toBeUndefined();
    const sent = await svc.turn(P, 'i1', { event: 'submit' }); // no approved: no one has to look first
    expect('outcome' in sent && sent.outcome.kind).toBe('confirmed');
    expect(s.submitAllowed).toBe(true);
    expect(saved.at(-1)).toMatchObject({ hold: false, approvedBy: 'auto' });
  });

  it('salary is never guessed: a pay amount the seeker\'s data lacks is a question for them (needs you), not a hold, not sent', async () => {
    const guessed = 'SUBMIT_READY x\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"},{"label":"Expected salary (USD)","value":"3000","source":"guess"}]}\n```';
    const { svc, s, saved } = setup([guessed]);
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect('outcome' in r && r.outcome).toMatchObject({ kind: 'ask', questions: [{ id: 'salary', fields: ['Expected salary (USD)'], required: true }] });
    expect(s.placeholders.map((p) => p.label)).toEqual(['Expected salary (USD)']); // Submit stays locked on it
    expect(saved).toHaveLength(0); // never reviewed, never sent
    await expect(svc.turn(P, 'i1', { event: 'submit' })).rejects.toThrow(ConflictException);
  });

  it('salary from the profile\'s expected salary goes with no stop', async () => {
    const { svc, s } = setup(['SUBMIT_READY x\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"},{"label":"Expected salary","value":"25000","source":"profile"}]}\n```']);
    s.sources.profile = [{ key: 'Expected salary', value: '25000-30000 EGP per month' }] as never;
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect('outcome' in r && r.outcome).toMatchObject({ kind: 'submit_ready', review: { hold: false } });
  });

  it('the seeker\'s edits reach the model and verify as their answers', async () => {
    const { svc, create } = setup(['SUBMIT_READY fixed\n```json\n{"fields":[{"label":"Expected salary","value":"4200","source":"answer"}]}\n```']);
    const r = await svc.turn(P, 'i1', { event: 'seeker_answer', text: 'Change these fields before submitting: Expected salary: 4200', answers: [{ id: 'salary', label: 'Expected salary', value: '4200' }] });
    expect(lastUserText(create)).toContain('- Expected salary: 4200');
    expect('outcome' in r && r.outcome).toMatchObject({ review: { fields: [{ verified: true, status: 'ok', sensitive: true }] } });
  });

  it('submitPressed comes from the executor\'s submit_pressed, not from the result text', async () => {
    const { svc, s } = setup(['BLOCKED x', 'BLOCKED y']);
    s.submitAllowed = true;
    s.pending = new Map([['c1', { call_id: 'c1', name: 'left_click', input: {} }]]);
    await svc.turn(P, 'i1', { event: 'results', results: [{ call_id: 'c1', ok: true, text: 'Clicked "Submit application"' }] });
    expect(s.submitPressed).toBe(false);
    s.pending = new Map([['c2', { call_id: 'c2', name: 'key', input: {} }]]);
    await svc.turn(P, 'i1', { event: 'results', results: [{ call_id: 'c2', ok: true, text: 'Pressed Enter', submit_pressed: true }] });
    expect(s.submitPressed).toBe(true);
  });
});

// Fill everything, placeholder the unknown, ask at the end (owner 2026-12-23): never Submit over a placeholder.
const STEP2 = 'STEP Screening\n```json\n{"fields":[{"label":"Notice period","value":"Immediately","source":"placeholder","ask":{"id":"notice","label":"What is your notice period?","type":"choice","options":["Immediately","1 month"]}},{"label":"Full name","value":"Youssif Salama","source":"cv"}]}\n```';
const tool = (id: string) => ({ type: 'tool_use', id, name: 'left_click', input: { target: { ref: 'next' } } });

describe('v3 turn: placeholders', () => {
  function withTools(replies: (string | { content: unknown[] })[]) {
    const t = setup([]);
    t.create.mockImplementation(() => {
      const r = replies.shift() ?? 'BLOCKED out of replies';
      return Promise.resolve({ content: (typeof r === 'string' ? [{ type: 'text', text: r }] : r.content) as { type: string; text: string }[], usage: { input_tokens: 1, output_tokens: 1 } });
    });
    return t;
  }

  it('a STEP note records the page and its placeholder; Submit stays locked on every route', async () => {
    const { svc, s, rows } = withTools([{ content: [{ type: 'text', text: STEP2 }, tool('c1')] }]);
    const r = await svc.turn(P, 'i1', { event: 'continue', page: { kind: 'APPLICATION_FORM', url: 'https://x.test/apply/2', fields: 4 } });
    expect(r).toMatchObject({ calls: [{ call_id: 'c1' }], submit_allowed: false, placeholders: ['Notice period'] });
    expect(s.progress).toMatchObject([{ step: 'Screening', url: 'https://x.test/apply/2', fields: [{ label: 'Notice period', source: 'placeholder' }, { label: 'Full name' }] }]);
    expect(rows.get('i1')?.placeholders).toEqual(['Notice period']); // what arming (batch.service) reads
  });

  it('SUBMIT_READY with a placeholder on the form becomes the ASK, never a Submit', async () => {
    const { svc, s, create } = withTools([
      { content: [{ type: 'text', text: STEP2 }, tool('c1')] },
      'SUBMIT_READY done\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"}]}\n```', // left the placeholder out of the list
    ]);
    await svc.turn(P, 'i1', { event: 'continue' });
    const r = await svc.turn(P, 'i1', { event: 'results', results: [{ call_id: 'c1', ok: true, text: 'Clicked' }] });
    expect(create).toHaveBeenCalledTimes(2); // no extra model turn: the server asks itself
    expect('outcome' in r && r.outcome).toMatchObject({ kind: 'ask', questions: [{ id: 'notice', type: 'choice', fields: ['Notice period'] }] });
    expect(s.review).toBeUndefined();
    await expect(svc.turn(P, 'i1', { event: 'submit' })).rejects.toThrow(new ConflictException('submit_not_ready'));
  });

  it('a placeholder listed in SUBMIT_READY is refused even after an earlier clean review', async () => {
    const { svc, s } = withTools([
      'SUBMIT_READY x\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"}]}\n```',
      'SUBMIT_READY y\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"},{"label":"Middle name","value":"Pending","source":"placeholder"}]}\n```',
    ]);
    await svc.turn(P, 'i1', { event: 'continue' });
    expect(s.review).toBeDefined();
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect('outcome' in r && r.outcome).toMatchObject({ kind: 'ask', questions: [{ label: 'What should Plato enter for "Middle name"?', fields: ['Middle name'] }] });
    await expect(svc.turn(P, 'i1', { event: 'submit' })).rejects.toThrow(new ConflictException('submit_not_ready'));
  });

  it('the answer names the placeholdered fields; Submit opens only once the list shows them filled', async () => {
    const { svc, s, create } = withTools([
      `${STEP2}\nASK: one fact\n\`\`\`json\n{"questions":[{"id":"notice","label":"What is your notice period?","type":"text","fields":["Notice period"]}]}\n\`\`\``,
      'SUBMIT_READY early\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"},{"label":"Notice period","value":"Immediately","source":"placeholder"}]}\n```',
      'STEP Screening\n```json\n{"fields":[{"label":"Notice period","value":"1 month","source":"answer"}]}\n```\nSUBMIT_READY fixed\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"},{"label":"Notice period","value":"1 month","source":"answer"}]}\n```',
      'CONFIRMED Thanks for applying',
    ]);
    await svc.turn(P, 'i1', { event: 'continue' });
    expect(s.placeholders).toEqual([{ step: 'Screening', label: 'Notice period', value: 'Immediately' }]);
    await expect(svc.turn(P, 'i1', { event: 'submit' })).rejects.toThrow(ConflictException);
    s.progress = []; // no recorded pages: the model does the replacing (the scripted refill is tested below)
    const r = await svc.turn(P, 'i1', { event: 'seeker_answer', text: 'Notice: 1 month', answers: [{ id: 'notice', label: 'What is your notice period?', value: '1 month' }] });
    const asked = (create.mock.calls[1] as unknown as [{ messages: { role: string; content: { text?: string }[] }[] }])[0].messages.at(-1)!.content[0].text!;
    expect(asked).toContain('- Notice period: 1 month');
    expect(asked).toContain('go Back');
    expect(lastUserText(create)).toContain('still hold a placeholder'); // the early SUBMIT_READY went back to the model once
    expect('outcome' in r && r.outcome).toMatchObject({ kind: 'submit_ready' });
    expect(s.placeholders).toEqual([]);
    const done = await svc.turn(P, 'i1', { event: 'submit' });
    expect('outcome' in done && done.outcome.kind).toBe('confirmed');
  });

  it('a backend restart: the next event loads the session from the database instead of session_lost', async () => {
    const { svc, s, rows, prisma, batches } = withTools([{ content: [{ type: 'text', text: STEP2 }, tool('c1')] }]);
    s.messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'old', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] }] } as never);
    await svc.turn(P, 'i1', { event: 'continue' });
    expect(JSON.stringify(rows.get('i1')?.data)).not.toContain('AAAA'); // no screenshots in the database
    // a fresh process: empty memory, same database
    const svc2 = new V3SessionService(prisma as never, batches as never, {} as never);
    const create2 = jest.fn(() => Promise.resolve({ content: [{ type: 'text', text: 'BLOCKED stop' }], usage: { input_tokens: 1, output_tokens: 1 } }));
    (svc2 as unknown as { client: unknown }).client = { beta: { messages: { create: create2 } } };
    const r = await svc2.turn(P, 'i1', { event: 'results', results: [{ call_id: 'c1', ok: true, text: 'Clicked Next' }] });
    expect('outcome' in r && r.outcome.kind).toBe('blocked');
    const msgs = (create2.mock.calls[0] as unknown as [{ messages: { role: string; content: { type: string; tool_use_id?: string }[] }[] }])[0].messages;
    expect(msgs.at(-1)!.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'c1' }); // the pending call survived
    expect(msgs.length).toBeGreaterThan(2);
    expect(await svc2.turn(P, 'i1', { event: 'submit' }).catch((e: Error) => e.message)).toBe('submit_not_ready');
    // another seeker's item is never loaded
    rows.get('i1')!.job_seeker_id = 'other';
    const svc3 = new V3SessionService(prisma as never, batches as never, {} as never);
    await expect(svc3.turn(P, 'i1', { event: 'results', results: [] })).rejects.toThrow(new ConflictException('session_lost'));
  });

  it('a confirmed application deletes its saved session', async () => {
    const { svc, rows } = withTools(['CONFIRMED Thanks for applying']);
    rows.set('i1', { item_id: 'i1', job_seeker_id: 's1', data: {}, placeholders: [] });
    await svc.turn(P, 'i1', { event: 'check' });
    expect(rows.has('i1')).toBe(false);
  });

  it('cache breakpoints on the last two user messages, on a copy; stored history has no images', () => {
    const msgs = [
      { role: 'user', content: [{ type: 'text', text: 'a' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'b' }] },
      { role: 'user', content: [{ type: 'text', text: 'c' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'X' } }] },
      { role: 'assistant', content: [{ type: 'text', text: 'd' }] },
      { role: 'user', content: [{ type: 'text', text: 'e' }] },
    ] as never[];
    const c = withCache(msgs) as unknown as { content: { cache_control?: object }[] }[];
    expect(c.map((m) => m.content.some((b) => b.cache_control))).toEqual([false, false, true, false, true]);
    expect(JSON.stringify(msgs)).not.toContain('cache_control');
    expect(JSON.stringify(storedHistory(msgs))).not.toContain('"image"');
  });
});

describe('v3 turn: placeholders, round 2', () => {
  function withTools(replies: (string | { content: unknown[] })[]) {
    const t = setup([]);
    t.create.mockImplementation(() => {
      const r = replies.shift() ?? 'BLOCKED out of replies';
      return Promise.resolve({ content: (typeof r === 'string' ? [{ type: 'text', text: r }] : r.content) as { type: string; text: string }[], usage: { input_tokens: 1, output_tokens: 1 } });
    });
    return t;
  }

  it('Try again ("start") opens a fresh conversation but keeps the lock and tells the model which fields hold dummies', async () => {
    const { svc, rows, prisma, batches } = withTools([{ content: [{ type: 'text', text: STEP2 }, tool('c1')] }]);
    await svc.turn(P, 'i1', { event: 'continue' });
    const svc2 = new V3SessionService(prisma as never, batches as never, {} as never); // a reloaded panel, a restarted backend
    const create2 = jest.fn(() => Promise.resolve({ content: [{ type: 'text', text: 'BLOCKED stop' }], usage: { input_tokens: 1, output_tokens: 1 } }));
    (svc2 as unknown as { client: unknown }).client = { beta: { messages: { create: create2 } } };
    const fresh = { ...setup([]).s, messages: [], placeholders: [], asked: [], progress: [] };
    jest.spyOn(svc2 as unknown as { open: () => Promise<unknown> }, 'open').mockImplementation(() => {
      (svc2 as unknown as { sessions: Map<string, unknown> }).sessions.set('i1', fresh);
      return Promise.resolve(fresh);
    });
    await svc2.turn(P, 'i1', { event: 'start' });
    expect(fresh.placeholders).toEqual([{ step: 'Screening', label: 'Notice period', value: 'Immediately' }]);
    const first = (create2.mock.calls[0] as unknown as [{ messages: { content: { text?: string }[] }[] }])[0].messages[0].content[0].text!;
    expect(first).toContain('page "Screening", field "Notice period" (holds "Immediately")');
    expect(rows.get('i1')?.placeholders).toEqual(['Notice period']); // the saved row still locks arming
  });

  it('an unreadable STEP note is asked for again with the next message', async () => {
    const { svc, s, create } = withTools([
      { content: [{ type: 'text', text: '**STEP Screening**\n```json\n{"fields":[{"label":"Notice per' }, tool('c1')] },
      'BLOCKED stop',
    ]);
    await svc.turn(P, 'i1', { event: 'continue' });
    expect(s.stepAgain).toBe(true);
    await svc.turn(P, 'i1', { event: 'results', results: [{ call_id: 'c1', ok: true, text: 'Clicked' }] });
    expect(lastUserText(create)).toContain('Your last STEP note could not be read');
  });

  it('a field typed with the placeholder text is recorded even when the STEP note leaves it out', async () => {
    const { svc, s } = withTools([{ content: [{ type: 'text', text: 'STEP Personal\n```json\n{"fields":[{"label":"Full name","value":"Youssif Salama","source":"cv"}]}\n```' }, tool('c4')] }]);
    s.pending = new Map([
      ['r1', { call_id: 'r1', name: 'read_page', input: {} }],
      ['c2', { call_id: 'c2', name: 'left_click', input: { target: { type: 'ref', ref: 'ref_5' } } }],
      ['c3', { call_id: 'c3', name: 'type', input: { text: 'Pending' } }],
    ]);
    await svc.turn(P, 'i1', {
      event: 'results',
      page: { kind: 'APPLICATION_FORM', url: 'https://x.test/apply/1', fields: 3 },
      results: [
        { call_id: 'r1', ok: true, text: 'textbox "Full name" value="Youssif Salama" [ref_4]\ntextbox "Middle name" required [ref_5]' },
        { call_id: 'c2', ok: true, text: 'Clicked' },
        { call_id: 'c3', ok: true, text: 'Typed' },
      ],
    });
    expect(s.placeholders).toHaveLength(1);
    expect(s.placeholders).toMatchObject([{ step: 'Personal', label: 'Middle name', value: 'Pending', ref: 'ref_5' }]); // ref: where its picture is taken
    expect(s.progress).toMatchObject([{ step: 'Personal', fills: [{ ref: 'ref_5', label: 'Middle name', value: 'Pending', url: 'https://x.test/apply/1' }] }]);
  });
});

// The no-AI refill (owner 2026-12-23): the seeker's answers go in place of the dummies by script; the model only takes over
// when the page does not match what was recorded.
describe('v3 turn: the no-AI refill', () => {
  type Calls = { calls: { call_id: string; name: string; input: Record<string, unknown> }[] };
  function refill(pages: string[]) {
    const t = setup(['BLOCKED handed back']);
    t.s.progress = pages.map((step, i) => ({ at: '', url: `https://x.test/apply/${i + 1}`, step, fields: [] }));
    t.s.placeholders = [{ step: 'Screening', label: 'Notice period', value: 'Pending' }];
    t.s.asked = [{ id: 'notice', label: 'What is your notice period?', type: 'text', fields: ['Notice period'] } as never];
    const answer = () => t.svc.turn(P, 'i1', { event: 'seeker_answer', text: 'Notice: 1 month', answers: [{ id: 'notice', label: 'What is your notice period?', value: '1 month' }] });
    // the executor's answer to every call: ok, and `tree` for a read_page
    const step = (r: unknown, tree?: string, ok = true) =>
      t.svc.turn(P, 'i1', { event: 'results', results: (r as Calls).calls.map((c) => ({ call_id: c.call_id, ok, ...(c.name === 'read_page' ? { text: tree } : { text: 'done' }) })) });
    return { ...t, answer, step };
  }
  const SCREEN = (v: string, extra = '') => `heading "Screening" [ref_1]\ntextbox "Notice period" required value="${v}" [ref_3]${extra}`;

  it('fills the dummy on the current page and clears it with no model call; one model turn for SUBMIT_READY', async () => {
    const { answer, step, create, s } = refill(['Screening']);
    let r = await answer();
    expect((r as Calls).calls.map((c) => c.name)).toEqual(['read_page']);
    r = await step(r, SCREEN('Pending'));
    expect((r as Calls).calls[0]).toMatchObject({ name: 'form_input', input: { target: { ref: 'ref_3' }, value: '1 month' } });
    expect(r).toMatchObject({ submit_allowed: false, placeholders: ['Notice period'] });
    expect(create).not.toHaveBeenCalled();
    await step(r, SCREEN('1 month'));
    expect(s.placeholders).toEqual([]);
    expect(s.progress.at(-1)).toMatchObject({ step: 'Screening', scripted: true, fields: [{ label: 'Notice period', value: '1 month', source: 'answer' }] });
    expect(create).toHaveBeenCalledTimes(1); // the hand-back for the final list
    expect(lastUserText(create)).toContain('Every placeholder now holds');
    expect(lastUserText(create)).toContain('put "1 month" into "Notice period" on "Screening"');
  });

  it('goes Back to the earlier page, fills it, comes forward, all by script', async () => {
    const { answer, step, create, s } = refill(['Screening', 'Review']);
    let r = await answer();
    r = await step(r, 'heading "Review" [ref_1]\nbutton "Back" [ref_8]\nbutton "Submit application" [ref_9]');
    expect((r as Calls).calls).toMatchObject([{ name: 'left_click', input: { target: { ref: 'ref_8' } } }]);
    r = await step(r);
    expect((r as Calls).calls.map((c) => c.name)).toEqual(['read_page']);
    r = await step(r, SCREEN('Pending', '\nbutton "Continue" [ref_7]'));
    r = await step(r, SCREEN('1 month', '\nbutton "Continue" [ref_7]'));
    expect(s.placeholders).toEqual([]);
    expect((r as Calls).calls).toMatchObject([{ name: 'left_click', input: { target: { ref: 'ref_7' } } }]);
    expect(r).toMatchObject({ careful: true }); // R7: the lock is open now, a step on a page with no fields is still refused
    expect(r).not.toHaveProperty('placeholders');
    r = await step(r);
    expect(create).not.toHaveBeenCalled();
    // R8: the whole refill over 2 pages took 6 scripted turns (0 tokens) and no model call; the model is called once after
    expect(s.turns).toBe(6);
    await step(r, 'heading "Review" [ref_1]\nbutton "Submit application" [ref_9]');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('R6: a 1–2 digit value is never "known" or "backed" by appearing somewhere in the CV', () => {
    const { svc, s } = refill(['Screening']);
    s.sources.cv = 'Youssif Salama, Cairo. 5 years at Initech, 1 award';
    const x = svc as unknown as { known(s: unknown): (v: string) => boolean; backed(s: unknown): (f: object) => boolean };
    expect(x.known(s)('5')).toBe(false);
    expect(x.known(s)('Initech')).toBe(true);
    expect(x.backed(s)({ label: 'Years of experience', value: '5', source: 'cv' })).toBe(false);
    s.said = [{ key: 'Years of experience', value: '5' }] as never;
    expect(x.backed(s)({ label: 'Years of experience', value: '5', source: 'answer' })).toBe(true);
  });

  it('a page that does not match: the model takes over with what is left', async () => {
    const { answer, step, create, s } = refill(['Screening']);
    const r = await answer();
    await step(r, 'heading "Screening" [ref_1]\ntextbox "Something else" [ref_4]');
    expect(create).toHaveBeenCalledTimes(1);
    expect(lastUserText(create)).toContain('"Notice period" was not found on the page');
    expect(lastUserText(create)).toContain('page "Screening", field "Notice period" (holds "Pending")');
    expect(s.placeholders).toHaveLength(1);
  });

  it('a fill that did not stick: the lock holds and Submit stays refused', async () => {
    const { answer, step, svc, s } = refill(['Screening']);
    let r = await answer();
    r = await step(r, SCREEN('Pending'));
    await step(r, SCREEN('Pending'));
    expect(s.placeholders).toEqual([{ step: 'Screening', label: 'Notice period', value: 'Pending' }]);
    await expect(svc.turn(P, 'i1', { event: 'submit' })).rejects.toThrow(ConflictException);
  });
  // The hand-over after the script (owner 2026-12-23): a summary, not the whole old conversation.
  const OLD = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: `OLD TURN ${i} ${'textbox "Some field" value="x" [ref_9]\n'.repeat(60)}` }] }));
  const sent = (create: jest.Mock) => (create.mock.calls.at(-1) as unknown as [{ messages: { role: string; content: { text?: string }[] }[] }])[0].messages;

  it('the hand-over sends one summary message, never the old conversation (kept in the archive)', async () => {
    const { answer, step, create, s } = refill(['Screening']);
    s.messages = structuredClone(OLD) as never;
    const r = await step(await answer(), SCREEN('Pending'));
    await step(r, SCREEN('1 month'));
    const users = sent(create).filter((m) => m.role === 'user');
    expect(users).toHaveLength(1);
    const text = users[0].content.map((c) => c.text ?? '').join('');
    expect(text).not.toContain('OLD TURN');
    for (const part of ['not repeated', 'The job: Engineer at Initech', 'The seeker answered your questions', 'put "1 month" into "Notice period"', 'The page as it is now', 'textbox "Notice period"'])
      expect([part, text.includes(part)]).toEqual([part, true]);
    expect((s as unknown as { archive: unknown[] }).archive).toHaveLength(12);
    const before = (JSON.stringify(OLD).length + text.length) / 4;
    const after = text.length / 4;
    expect(after).toBeLessThan(before / 3);
  });

  it('after the hand-over the lock still holds (a mismatch leaves the dummy open, Submit refused)', async () => {
    const { answer, step, svc, s } = refill(['Screening']);
    s.messages = structuredClone(OLD) as never;
    await step(await answer(), 'heading "Screening" [ref_1]\ntextbox "Something else" [ref_4]');
    expect(s.placeholders).toHaveLength(1);
    await expect(svc.turn(P, 'i1', { event: 'submit' })).rejects.toThrow(ConflictException);
  });

  it('a SUBMIT_READY after the hand-over still goes through the review', async () => {
    const { answer, step, create, s } = refill(['Screening']);
    s.messages = structuredClone(OLD) as never;
    create.mockImplementation(() => Promise.resolve({ content: [{ type: 'text', text: 'SUBMIT_READY done\n```json\n{"fields":[{"label":"Notice period","value":"1 month","source":"answer"}]}\n```' }], usage: { input_tokens: 1, output_tokens: 1 } }));
    const r = await step(await answer(), SCREEN('Pending'));
    const out = await step(r, SCREEN('1 month'));
    expect('outcome' in out && out.outcome).toMatchObject({ kind: 'submit_ready', review: { fields: [{ label: 'Notice period', value: '1 month', source: 'answer' }] } });
  });
  it('P4: a long value shows cut with "…" in the summary; a SUBMIT_READY that lists it cut gets the full value in the review', async () => {
    const { answer, step, create, s } = refill(['Screening']);
    const letter = `Dear team, ${'I build reliable systems. '.repeat(12)}`;
    (s.progress[0] as { fields: unknown[] }).fields = [{ label: 'Cover letter', value: letter, source: 'rule' }];
    create.mockImplementation(() => Promise.resolve({ content: [{ type: 'text', text: `SUBMIT_READY done\n\`\`\`json\n${JSON.stringify({ fields: [{ label: 'Notice period', value: '1 month', source: 'answer' }, { label: 'Cover letter', value: `${letter.slice(0, 80)}…`, source: 'rule' }] })}\n\`\`\`` }], usage: { input_tokens: 1, output_tokens: 1 } }));
    const r = await step(await answer(), SCREEN('Pending'));
    const out = await step(r, SCREEN('1 month'));
    expect(sent(create).find((m) => m.role === 'user')!.content[0].text).toContain(`${letter.slice(0, 80)}…`);
    expect('outcome' in out && out.outcome).toMatchObject({ kind: 'submit_ready', review: { fields: [{ label: 'Notice period' }, { label: 'Cover letter', value: letter }] } });
  });

  it('P4: a STEP note that repeats the cut value before SUBMIT_READY: the page record and the review keep the full letter', async () => {
    const { answer, step, create, s } = refill(['Screening']);
    const letter = `Dear team, ${'I build reliable systems. '.repeat(12)}`;
    (s.progress[0] as { fields: unknown[] }).fields = [{ label: 'Cover letter', value: letter, source: 'rule' }];
    const cut = `${letter.slice(0, 80)}…`;
    const list = JSON.stringify({ fields: [{ label: 'Notice period', value: '1 month', source: 'answer' }, { label: 'Cover letter', value: cut, source: 'rule' }] });
    create.mockImplementation(() => Promise.resolve({ content: [{ type: 'text', text: `STEP Screening\n\`\`\`json\n${list}\n\`\`\`\nSUBMIT_READY done\n\`\`\`json\n${list}\n\`\`\`` }], usage: { input_tokens: 1, output_tokens: 1 } }));
    const r = await step(await answer(), SCREEN('Pending'));
    const out = await step(r, SCREEN('1 month'));
    expect(s.progress.flatMap((p) => (p as { fields: { label: string; value: string }[] }).fields).filter((f) => f.label === 'Cover letter').every((f) => f.value === letter)).toBe(true);
    expect('outcome' in out && out.outcome).toMatchObject({ kind: 'submit_ready', review: { fields: [{ label: 'Notice period' }, { label: 'Cover letter', value: letter }] } });
  });

  it('Q1: the seeker edits a long answer shorter with the same start: the cut value comes back as the new text, not the old', () => {
    const { s, svc } = refill(['Screening']);
    const head = `Dear team, ${'I build reliable systems. '.repeat(3)}`; // over 80 characters
    const old = `${head}${'And more about me. '.repeat(10)}`;
    const edited = `${head}Thanks.`;
    const cut = `${edited.slice(0, 80)}…`;
    (s.progress[0] as { fields: unknown[] }).fields = [{ label: 'Cover letter', value: old, source: 'rule' }];
    s.progress.push({ step: 'Screening', fields: [{ label: 'Cover letter', value: edited, source: 'answer' }] });
    s.progress.push({ step: 'Screening', fields: [{ label: 'Cover letter', value: cut, source: 'answer' }] });
    const whole = (svc as unknown as { whole: (x: unknown, f: { label: string; value: string; source: string }) => { value: string } }).whole.bind(svc);
    expect(whole(s, { label: 'Cover letter', value: cut, source: 'answer' }).value).toBe(edited);
  });
});
