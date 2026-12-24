jest.mock('../apply-tokens', () => ({ requireApplyTokens: jest.fn() }));
jest.mock('../../usage/usage', () => ({ recordUsage: jest.fn() }));
import { recordUsage } from '../../usage/usage';
import { V3SessionService } from './v3-session.service';
import { buildMap, confirms, planMap, seekerTag, shapeOf, tok, type FormMapData } from './form-map';

// The shared form map (owner 2026-12-24): a confirmed run's form as structure only; another seeker's run on the same job
// fills it by script from their own profile, the model only where the map cannot settle a page, and at the end.

const P = { jobSeekerId: 's2', deviceId: 'd1' } as never;
type Calls = { calls: { call_id: string; name: string; input: Record<string, unknown> }[] };
const FORM = { kind: 'APPLICATION_FORM', url: 'https://x.test/apply/7d3f9a1c2b4e5f60718293a4b5c6d7e8?t=abc', fields: 3 };

// seeker A: whose confirmed run made the map
const A_PROFILE = [
  { key: 'Name', value: 'Youssif Salama' },
  { key: 'First name', value: 'Youssif' },
  { key: 'Last name', value: 'Salama' },
  { key: 'Email', value: 'y.salama@mail.test' },
  { key: 'Phone', value: '+20 100 123 4567' },
  { key: 'Location', value: 'Cairo, Egypt' },
];
// seeker B: the one walking it
const B_PROFILE = [
  { key: 'First name', value: 'Mona' },
  { key: 'Email', value: 'mona@b.test' },
  { key: 'Phone', value: '+20 111 222 3333' },
];
const MAP: FormMapData = {
  host: 'x.test',
  pages: [
    {
      step: 'Contact',
      fields: [
        { role: 'textbox', label: 'First name', required: true, from: 'First name' },
        { role: 'textbox', label: 'Email', required: true, from: 'Email' },
        { role: 'file-input', label: 'Resume', required: true, from: 'resume' },
        { role: 'textbox', label: 'Visa number', required: true, from: 'model' }, // A's branch: B does not see it
      ],
      next: 'Next',
    },
    { step: 'Details', fields: [{ role: 'textbox', label: 'Phone', required: true, from: 'Phone' }] },
  ],
};
const CONTACT = (filled = false, extra = '') =>
  `heading "Contact" [ref_1]\ntextbox "First name" required${filled ? ' value="Mona"' : ''} [ref_2]\ntextbox "Email" required${filled ? ' value="mona@b.test"' : ''} [ref_3]\nfile-input "Resume" required ${filled ? 'file="mona.pdf"' : 'no file'} [ref_4]\n${extra}button "Next" [ref_5]`;
const DETAILS = (filled = false) =>
  `heading "Details" [ref_1]\ntextbox "Phone" required${filled ? ' value="+20 111 222 3333"' : ''} [ref_6]\nbutton "Submit application" [ref_9]`;

const base = () => ({
  itemId: 'i1', jobSeekerId: 's2', jobId: 'j1', model: 'claude-sonnet-5-5', system: '', messages: [] as unknown[], turns: 0, window: Date.now(), timeAsked: false,
  hosts: ['x.test'], pending: new Map(), createAccounts: false, submitAllowed: false, submitPressed: false, batchId: 'b1',
  sources: { cv: 'Mona, Giza', profile: B_PROFILE, job: 'Engineer at Initech', today: '2026-12-24', coverLetter: true, saved: [] },
  said: [] as unknown[], resumeUploaded: false, listAsked: false, startedAt: Date.now(), lastAt: Date.now(),
  placeholders: [] as unknown[], asked: [] as unknown[], fixAsked: false, progress: [] as unknown[], stepRetry: 0, refs: {}, fills: [] as unknown[],
});

