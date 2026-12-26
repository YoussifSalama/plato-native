import { V3SessionService } from './v3-session.service';
import { FieldShotsService } from '../field-shots.service';
import { treeContext } from './field-context';

// A question about a form field says which field it is, and the extension pictures the field while its page is open
// (owner 26 Dec). The model, the database and the batch service are stubs; the session is made by hand.

const P = { jobSeekerId: 'a'.repeat(24), deviceId: 'd1' } as never;
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
]).toString('base64');
const TREE =
  'heading "Work experience" [ref_1]\ntext "Notice period" [ref_3]\nspinbutton "" required [ref_4]\nbutton "Next" [ref_10]';

function setup(replies: string[]) {
  process.env.ANTHROPIC_API_KEY ??= 'test';
  const files = new Map<string, Buffer>();
  const storage = {
    putBuffer: jest.fn((k: string, b: Buffer) =>
      Promise.resolve((files.set(k, b), k)),
    ),
    getObjectBuffer: jest.fn((k: string) => {
      const f = files.get(k);
      return f ? Promise.resolve(f) : Promise.reject(new Error('NoSuchKey'));
    }),
    delete: jest.fn((k: string) => Promise.resolve(void files.delete(k))),
  };
  const batches = {
    setWaiting: jest.fn(() => Promise.resolve(undefined)),
    assertWorking: jest.fn(() =>
      Promise.resolve({ job_id: 'j1', batch_id: 'b1', detail: {} }),
    ),
    submitModeOf: jest.fn(() => Promise.resolve('auto')),
    saveReview: jest.fn(() => Promise.resolve()),
  };
  const prisma = {
    jobSeeker: {
      findUnique: jest.fn(() => Promise.resolve({ extension_settings: {} })),
    },
    job: {
      findUnique: jest.fn(() =>
        Promise.resolve({ url: 'https://x.test/job', apply_url: null }),
      ),
    },
    applySession: {
      upsert: jest.fn(() => Promise.resolve()),
      findUnique: jest.fn(() => Promise.resolve(null)),
      deleteMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
  };
  const svc = new V3SessionService(
    prisma as never,
    batches as never,
    {} as never,
    undefined,
    undefined,
    undefined, // cover-letter files
    new FieldShotsService(storage),
  );
  const create = jest.fn(() =>
    Promise.resolve({
      content: [
        { type: 'text', text: replies.shift() ?? 'BLOCKED out of replies' },
      ],
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
  );
  (svc as unknown as { client: unknown }).client = {
    beta: { messages: { create } },
  };
  const ctx = treeContext(TREE);
  const s = {
    itemId: 'i1',
    jobSeekerId: 'a'.repeat(24),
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
      cv: 'Test Seeker, Cairo',
      profile: [],
      job: 'Engineer',
      today: '2026-12-26',
      coverLetter: true,
      saved: [],
    },
    said: [],
    resumeUploaded: false,
    listAsked: false,
    startedAt: Date.now(),
    lastAt: Date.now(),
    placeholders: [] as {
      step: string;
      label: string;
      value: string;
      shot?: string;
    }[],
    asked: [] as { id: string; answer?: string; shot?: string }[],
    fixAsked: false,
    progress: [] as unknown[],
    stepRetry: 0,
    refs: { ref_4: '' } as Record<string, string>,
    ctx,
    page: 'APPLICATION_FORM',
    // the run typed the placeholder into the unnamed number box on this page
    fills: [
      { ref: 'ref_4', label: '', value: 'Pending', ctx: ctx.ref_4 },
    ] as unknown[],
  };
  (svc as unknown as { sessions: Map<string, unknown> }).sessions.set('i1', s);
  return { svc, s, files, storage };
}

const noEmpty = (o: object) => {
  for (const v of Object.values(o).flat())
    if (typeof v === 'string')
      expect(v.includes('""') || !v.trim()).toBe(false);
};

describe('v3: the question about an unnamed field', () => {
  it('is asked in words with the field picture asked for, never ""', async () => {
    const { svc } = setup([
      'SUBMIT_READY done\n```json\n{"fields":[{"label":"Full name","value":"Test Seeker","source":"cv"}]}\n```',
    ]);
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    if (!('outcome' in r) || r.outcome.kind !== 'ask')
      throw new Error(`expected an ask, got ${JSON.stringify(r)}`);
    const [q] = r.outcome.questions;
    expect(q.label).toBe(
      'What should Plato enter in the unnamed number box right after "Notice period"?',
    );
    expect(q.place).toContain('under "Work experience"');
    expect(q.solo).toBe(true);
    noEmpty(q);
    // the extension pictures ref_4 before it reports the question
    expect(r.shots).toEqual([{ key: q.shot, ref: 'ref_4' }]);
  });

  it('keeps only pictures this run asked for, under the seeker’s own folder; an answer deletes it', async () => {
    const { svc, files, s } = setup([
      'SUBMIT_READY done\n```json\n{"fields":[]}\n```',
      'BLOCKED stop',
    ]);
    const r = await svc.turn(P, 'i1', { event: 'continue' });
    const key = r.shots![0].key;
    const other = 'c'.repeat(24);
    const back = await svc.turn(P, 'i1', {
      event: 'shots',
      shots: [
        { key, image: JPEG },
        { key: other, image: JPEG },
      ],
    });
    expect(back).toMatchObject({ calls: [] }); // no model turn
    expect([...files.keys()]).toEqual([
      `field-shots/${'a'.repeat(24)}/${key}.jpg`,
    ]);
    const id = s.asked[0].id;
    await svc.turn(P, 'i1', {
      event: 'seeker_answer',
      text: '30',
      answers: [{ id, label: 'x', value: '30' }],
    });
    expect(files.size).toBe(0);
  });

  it('break-check: with the old question builder the seeker would read ""', async () => {
    const { placeholderQuestions, suspectFills } = await import('./review');
    const typed = suspectFills(
      [{ ref: 'ref_4', label: '', value: 'Pending' }],
      [],
    );
    expect(typed[0].label).not.toBe(''); // was '' before 26 Dec: `What should Plato enter for ""?`
    expect(
      placeholderQuestions([typed[0].label], [], typed)[0].label,
    ).not.toContain('""');
  });
});
