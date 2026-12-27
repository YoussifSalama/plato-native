import { SAVED_TOOL, V3SessionService } from './v3-session.service';

// The question bank is searched, not put in the prompt (owner 27 Dec): the model has search_saved_answers, the server
// answers it from the bank (fixture vectors here), and a question a saved answer surely answers goes back to the model
// once instead of to the seeker. A stand-in model, no paid calls, no database.

const P = { jobSeekerId: 's1', deviceId: 'd1' } as never;
type Reply = string | { content: unknown[] };
const ASK = (label: string) =>
  `ASK: one question\n\`\`\`json\n{"questions":[{"id":"q1","label":"${label}","type":"text","why":"Required","fields":["${label}"]}]}\n\`\`\``;
const click = (id: string) => ({
  type: 'tool_use',
  id,
  name: 'left_click',
  input: { target: { ref: 'ref_1' } },
});
const search = (id: string, question: string) => ({
  type: 'tool_use',
  id,
  name: 'search_saved_answers',
  input: { question },
});

function setup(
  replies: Reply[],
  vectors: {
    key: string;
    question: string;
    value: string;
    job: string;
    sim: number;
  }[],
) {
  process.env.ANTHROPIC_API_KEY ??= 'test';
  const bank = [
    {
      key: 'expected monthly salary egp',
      question: 'Expected monthly salary (EGP)',
      value: '30000',
      job_title: 'Accountant',
      company: 'Raya',
    },
    {
      key: 'how did you hear about us',
      question: 'How did you hear about us?',
      value: 'LinkedIn',
      job_title: null,
      company: null,
    },
  ];
  const prisma = {
    jobSeeker: {
      findUnique: jest.fn(() =>
        Promise.resolve({ apply_answers: {}, extension_settings: {} }),
      ),
    },
    applyAnswer: { findMany: jest.fn(() => Promise.resolve(bank)) },
    job: {
      findUnique: jest.fn(() =>
        Promise.resolve({ url: 'https://x.test/job', apply_url: null }),
      ),
    },
    applySession: {
      upsert: jest.fn(() => Promise.resolve()),
      findUnique: jest.fn(() => Promise.resolve(null)),
      deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
    },
  };
  const batches = {
    setWaiting: jest.fn(() => Promise.resolve()),
    assertWorking: jest.fn(() =>
      Promise.resolve({ job_id: 'j1', batch_id: 'b1', detail: {} }),
    ),
  };
  const semantic = {
    enabled: false,
    searchBank: jest.fn(() => Promise.resolve(vectors)),
  };
  const svc = new V3SessionService(
    prisma as never,
    batches as never,
    {} as never,
    semantic as never,
  );
  const create = jest.fn(() => {
    const r = replies.shift() ?? 'BLOCKED out of replies';
    return Promise.resolve({
      content: typeof r === 'string' ? [{ type: 'text', text: r }] : r.content,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  });
  (svc as unknown as { client: unknown }).client = {
    beta: { messages: { create } },
  };
  const s = {
    itemId: 'i1',
    jobSeekerId: 's1',
    model: 'claude-sonnet-5-5',
    system: '',
    messages: [],
    turns: 0,
    window: Date.now(),
    timeAsked: false,
    hosts: ['x.test'],
    pending: new Map(),
    createAccounts: false,
    submitAllowed: false,
    submitPressed: false,
    batchId: 'b1',
    sources: {
      cv: '',
      profile: [],
      job: 'Teller at Raya',
      today: '2026-12-27',
      coverLetter: false,
      saved: [] as { key?: string; value: string }[],
    },
    said: [],
    resumeUploaded: false,
    listAsked: false,
    startedAt: Date.now(),
    lastAt: Date.now(),
    placeholders: [],
    asked: [],
    fixAsked: false,
    progress: [],
    stepRetry: 0,
    refs: {},
    fills: [],
  };
  (svc as unknown as { sessions: Map<string, unknown> }).sessions.set('i1', s);
  return { svc, create, s, semantic };
}
type Call = [
  {
    tools: { name?: string }[];
    messages: {
      role: string;
      content: {
        type: string;
        text?: string;
        content?: string;
        tool_use_id?: string;
      }[];
    }[];
  },
];
const lastUser = (create: jest.Mock) =>
  (create.mock.calls.at(-1) as unknown as Call)[0].messages
    .filter((m) => m.role === 'user')
    .at(-1)!.content;

describe('v3: search_saved_answers', () => {
  it('is offered with the browser tools; a search is answered by the server and the model goes on with it', async () => {
    const { svc, create, s, semantic } = setup(
      [
        {
          content: [
            { type: 'text', text: 'Checking the salary field.' },
            search('t1', 'What is your expected salary?'),
          ],
        },
        { content: [click('c1')] },
      ],
      [
        {
          key: 'expected monthly salary egp',
          question: 'Expected monthly salary (EGP)',
          value: '30000',
          job: 'Accountant at Raya',
          sim: 0.83,
        },
        {
          key: 'how did you hear about us',
          question: 'How did you hear about us?',
          value: 'LinkedIn',
          job: '',
          sim: 0.12,
        },
      ],
    );
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect(
      (create.mock.calls[0] as unknown as Call)[0].tools.map((t) => t.name),
    ).toContain(SAVED_TOOL.name);
    expect(create).toHaveBeenCalledTimes(2);
    expect(semantic.searchBank).toHaveBeenCalledWith(
      's1',
      'What is your expected salary?',
      5,
    );
    const result = lastUser(create).find((b) => b.type === 'tool_result')!;
    expect(result).toMatchObject({ tool_use_id: 't1' });
    expect(result.content).toContain(
      '1. "Expected monthly salary (EGP)": 30000 (similarity 0.83; asked for Accountant at Raya)',
    );
    expect(result.content).not.toContain('LinkedIn');
    expect(r).toMatchObject({ calls: [{ call_id: 'c1', name: 'left_click' }] }); // only the browser call reaches the extension
    expect(s.sources.saved).toContainEqual({
      key: 'Expected monthly salary (EGP)',
      value: '30000',
    }); // the review backs it as an answer
  });

  it('a search next to browser calls: its result goes back with their results', async () => {
    const { svc, create } = setup(
      [
        { content: [search('t1', 'How did you hear about us?'), click('c1')] },
        { content: [click('c2')] },
      ],
      [],
    );
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect(r).toMatchObject({ calls: [{ call_id: 'c1' }] });
    await svc.turn(P, 'i1', {
      event: 'results',
      results: [{ call_id: 'c1', ok: true, text: 'Clicked' }],
    });
    const back = lastUser(create);
    expect(back.map((b) => b.tool_use_id)).toEqual(['c1', 't1']);
    expect(back[1].content).toContain('"How did you hear about us?": LinkedIn'); // the words found it (the vectors were empty)
  });

  it('an ASK a saved answer surely answers goes back to the model once, not to the seeker', async () => {
    const { svc, create } = setup(
      [ASK('Expected salary per month'), { content: [click('c1')] }],
      [
        {
          key: 'expected monthly salary egp',
          question: 'Expected monthly salary (EGP)',
          value: '30000',
          job: 'Accountant at Raya',
          sim: 0.91,
        },
      ],
    );
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    expect(create).toHaveBeenCalledTimes(2);
    expect(lastUser(create)[0].text).toContain(
      '- "Expected salary per month" (field "Expected salary per month"): saved "Expected monthly salary (EGP)": 30000',
    );
    expect(r).toMatchObject({ calls: [{ call_id: 'c1' }] });
  });

  it('asked only when the bank has nothing for it (or the model asks again after the saved answer)', async () => {
    const none = setup(
      [ASK('Years of SAP experience')],
      [
        {
          key: 'how did you hear about us',
          question: 'How did you hear about us?',
          value: 'LinkedIn',
          job: '',
          sim: 0.1,
        },
      ],
    );
    const r = await none.svc.turn(P, 'i1', { event: 'continue' });
    expect(none.create).toHaveBeenCalledTimes(1);
    expect('outcome' in r && r.outcome).toMatchObject({
      kind: 'ask',
      questions: [{ label: 'Years of SAP experience' }],
    });

    const again = setup(
      [ASK('Expected salary per month'), ASK('Expected salary per month')],
      [
        {
          key: 'expected monthly salary egp',
          question: 'Expected monthly salary (EGP)',
          value: '30000',
          job: '',
          sim: 0.91,
        },
      ],
    );
    const r2 = await again.svc.turn(P, 'i1', { event: 'continue' });
    expect(again.create).toHaveBeenCalledTimes(2);
    expect('outcome' in r2 && r2.outcome).toMatchObject({ kind: 'ask' });
  });
});
