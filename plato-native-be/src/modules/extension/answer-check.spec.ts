/* eslint-disable */
import { ExtensionBatchService } from './batch.service';
import { AnswerCheckService } from './answer-check.service';
import { checkLocal } from './answer-rules';
import { fakePrisma } from './testing/fake-prisma';

// The seeker's answers on Plato are never passed raw (owner 26 Dec): free checks first, then ONE AI check for every
// answer of a submit; fixed values reach their forms, wrong ones come back with why and a suggestion, 2 rounds at most.
jest.mock('../discovery/job-freshness.service', () => ({
  ...jest.requireActual('../discovery/job-freshness.service'),
  probeListing: jest.fn(async () => null),
}));
jest.mock('./apply-tokens', () => ({ requireApplyTokens: jest.fn(), applyTokens: jest.fn(async () => null) }));

const A = { deviceId: 'dev-A', jobSeekerId: 'seeker1', scopes: [] };
const jobId = (n: number) => String(n).padStart(24, '1');
const upToReview: [any][] = [['PREPARING'], ['FILLING'], ['REVIEW']];

/** A fake model: "one month" is fixed to 30, "soon" is wrong, everything else ok. Counts its calls. */
function fakeModel() {
  const calls: any[] = [];
  const create = jest.fn(async (req: any) => {
    calls.push(req);
    const { answers } = JSON.parse(req.messages[0].content);
    const results = answers.map((a: any) =>
      a.a === 'one month' ? { i: a.i, v: 'fixed', value: '30' } : a.a === 'soon' ? { i: a.i, v: 'wrong', reason: 'The form wants a number of days.', tip: 'Try 30' } : { i: a.i, v: 'ok' },
    );
    return { content: [{ type: 'text', text: JSON.stringify({ results }) }], usage: { input_tokens: 100, output_tokens: 20 }, stop_reason: 'end_turn' };
  });
  return { client: { messages: { create } } as any, create, calls };
}

async function round(questionsFor: (n: number) => any[], jobs: number) {
  const prisma = fakePrisma();
  const model = fakeModel();
  const svc = new ExtensionBatchService(prisma as any, { publish: jest.fn() } as any, { publish: jest.fn() } as any, undefined, new AnswerCheckService(model.client));
  svc.policy = () => 'FILL_ONLY';
  const items: any[] = [];
  for (let n = 1; n <= jobs; n++) {
    const job = await prisma.job.create({ data: { id: undefined, source: 'WORKABLE', apply_url: null, url: `https://x.test/${n}`, title: `Job ${n}`, company: `Co ${n}` } });
    job.id = jobId(n);
    const it = (await svc.createBatch('seeker1', [job.id])).items[0];
    const claimed = await svc.claim(A, it.id);
    let seq = 0;
    for (const [to] of upToReview) await svc.transition(A, it.id, { attempt_id: claimed.attempt_id, seq: ++seq, to });
    await svc.setWaiting(it.id, { kind: 'ask', text: 'q', questions: questionsFor(n) });
    items.push(it);
  }
  await svc.markLooped(A, items.map((i) => i.id));
  const all = async () => {
    const out: any[] = [];
    for (let skip = 0; ; skip += 20) {
      const r = await svc.roundQuestions('seeker1', skip, 20);
      out.push(...r.questions.items);
      if (out.length >= r.questions.total) return out;
    }
  };
  const row = (id: string): any => prisma.applyBatchItem.rows.find((r: any) => r.id === id);
  return { svc, model, items, all, row };
}

describe('the free checks (no model)', () => {
  it('a number, a date, an email, a choice, a length: plain-language errors', () => {
    expect(checkLocal({ label: 'Years of experience', type: 'text', input: 'number' }, 'three')).toEqual({ ok: false, error: 'This form wants a number of years, like 3.' });
    expect(checkLocal({ label: 'Years of experience', type: 'text', input: 'number', max: '50' }, '1,000')).toEqual({ ok: false, error: 'It must be at most 50.' });
    expect(checkLocal({ label: 'Expected salary', type: 'text', input: 'number' }, '15,000')).toEqual({ ok: true, value: '15000' });
    expect(checkLocal({ label: 'Start date', type: 'text', input: 'date' }, 'next week')).toMatchObject({ ok: false });
    expect(checkLocal({ label: 'Email', type: 'text', input: 'email' }, 'me@x')).toMatchObject({ ok: false });
    expect(checkLocal({ label: 'Visa?', type: 'boolean' }, 'yes')).toEqual({ ok: true, value: 'Yes' });
    expect(checkLocal({ label: 'City', type: 'choice', options: ['Cairo', 'Giza'] }, 'Paris')).toEqual({ ok: false, error: 'Pick one of: Cairo, Giza.' });
    expect(checkLocal({ label: 'Bio', type: 'textarea', maxLength: 5 }, 'too long')).toMatchObject({ ok: false });
    expect(checkLocal({ label: 'Website', type: 'text', input: 'url' }, 'example.com/me')).toEqual({ ok: true, value: 'https://example.com/me' });
  });

  it('a bad answer stops the whole submit: no model call, nothing saved', async () => {
    const t = await round(() => [{ id: 'y', label: 'Years of experience?', type: 'text', input: 'number' }, { id: 'n', label: 'Notice period?', type: 'text' }], 1);
    const qs = await t.all();
    const r = await t.svc.answerGroups('seeker1', [{ key: qs[0].key, value: 'three' }, { key: qs[1].key, value: '30' }], true);
    expect(r).toEqual({ checked: false, invalid: [{ key: qs[0].key, error: 'This form wants a number of years, like 3.' }] });
    expect(t.model.create).not.toHaveBeenCalled();
    expect(t.row(t.items[0].id).waiting?.given).toBeUndefined();
  });
});