function setup(row: Record<string, unknown> | null = { job_id: 'j1', host: MAP.host, pages: MAP.pages, version: 3, confirmed_count: 1, disabled: false, misses: 0 }) {
  process.env.ANTHROPIC_API_KEY ??= 'test';
  const batches = { setWaiting: jest.fn(async () => undefined), assertWorking: jest.fn(() => Promise.resolve({ job_id: 'j1', batch_id: 'b1', detail: {} })), submitModeOf: jest.fn(() => Promise.resolve('auto')) };
  const formMap = {
    findUnique: jest.fn((q: { where: { job_id: string } }) => Promise.resolve(row && q.where.job_id === row.job_id ? row : null)),
    update: jest.fn(() => Promise.resolve({ misses: 1, disabled: false })),
    create: jest.fn(() => Promise.resolve({})),
  };
  const prisma = {
    job: { findUnique: jest.fn(() => Promise.resolve({ url: 'https://x.test/job', apply_url: null })) },
    applySession: { upsert: jest.fn(() => Promise.resolve()), findUnique: jest.fn(() => Promise.resolve(null)), deleteMany: jest.fn(() => Promise.resolve({ count: 0 })) },
    formMap,
  };
  const svc = new V3SessionService(prisma as never, batches as never, {} as never);
  const create = jest.fn(() => Promise.resolve({ content: [{ type: 'text', text: 'BLOCKED handed back' }], usage: { input_tokens: 1, output_tokens: 1 } }));
  (svc as unknown as { client: unknown }).client = { beta: { messages: { create } } };
  const sessions = (svc as unknown as { sessions: Map<string, unknown> }).sessions;
  let s: ReturnType<typeof base> & { map?: unknown } = base();
  (svc as unknown as { open: (p: unknown, i: string, jobId: string) => Promise<unknown> }).open = async (_p, _i, jobId) => {
    const map = await svc.loadMap(jobId);
    s = Object.assign(base(), { jobId }, map && { map });
    sessions.set('i1', s);
    return s;
  };
  const start = () => svc.turn(P, 'i1', { event: 'start', page: { ...FORM, kind: 'JOB_DESCRIPTION' } } as never);
  const step = (r: unknown, tree?: string) =>
    svc.turn(P, 'i1', { event: 'results', page: FORM, results: (r as Calls).calls.map((c) => ({ call_id: c.call_id, ok: true, text: c.name === 'read_page' ? tree : 'done' })) } as never);
  const lastUser = () => {
    const msgs = (create.mock.calls.at(-1) as unknown as [{ messages: { role: string; content: { text?: string }[] }[] }])[0].messages;
    return msgs.filter((m) => m.role === 'user').at(-1)!.content.map((c) => c.text ?? '').join('\n');
  };
  return { svc, create, formMap, start, step, lastUser, s: () => s };
}
const names = (r: unknown) => (r as Calls).calls.map((c) => c.name);

beforeEach(() => (process.env.FORM_MAP_ENABLED = 'true')); // off by default: each test turns it on
afterEach(() => delete process.env.FORM_MAP_ENABLED);

describe('v3: a second seeker on a mapped job', () => {
  it('fills every page by script from their own profile, with no model call until the final list', async () => {
    (recordUsage as jest.Mock).mockClear();
    const { create, start, step, lastUser, s } = setup();
    let r = await start();
    expect(names(r)).toEqual(['read_page']);
    expect(r).toMatchObject({ careful: true }); // every map walk response: the executor refuses a step press on a page without fields
    r = await step(r, CONTACT());
    expect(names(r)).toEqual(['form_input', 'form_input', 'file_upload', 'read_page']);
    expect((r as Calls).calls.map((c) => c.input.value ?? c.input.document_ids)).toEqual(['Mona', 'mona@b.test', ['resume'], undefined]);
    r = await step(r, CONTACT(true));
    expect((r as Calls).calls).toMatchObject([{ name: 'left_click', input: { target: { ref: 'ref_5' } } }]); // the map's Next, nothing else
    expect(r).toMatchObject({ careful: true, submit_allowed: false });
    r = await step(r);
    expect(names(r)).toEqual(['read_page']);
    r = await step(r, DETAILS());
    expect((r as Calls).calls[0]).toMatchObject({ name: 'form_input', input: { value: '+20 111 222 3333' } });
    expect(create).not.toHaveBeenCalled();
    await step(r, DETAILS(true)); // the last page: the model writes the list, the Submit stays its and the seeker's
    expect(create).toHaveBeenCalledTimes(1);
    expect(lastUser()).toContain('Plato filled these pages from what it knows of this form');
    expect(lastUser()).toContain('Email = "mona@b.test" (profile)');
    expect(s().progress).toMatchObject([
      { step: 'Contact', map: true, fields: [{ label: 'First name', source: 'profile' }, { label: 'Email' }, { label: 'Resume', value: 'mona.pdf', source: 'cv' }] },
      { step: 'Details', map: true, fields: [{ label: 'Phone', value: '+20 111 222 3333' }] },
    ]);
    expect(s()).toMatchObject({ resumeUploaded: true, mapRun: { fills: 4 } });
    const rows = (recordUsage as jest.Mock).mock.calls.map((c) => (c as [{ input_tokens: number; meta: Record<string, unknown> }])[0]);
    expect(rows.filter((u) => u.meta.map)).toHaveLength(5);
    expect(rows.filter((u) => u.meta.map).every((u) => u.input_tokens === 0 && u.meta.scripted)).toBe(true);
  });

  it('a brand-new job opened in a new tab comes as `replay` with no saved pages: the map walk starts the same as on `start`', async () => {
    const { create, svc } = setup();
    const r = await svc.turn(P, 'i1', { event: 'replay', page: { ...FORM, kind: 'JOB_DESCRIPTION' } } as never);
    expect(names(r)).toEqual(['read_page']);
    expect(r).toMatchObject({ careful: true });
    expect(create).not.toHaveBeenCalled();
  });

  it('their confirmed run confirms the same version (the branch field they never saw stays), and ends a run of misses', async () => {
    const { svc, create, formMap, start, step } = setup();
    let r = await start();
    for (const tree of [CONTACT(), CONTACT(true), undefined, DETAILS()]) r = await step(r, tree);
    await step(r, DETAILS(true));
    create.mockImplementation(() => Promise.resolve({ content: [{ type: 'text', text: 'CONFIRMED Thanks for applying' }], usage: { input_tokens: 1, output_tokens: 1 } }) as never);
    await svc.turn(P, 'i1', { event: 'check' });
    expect(formMap.create).not.toHaveBeenCalled();
    const data = (formMap.update.mock.calls.at(-1) as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ confirmed_count: { increment: 1 }, misses: 0, map_fills: { increment: 4 }, model_fills: { increment: 0 } });
    expect(data.version).toBeUndefined();
    expect(JSON.stringify(data.pages)).toContain('Visa number');
    expect(JSON.stringify(data).toLowerCase()).not.toMatch(/mona|111 222|https/);
  });

  it.each(['Save and continue', 'Continue', 'Proceed'])('review 3: a Next kept as a marker ("%s") is recorded by its own text, so the run confirms the same version', async (label) => {
    const marked = [{ ...MAP.pages[0], next: tok(label) }, MAP.pages[1]];
    const { svc, create, formMap, start, step } = setup({ job_id: 'j1', host: MAP.host, pages: marked, version: 3, confirmed_count: 1, disabled: false, misses: 0 });
    const contact = (filled = false) => CONTACT(filled).replace('button "Next"', `button "${label}"`);
    let r = await start();
    for (const tree of [contact(), contact(true), undefined, DETAILS()]) r = await step(r, tree);
    await step(r, DETAILS(true));
    expect(create).toHaveBeenCalledTimes(1);
    create.mockImplementation(() => Promise.resolve({ content: [{ type: 'text', text: 'CONFIRMED Thanks' }], usage: { input_tokens: 1, output_tokens: 1 } }) as never);
    await svc.turn(P, 'i1', { event: 'check' });
    const data = (formMap.update.mock.calls.at(-1) as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ confirmed_count: { increment: 1 } });
    expect(data.version).toBeUndefined();
    expect((data.pages as { next?: string }[])[0].next).toBe(label); // another seeker wrote the marker: now the text
  });

  it('not on the form yet: the model starts from the page it read, and no miss is counted', async () => {
    const { create, formMap, start, step, lastUser } = setup();
    create.mockImplementationOnce(() => Promise.resolve({ content: [{ type: 'tool_use', id: 'tu1', name: 'read_page', input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }) as never);
    const r = await step(await start(), 'heading "Engineer at Initech" [ref_1]\nbutton "Apply" [ref_2]');
    expect(create).toHaveBeenCalledTimes(1);
    expect(lastUser()).toContain('Apply to this job: https://x.test/job');
    expect(formMap.update).not.toHaveBeenCalled();
    // the model reaches the form: the walk takes over from the page it read
    const w = await step(r, CONTACT());
    expect(names(w)).toEqual(['form_input', 'form_input', 'file_upload', 'read_page']);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('a page that differs from the map: a miss is counted and the model takes over with the summary', async () => {
    const { create, formMap, start, step, lastUser, s } = setup();
    await step(await start(), CONTACT(false, 'textbox "Passport number" required [ref_7]\n'));
    expect(formMap.update).toHaveBeenCalledWith({ where: { job_id: 'j1' }, data: { mismatches: { increment: 1 }, misses: { increment: 1 } } });
    expect(create).toHaveBeenCalledTimes(1);
    expect(lastUser()).toContain('the form differs from what Plato knew of it ("Passport number" is new on "Contact")');
    expect(s()).toMatchObject({ mapRun: { missed: true } });
  });

  it('one miss per item: a Try again after a mismatch neither walks the map again nor counts a second miss', async () => {
    const { create, formMap, start, step } = setup();
    await step(await start(), CONTACT(false, 'textbox "Passport number" required [ref_7]\n'));
    const r = await start(); // Try again
    expect(r).not.toMatchObject({ calls: [{ name: 'read_page' }] }); // no scripted read: the model starts
    expect(create).toHaveBeenCalledTimes(2); // the model, from the first call
    expect(formMap.update).toHaveBeenCalledTimes(1);
  });

  it('the second miss in a row disables the map', async () => {
    const { formMap, start, step } = setup();
    formMap.update.mockImplementationOnce(() => Promise.resolve({ misses: 2, disabled: false }));
    await step(await start(), CONTACT(false, 'textbox "Passport number" required [ref_7]\n'));
    expect(formMap.update).toHaveBeenLastCalledWith({ where: { job_id: 'j1' }, data: { disabled: true } });
  });

  it('a required field this seeker has no value for: the model, not a miss (the seeker is asked only once the form shows it)', async () => {
    const { create, formMap, start, step, lastUser, s } = setup();
    const r = await start();
    s().sources.profile = B_PROFILE.filter((e) => e.key !== 'Email');
    await step(r, CONTACT());
    expect(create).toHaveBeenCalledTimes(1);
    expect(lastUser()).toContain('the seeker has no "Email"');
    expect(formMap.update).not.toHaveBeenCalled();
  });
});

describe('review 2: the hashes need the server secret', () => {
  afterEach(() => {
    delete process.env.FORM_MAP_SECRET;
    (process.env as Record<string, string>).NODE_ENV = 'test';
  });
  it('markers and the writer tag are HMACs of FORM_MAP_SECRET: another secret, other values', () => {
    process.env.FORM_MAP_SECRET = 'one';
    const a = [tok('Email'), seekerTag('s1')];
    process.env.FORM_MAP_SECRET = 'two';
    expect([tok('Email'), seekerTag('s1')]).not.toEqual(a);
    expect(seekerTag('s1')).not.toContain('s1');
  });
  it('production without FORM_MAP_SECRET: the map is off (fail closed)', async () => {
    const { svc, formMap } = setup();
    (process.env as Record<string, string>).NODE_ENV = 'production';
    expect(await svc.loadMap('j1')).toBeUndefined();
    expect(formMap.findUnique).not.toHaveBeenCalled();
    process.env.FORM_MAP_SECRET = 'set';
    expect(await svc.loadMap('j1')).toBeDefined();
  });
});

describe('v3: which map a run gets', () => {
  it('only its own job, confirmed and not disabled; FORM_MAP_ENABLED=false reads none and the model starts as today', async () => {
    const { svc, formMap, create, start } = setup();
    expect(await svc.loadMap('j1')).toMatchObject({ version: 3, host: 'x.test' });
    expect(await svc.loadMap('j2')).toBeUndefined(); // a different job
    await expect(setup({ job_id: 'j1', host: 'x.test', pages: MAP.pages, version: 1, confirmed_count: 0, disabled: false }).svc.loadMap('j1')).resolves.toBeUndefined();
    await expect(setup({ job_id: 'j1', host: 'x.test', pages: MAP.pages, version: 1, confirmed_count: 4, disabled: true }).svc.loadMap('j1')).resolves.toBeUndefined();
    process.env.FORM_MAP_ENABLED = 'false';
    formMap.findUnique.mockClear();
    const r = await start();
    expect(formMap.findUnique).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1); // the model, from the first call
    expect('outcome' in r).toBe(true);
  });
});

// seeker A's confirmed run, as its session recorded it (the reviewer's probe strings)
const A_RUN = () => [
  {
    at: '', step: 'Contact', url: 'https://jobs.x.test/apply/9f8e7d6c5b4a39281706f5e4d3c2b1a0/1?token=abc',
    fields: [
      { label: 'First name', value: 'Youssif', source: 'cv' as const },
      { label: 'Email', value: 'y.salama@mail.test', source: 'cv' as const },
      { label: 'Mobile', value: '01001234567', source: 'cv' as const },
      { label: 'Resume', value: 'YoussifSalama_CV.pdf', source: 'cv' as const },
      { label: 'How did you hear about us?', value: 'LinkedIn', source: 'guess' as const },
    ],
    shape: shapeOf(
      [
        'heading "Contact" [ref_1]',
        'heading "Hi Youssif" [ref_9]',
        'textbox "First name" required value="Youssif" [ref_2]',
        'textbox "Email" required value="y.salama@mail.test" [ref_3]',
        'textbox "Mobile" value="01001234567" [ref_8]',
        'combobox "Resume" required value="YoussifSalama_CV.pdf" options: YoussifSalama_CV.pdf | YSalama-2026.pdf | Upload new [ref_4]',
        'combobox "Address" options: Use address 12 Nile St, Giza | Enter a new one [ref_6]',
        'combobox "How did you hear about us?" value="LinkedIn" options: LinkedIn | Friend | Website [ref_7]',
        'textbox "Can you work from Cairo" value="Yes" [ref_10]',
        'button "Next" [ref_5]',
      ].join('\n'),
      'Next',
    ),
  },
  {
    at: '', step: 'Documents', url: 'https://jobs.x.test/apply/9f8e7d6c5b4a39281706f5e4d3c2b1a0/2?token=abc',
    fields: [],
    shape: shapeOf('heading "Documents" [ref_1]\nbutton "Replace YoussifSalama.pdf" [ref_2]\nbutton "Continue" [ref_3]', 'Continue'),
  },
  {
    at: '', step: 'Account', url: 'https://jobs.x.test/apply/9f8e7d6c5b4a39281706f5e4d3c2b1a0/3?token=abc',
    fields: [],
    shape: shapeOf('heading "Account" [ref_1]\ntextbox "Replace YoussifSalama.pdf" [ref_2]\nbutton "Next" [ref_3]', 'Next'),
  },
];
const PROBE = ['youssif', 'salama', 'ysalama', 'mail.test', 'nile', 'giza', 'linkedin', 'friend', 'cairo', '1001234567', 'https', 'apply', '9f8e7d6c', 'token', 'abc'];

describe('form map: what a confirmed run leaves (review 1 privacy)', () => {
  it('none of the probe strings: identity, file names, an account address, a URL; other texts only as markers', () => {
    const map = buildMap(A_RUN(), A_PROFILE)!;
    const json = JSON.stringify(map).toLowerCase();
    for (const v of PROBE) expect(json).not.toContain(v);
    expect(map.host).toBe('jobs.x.test');
    expect(map.pages.map((p) => [p.step, p.next])).toEqual([[tok('Contact'), tok('Next')], [tok('Documents'), tok('Continue')]]); // a label "Replace YoussifSalama.pdf" ends it; titles and Next only as markers
    const [first, email, mobile, resume, address, heard, cairo] = map.pages[0].fields;
    expect(first).toEqual({ role: 'textbox', label: tok('First name'), required: true, from: 'First name' });
    expect(email).toMatchObject({ label: tok('Email'), from: 'Email' });
    expect(mobile).toMatchObject({ from: 'model' }); // a phone typed in another format: no PROFILE line holds it
    expect(resume).toMatchObject({ options: 'seeker-specific' }); // "YoussifSalama_CV.pdf", "YSalama-2026.pdf"
    expect(address.options).toEqual([tok('Use address 12 Nile St, Giza'), tok('Enter a new one')]); // site data we do not know: a marker
    expect(heard).toMatchObject({ options: [tok('LinkedIn'), tok('Friend'), tok('Website')], from: 'model' }); // what A picked is no identity
    expect(cairo.label).toBe(tok('Can you work from Cairo')); // their city in a label does not end the map
  });

  it('identity in any writing is personal; what one seeker picked, or their city, is not', () => {
    const p = (t: string) => buildMap([{ ...A_RUN()[0], shape: shapeOf(`heading "Contact" [ref_1]\ncombobox "X" options: ${t} [ref_2]`) }], A_PROFILE)!.pages[0].fields[0].options;
    for (const t of ['YoussifSalama_CV.pdf', 'YSalama-2026.pdf', 'SalamaY', 'CV_final_v2.pdf', 'resume (3).docx', 'y.salama@mail.test', 'www.site.test/u', '+20 100 123 4567', '123456789'])
      expect(p(t)).toBe('seeker-specific');
    for (const t of ['LinkedIn', 'Cairo', 'Egypt', 'Yes']) expect(p(t)).toEqual([tok(t)]);
  });

  it('a marker becomes the text only when another seeker\'s confirmed run shows the same text', () => {
    const first = buildMap(A_RUN(), A_PROFILE)!;
    const again = buildMap(A_RUN(), A_PROFILE, { map: first, promote: false })!; // the same seeker again
    expect(again.pages[0].fields[0].label).toBe(tok('First name'));
    const other = buildMap(A_RUN(), A_PROFILE, { map: first, promote: true })!;
    expect(other.pages[0].fields[0].label).toBe('First name');
    expect([other.pages[0].step, other.pages[0].next]).toEqual(['Contact', 'Next']); // the title and the Next too
    expect(other.pages[0].fields[4].options).toEqual(['Use address 12 Nile St, Giza', 'Enter a new one']); // in a test both runs show it
    const elsewhere = buildMap([{ ...A_RUN()[0], shape: shapeOf('heading "Contact" [ref_1]\ncombobox "Address" options: Use address 3 Sea Rd, Alex | Enter a new one [ref_6]') }], A_PROFILE, { map: first, promote: true })!;
    expect(elsewhere.pages[0].fields[0].options).toEqual([tok('Use address 3 Sea Rd, Alex'), 'Enter a new one']); // another seeker's own address stays a marker
    expect(confirms(first, other)).toBe(true);
  });

  it('review 2: a value source is a PROFILE key only when the label is that key (A\'s name typed in "Company name" is no source)', () => {
    const run = [{ ...A_RUN()[0], fields: [{ label: 'Company name', value: 'Youssif Salama', source: 'cv' as const }], shape: shapeOf('heading "Contact" [ref_1]\ntextbox "Company name" [ref_2]\ntextbox "Full name" [ref_3]') }];
    run[0].fields.push({ label: 'Full name', value: 'Youssif Salama', source: 'cv' as const });
    expect(buildMap(run, A_PROFILE)!.pages[0].fields.map((f) => f.from)).toEqual(['model', 'Name']);
  });

  it('a title holding the seeker data, a heading without the title, or a send-like press ends the map there', () => {
    const run = A_RUN().slice(0, 2);
    run[1].shape = shapeOf('heading "Documents" [ref_1]\ntextbox "City" required [ref_2]\nbutton "Submit application" [ref_3]', 'Submit application');
    expect(buildMap(run, A_PROFILE)!.pages.map((p) => [p.step, p.next])).toEqual([[tok('Contact'), tok('Next')], [tok('Documents'), undefined]]);
    run[1].shape = shapeOf('heading "Where you live, Youssif" [ref_1]\ntextbox "City" [ref_2]\nbutton "Next" [ref_3]', 'Next');
    run[1].step = 'Where you live, Youssif';
    expect(buildMap(run, A_PROFILE)!.pages).toHaveLength(1);
    run[0].shape = shapeOf('heading "Your details" [ref_1]\ntextbox "First name" [ref_2]', 'Next');
    expect(buildMap(run, A_PROFILE)).toBeNull();
  });

  it('confirms(): a list kept as seeker-specific equals any list', () => {
    const a: FormMapData = { host: 'h', pages: [{ step: 'S', fields: [{ role: 'combobox', label: 'CV', options: 'seeker-specific' }] }] };
    const b: FormMapData = { host: 'h', pages: [{ step: 'S', fields: [{ role: 'combobox', label: tok('CV'), options: [tok('Upload new')] }] }] };
    expect(confirms(a, b) && confirms(b, a)).toBe(true);
  });
});

describe('v3: a confirmed run writes the map; nothing else does', () => {
  const ended = async (answer: string, row: Record<string, unknown> | null) => {
    const t = setup(row);
    const s = Object.assign(base(), { progress: A_RUN(), sources: { ...base().sources, profile: A_PROFILE } });
    (t.svc as unknown as { sessions: Map<string, unknown> }).sessions.set('i1', s);
    t.create.mockImplementation(() => Promise.resolve({ content: [{ type: 'text', text: answer }], usage: { input_tokens: 1, output_tokens: 1 } }) as never);
    await t.svc.turn(P, 'i1', { event: 'check' });
    return t.formMap;
  };
  it('the first confirmed run creates it, confirmed once, by this seeker', async () => {
    const fm = await ended('CONFIRMED Thank you for applying', null);
    expect(fm.create).toHaveBeenCalledWith({ data: expect.objectContaining({ job_id: 'j1', host: 'jobs.x.test', confirmed_count: 1, confirmations: 1, by: expect.stringMatching(/^[0-9a-f]{16}$/) }) });
    const json = JSON.stringify(fm.create.mock.calls).toLowerCase();
    for (const v of PROBE) expect(json).not.toContain(v);
  });
  it('REFUSED, VERIFY or UNCONFIRMED: never written', async () => {
    for (const a of ['REFUSED The form has errors', 'VERIFY_EMAIL a code was sent', 'UNCONFIRMED a blank page']) {
      const fm = await ended(a, null);
      expect(fm.create).not.toHaveBeenCalled();
      expect(fm.update).not.toHaveBeenCalled();
    }
  });
  it('the same form confirms the map; a different one becomes the next version, trusted again (not disabled, no misses)', async () => {
    const built = buildMap(A_RUN(), A_PROFILE)!;
    const row = { job_id: 'j1', host: built.host, pages: built.pages, version: 2, confirmed_count: 1, disabled: false, by: 'someone-else' };
    let fm = await ended('CONFIRMED ok', row);
    const same = (fm.update.mock.calls.at(-1) as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(same).toMatchObject({ confirmed_count: { increment: 1 }, confirmations: { increment: 1 } });
    expect(JSON.stringify(same.pages)).toContain('"First name"'); // another seeker showed the same text
    fm = await ended('CONFIRMED ok', { ...row, disabled: true, pages: [{ ...built.pages[0], step: 'Contact details' }, built.pages[1]] });
    expect(fm.update).toHaveBeenCalledWith({ where: { job_id: 'j1' }, data: expect.objectContaining({ version: { increment: 1 }, confirmed_count: 1, disabled: false, misses: 0 }) });
  });
});

describe('form map: planMap checks the page before any fill', () => {
  const plan = (tree: string, map = MAP) => planMap(tree, 'https://x.test/a', map, 0, B_PROFILE);
  const withField = (f: FormMapData['pages'][number]['fields'][number]) => ({ ...MAP, pages: [{ ...MAP.pages[0], fields: [...MAP.pages[0].fields, f] }] });
  it('a field of another type, or options that changed: a mismatch', () => {
    expect(plan(CONTACT().replace('textbox "Email"', 'combobox "Email"'))).toMatchObject({ kind: 'mismatch' });
    expect(plan(CONTACT(false, 'combobox "Country" options: Egypt | Saudi Arabia [ref_8]\n'), withField({ role: 'combobox', label: 'Country', options: ['Egypt', 'UAE'] }))).toMatchObject({ kind: 'mismatch', why: 'the options of "Country" changed' });
  });
  it('options kept as seeker-specific, a marker, or an error on the page: the model', () => {
    expect(plan(CONTACT(false, 'combobox "Saved CV" options: mona.pdf [ref_8]\n'), withField({ role: 'combobox', label: 'Saved CV', options: 'seeker-specific' }))).toMatchObject({ kind: 'model' });
    expect(plan(CONTACT(false, 'textbox "Nickname" [ref_8]\n'), withField({ role: 'textbox', label: tok('Nickname') }))).toMatchObject({ kind: 'model', why: '"Nickname" is not confirmed by a second seeker yet' });
    expect(plan(CONTACT().replace('[ref_3]', 'error="Enter an email" [ref_3]'))).toMatchObject({ kind: 'model' });
  });
  it('an empty input the seeker before left empty: the model, unless one PROFILE line names it (then filled); an unchecked choice: the model', () => {
    expect(plan(CONTACT(true, 'textbox "LinkedIn profile" [ref_8]\n'), withField({ role: 'textbox', label: 'LinkedIn profile' }))).toMatchObject({ kind: 'model', why: '"LinkedIn profile" is empty and no PROFILE line names it' });
    expect(plan(CONTACT(true, 'textbox "Phone number" [ref_8]\n'), withField({ role: 'textbox', label: 'Phone number' }))).toEqual({ kind: 'fill', items: [{ ref: 'ref_8', label: 'Phone number', value: '+20 111 222 3333' }], uploads: [] });
    expect(plan(CONTACT(true, 'checkbox "Send me job news" unchecked [ref_8]\n'), withField({ role: 'checkbox', label: 'Send me job news' }))).toMatchObject({ kind: 'model' });
    expect(plan(CONTACT(true, 'textbox "Website" value="x.test" [ref_8]\n'), withField({ role: 'textbox', label: 'Website' }))).toMatchObject({ kind: 'move' }); // filled by the site: left alone
  });
  it('review 2: a label that only CONTAINS a PROFILE key is the model; only the key itself or a fixed alias fills', () => {
    const profile = [...B_PROFILE, { key: 'Name', value: 'Mona Ali' }, { key: 'Location', value: 'Giza, Egypt' }];
    const one = (label: string) => planMap(CONTACT(true, `textbox "${label}" [ref_8]\n`), 'https://x.test/a', withField({ role: 'textbox', label }), 0, profile);
    for (const label of ['Middle name', 'Company name', 'Emergency contact name', 'Phone extension', 'Preferred work location', 'Manager email'])
      expect(one(label)).toMatchObject({ kind: 'model' });
    for (const [label, value] of [['Phone', '+20 111 222 3333'], ['Phone number', '+20 111 222 3333'], ['Mobile number', '+20 111 222 3333'], ['Email address', 'mona@b.test'], ['Full name', 'Mona Ali'], ['Location', 'Giza, Egypt']])
      expect(one(label)).toEqual({ kind: 'fill', items: [{ ref: 'ref_8', label, value }], uploads: [] });
    expect(one('LinkedIn URL')).toMatchObject({ kind: 'model' }); // no LinkedIn line
    expect(planMap(CONTACT(true, 'textbox "LinkedIn URL" [ref_8]\n'), 'https://x.test/a', withField({ role: 'textbox', label: 'LinkedIn URL' }), 0, [...profile, { key: 'LinkedIn', value: 'https://linkedin.test/in/mona' }])).toMatchObject({ kind: 'fill' });
  });
  it('review 3: a real label that starts with # is a text, not a marker', () => {
    expect(tok('# of years of experience')).toMatch(/^#[0-9a-f]{16}$/);
    const map = withField({ role: 'textbox', label: '# of years of experience' });
    expect(plan(CONTACT(true, 'textbox "# of years of experience" value="5" [ref_8]\n'), map)).toMatchObject({ kind: 'move' });
    const built = buildMap([{ ...A_RUN()[0], fields: [], shape: shapeOf('heading "Contact" [ref_1]\ntextbox "# of years of experience" [ref_2]') }], A_PROFILE)!;
    expect(built.pages[0].fields[0].label).toBe(tok('# of years of experience'));
  });
  it('a map page whose title and Next are markers is still found and pressed by their hash', () => {
    const marked = { ...MAP, pages: [{ ...MAP.pages[0], step: tok('Contact'), next: tok('Next') }, MAP.pages[1]] };
    expect(planMap(CONTACT(true), 'https://x.test/a', marked, 0, B_PROFILE)).toMatchObject({ kind: 'move', ref: 'ref_5' });
    expect(planMap(CONTACT(true).replace('heading "Contact"', 'heading "Contact us"'), 'https://x.test/a', marked, 0, B_PROFILE)).toMatchObject({ kind: 'mismatch' });
  });
  it('another site: a mismatch; the map never presses anything but its own Next', () => {
    expect(planMap(CONTACT(), 'https://evil.test/a', MAP, 0, B_PROFILE)).toMatchObject({ kind: 'mismatch' });
    expect(plan(CONTACT(true).replace('button "Next"', 'button "Submit"'))).toMatchObject({ kind: 'model' });
    expect(plan(CONTACT(true).replace('button "Next"', 'button "Continue"'))).toMatchObject({ kind: 'mismatch' });
  });
});

describe('v3: the model run records each page shape at its STEP note', () => {
  const run = async (submitAllowed = false) => {
    const t = setup(null);
    const s = Object.assign(base(), { submitAllowed, pending: new Map([['tu0', { call_id: 'tu0', name: 'read_page', input: {} }]]) });
    (t.svc as unknown as { sessions: Map<string, unknown> }).sessions.set('i1', s);
    const list = JSON.stringify({ fields: [{ label: 'First name', value: 'Mona', source: 'cv' }] });
    t.create.mockImplementation(
      () =>
        Promise.resolve({
          content: [
            { type: 'text', text: `STEP Contact\n\`\`\`json\n${list}\n\`\`\`` },
            { type: 'tool_use', id: 'tu1', name: 'left_click', input: { target: { type: 'ref', ref: 'ref_5' } } },
          ],
          usage: { input_tokens: 1, output_tokens: 1 },
        }) as never,
    );
    await t.svc.turn(P, 'i1', { event: 'results', page: FORM, results: [{ call_id: 'tu0', ok: true, text: CONTACT(true) }] } as never);
    return s as unknown as { progress: { shape?: unknown }[]; tree?: string };
  };
  it('its inputs (no values) and the press that left it', async () => {
    const s = await run();
    expect(s.progress[0].shape).toEqual({
      headings: ['Contact'],
      inputs: [
        { role: 'textbox', name: 'First name', required: true },
        { role: 'textbox', name: 'Email', required: true },
        { role: 'file-input', name: 'Resume', required: true },
      ],
      next: 'Next',
    });
  });
  it('once Submit is allowed, the press is never kept as a Next (an approved final "Continue" may send)', async () => {
    const s = await run(true);
    expect(s.progress[0].shape).toMatchObject({ headings: ['Contact'] });
    expect((s.progress[0].shape as { next?: string }).next).toBeUndefined();
  });
  it('FORM_MAP_ENABLED=false: nothing extra is kept', async () => {
    process.env.FORM_MAP_ENABLED = 'false';
    const s = await run();
    expect(s.progress[0].shape).toBeUndefined();
    expect(s.tree).toBeUndefined();
  });
});