describe('one AI check for every answer of a submit', () => {
  it('20 answers over 10 forms: exactly 1 model call, compact, no CV', async () => {
    const t = await round((n) => [{ id: 'a', label: `First question of job ${n}?`, type: 'text' }, { id: 'b', label: `Second question of job ${n}?`, type: 'text' }], 10);
    const qs = await t.all();
    expect(qs).toHaveLength(20);
    const r: any = await t.svc.answerGroups('seeker1', qs.map((q: any, i: number) => ({ key: q.key, value: `answer ${i}` })), true);
    expect(t.model.create).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(t.model.calls[0].messages[0].content);
    expect(sent.answers).toHaveLength(20);
    expect(sent.answers[0]).toMatchObject({ q: 'First question of job 1?', type: 'text', job: 'Job 1 at Co 1', a: 'answer 0' });
    expect(t.model.calls[0].max_tokens).toBeLessThanOrEqual(4000);
    expect(t.model.calls[0].messages[0].content).not.toMatch(/cv|resume|profile/i);
    expect(r.results.every((x: any) => x.verdict === 'ok')).toBe(true);
    for (const it of t.items) expect(t.row(it.id).web_answer.answers).toHaveLength(2); // every form carries on
  });

  it('a fixed value reaches every form that asked; a wrong one comes back with why and a suggestion', async () => {
    const t = await round((n) => [{ id: `n${n}`, label: 'Notice period in days?', type: 'text' }, { id: `s${n}`, label: 'When can you start?', type: 'text' }], 2);
    const qs = await t.all();
    const notice = qs.find((q: any) => q.label.startsWith('Notice'))!;
    const start = qs.find((q: any) => q.label.startsWith('When'))!;
    const r: any = await t.svc.answerGroups('seeker1', [{ key: notice.key, value: 'one month' }, { key: start.key, value: 'soon' }], true);
    expect(t.model.create).toHaveBeenCalledTimes(1);
    expect(JSON.parse(t.model.calls[0].messages[0].content).answers).toHaveLength(2); // the same answer for two forms is checked once
    const fixed = r.results.find((x: any) => x.key === notice.key);
    expect(fixed).toMatchObject({ verdict: 'fixed', fixed: [{ item_id: t.items[0].id, value: '30' }, { item_id: t.items[1].id, value: '30' }] });
    expect(r.results.find((x: any) => x.key === start.key)).toMatchObject({ verdict: 'wrong', reason: 'The form wants a number of days.', suggestion: 'Try 30' });
    for (const it of t.items) {
      expect(t.row(it.id).web_answer).toBeFalsy(); // one answer still missing: nothing goes yet
      expect(t.row(it.id).waiting.given[0].value).toBe('30');
    }
    const again = await t.all();
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ label: 'When can you start?', alert: { reason: 'The form wants a number of days.', suggestion: 'Try 30', answer: 'soon', last: false } });
  });

  it('never more than 2 AI rounds: the third answer that passes the free checks is taken as typed', async () => {
    const t = await round(() => [{ id: 's', label: 'When can you start?', type: 'text' }], 1);
    const key = (await t.all())[0].key;
    const once: any = await t.svc.answerGroups('seeker1', [{ key, value: 'soon' }], true);
    expect(once.results[0].verdict).toBe('wrong');
    const twice: any = await t.svc.answerGroups('seeker1', [{ key, value: 'soon' }], true);
    expect(twice.results[0].verdict).toBe('wrong');
    expect(t.model.create).toHaveBeenCalledTimes(1); // the same question + answer + field: the cached verdict
    expect((await t.all())[0].alert.last).toBe(true);
    const third: any = await t.svc.answerGroups('seeker1', [{ key, value: 'soon' }], true);
    expect(third.results[0]).toMatchObject({ verdict: 'ok', done: [t.items[0].id] });
    expect(t.row(t.items[0].id).web_answer.answers).toEqual([{ id: 's', label: 'When can you start?', value: 'soon' }]);
  });

  it('the model unreachable: the answers pass as typed, never held back', async () => {
    const t = await round(() => [{ id: 's', label: 'When can you start?', type: 'text' }], 1);
    t.model.create.mockRejectedValueOnce(new Error('overloaded'));
    const key = (await t.all())[0].key;
    const r: any = await t.svc.answerGroups('seeker1', [{ key, value: 'in two weeks' }], true);
    expect(r.results[0].verdict).toBe('ok');
    expect(t.row(t.items[0].id).web_answer.answers[0].value).toBe('in two weeks');
  });
});
