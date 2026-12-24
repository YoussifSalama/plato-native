// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ApiItem, ItemState, SearchJob } from '../src/core/types';
import { createBatchRunner, MAX_BATCH_JOBS, type BatchRun, type Row } from '../src/core/batch-runner';
import { render, type Actions, type PanelState } from '../src/panel/view';
import { groupsOf, questionKey } from '../src/panel/batch-view';
import { createRegistry } from '../src/providers/registry';
import { DEFINITIONS } from '../src/providers/definitions';
import type { ProviderDefinition } from '../src/providers/types';

const adapter = async () => ({ prepare: async () => ({ kind: 'ready' as const }), inspectOutcome: async () => ({ kind: 'unknown' as const }) });
const fx: ProviderDefinition = { id: 'fx', label: 'Fx', hosts: ['fx.test'], policy: 'FILL_ONLY', urlPatterns: ['https://fx.test/*'], capabilities: { fillForms: true, detectsOutcome: true, accountRequired: false, externalRedirects: false }, classify: () => ({ provider: 'fx', page: 'apply-form', applyVia: 'internal-form' }), adapter };
// the shipped definitions are enabled; these view tests exercise the blocked paths, so switch them off
const registry = createRegistry([...DEFINITIONS.map((d) => ({ ...d, policy: 'BLOCKED' as const, adapter: undefined })), fx]);

const item = (state: ItemState, over: Partial<ApiItem> = {}): ApiItem => ({ id: 'i' + state, batch_id: 'b', provider: 'fx', state, attempt_id: 'a', seq: 1, lease_expires_at: null, detail: null, verify_reason: null, job: { title: 'Engineer', company: 'Acme', url: 'https://fx.test/1' }, ...over, job_id: `j-${over.id ?? 'i' + state}` });
const job = (i: number, over: Partial<SearchJob> = {}): SearchJob => ({ id: `j${i}`, title: `Job ${i}`, company: 'Acme', location: 'Cairo', source: 'LEVER', match: 90, applyable: true, ...over });
type Mocked = Actions & { jobs: Record<string, ReturnType<typeof vi.fn>>; batch: Record<string, ReturnType<typeof vi.fn>> } & Record<string, unknown>;
const actions = (): Mocked => {
  const fns = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, vi.fn()]));
  return { ...fns(['pair', 'unlink', 'refresh', 'view', 'menu', 'toggleLog', 'chat', 'answer']), jobs: fns(['pickSearch', 'picker', 'filter', 'more', 'toggle', 'selectVisible', 'site', 'dropItem', 'sheet', 'resumeMode', 'submitMode', 'start']), batch: fns(['pause', 'cancelJob', 'release', 'resume', 'answerJob', 'retry', 'submitNow', 'fixReview', 'checkPage', 'attest', 'notSure', 'notSubmitted', 'resumeChoice', 'watch', 'ticket', 'retryFailed', 'ask', 'answerGroup', 'skipMany']) } as unknown as Mocked;
};
const base = (): PanelState => ({ status: 'ready', toasts: [], items: [], sessions: {}, progress: {}, cards: {}, pendingOutbox: 0, policy: { fx: 'FILL_ONLY' }, view: 'jobs', jobs: { searches: [], pickerOpen: false, jobs: [], jobsTotal: 0, known: {}, loading: false, q: '', sort: 'best', remote: false, fromPlato: false, picked: [], resumeMode: 'profile', submitMode: 'review' }, run: null, rows: [] });
const draw = (s: Partial<PanelState>, a = actions()) => {
  const root = document.createElement('main');
  render(document, root, { ...base(), ...s }, a, registry);
  return { root, a, buttons: [...root.querySelectorAll('button')].filter((b) => !b.closest('header')).map((b) => b.textContent!.trim()) };
};
// a batch view state from a runner, so the rows are what production computes
const batch = (items: ApiItem[], sessions: PanelState['sessions'] = {}, o: { outcomes?: [string, 'submitted' | 'failed' | 'skipped' | 'cancelled', string][]; autoSubmit?: boolean; finish?: boolean } = {}) => {
  const r = createBatchRunner({ get: async () => null, set: async () => undefined });
  r.start(items.map((i) => ({ itemId: i.id, meta: { jobId: i.job_id, title: i.job?.title ?? 'Job', company: i.job?.company ?? '', provider: i.provider } })), 'Frontend', o.autoSubmit ?? true);
  for (const [id, kind, note] of o.outcomes ?? []) r.record(id, kind, note);
  const live = { sessions, tabsAlive: new Set<string>() };
  const rows: Row[] = o.finish ? r.settle(items.filter((i) => !o.outcomes?.some((x) => x[0] === i.id)), live) : r.rows(items, live);
  return { view: 'batch' as const, run: r.current() as BatchRun, rows, sessions };
};

describe('panel view', () => {
  it('unpaired: asks for the code and calls pair with what was typed', () => {
    const { root, a } = draw({ status: 'unpaired' });
    // a pasted code fills every box, whatever its spacing or case
    const first = root.querySelector('#code-0') as HTMLInputElement;
    const paste = new Event('paste', { cancelable: true }) as Event & { clipboardData: unknown };
    paste.clipboardData = { getData: () => ' abcd-efgh ' };
    first.dispatchEvent(paste);
    expect(Array.from(root.querySelectorAll<HTMLInputElement>('.box'), (b) => b.value).join('')).toBe('ABCDEFGH');
    (root.querySelector('#link') as HTMLButtonElement).click();
    expect(a.pair).toHaveBeenCalledWith('ABCD-EFGH', expect.any(String));
  });

  it('renders listing text as text, never as HTML (queued jobs, search jobs, batch rows)', () => {
    const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';
    const queued = draw({ items: [item('PENDING', { job: { title: evil, company: evil, url: 'https://fx.test/1' } })] });
    const search = draw({ jobs: { ...base().jobs, searches: [{ id: 's', title: evil, locations: [], remote: null, job_count: 1, featured: false, created_at: '2026-10-01' }], searchId: 's', jobs: [job(1, { title: evil, company: evil })] } });
    const rows = draw(batch([item('FILLING', { job: { title: evil, company: evil, url: 'https://fx.test/1' } })], { iFILLING: { step: 'review' } }));
    for (const { root } of [queued, search, rows]) {
      expect(root.querySelector('img')).toBeNull();
      expect(root.querySelector('script')).toBeNull();
      expect(root.textContent).toContain(evil);
    }
  });

  it('a blocked or unknown-policy provider cannot be picked and says why', () => {
    const blocked = draw({ items: [item('PENDING', { provider: 'workable' })], policy: { workable: 'FILL_ONLY' } });
    expect(blocked.root.querySelector('.job')!.getAttribute('aria-disabled')).toBe('true');
    expect(blocked.root.textContent).toContain('not enabled');
    const unknown = draw({ items: [item('PENDING')], policy: undefined });
    expect(unknown.root.querySelector('.job')!.getAttribute('aria-disabled')).toBe('true');
    expect(unknown.root.textContent).toContain('Cannot reach Plato');
    const server = draw({ items: [item('PENDING')], policy: { fx: 'BLOCKED' } });
    expect(server.root.querySelector('.job')!.getAttribute('aria-disabled')).toBe('true');
  });

  it('an enabled provider with an adapter can be picked; the pick goes through the toggle action', () => {
    const { root, a } = draw({ items: [item('PENDING')] });
    const row = root.querySelector('.job') as HTMLElement;
    expect(row.getAttribute('aria-disabled')).toBe('false');
    row.click();
    expect(a.jobs.toggle).toHaveBeenCalledWith('item:iPENDING');
  });

  it('tells the person when no site is enabled at all', () => {
    const reg = createRegistry(DEFINITIONS);
    const root = document.createElement('main');
    render(document, root, { ...base(), policy: {} }, actions(), reg);
    expect(root.textContent).toContain('No sites are enabled yet');
  });

  it('the dock shows the count against the cap; Review batch needs a pick; a full batch says so', () => {
    const none = draw({});
    expect(none.root.querySelector('#picked')!.textContent).toBe(`0 / ${MAX_BATCH_JOBS}`);
    expect((none.root.querySelector('#review') as HTMLButtonElement).disabled).toBe(true);
    const picked = Array.from({ length: MAX_BATCH_JOBS }, (_, i) => `job:j${i}` as const);
    const full = draw({ jobs: { ...base().jobs, picked } });
    expect(full.root.querySelector('#picked')!.textContent).toBe(`${MAX_BATCH_JOBS} / ${MAX_BATCH_JOBS}`);
    expect(full.root.textContent).toContain('the most for one round');
    expect(full.root.querySelectorAll('.cap i.on').length).toBe(MAX_BATCH_JOBS);
    (full.root.querySelector('#review') as HTMLButtonElement).click();
    expect(full.a.jobs.sheet).toHaveBeenCalledWith(true);
  });

  it('the list and the sheet show the company logo, else its icon, else initials', () => {
    const logo = job(1, { logo: 'https://cdn.test/logo.png' });
    const icon = job(2, { icon: 'https://cdn.test/icon.png' });
    const jobs = { ...base().jobs, searches: [{ id: 's1', title: 'Dev', locations: [], job_count: 3, created_at: '2026-12-24T00:00:00Z' }] as unknown as PanelState['jobs']['searches'], searchId: 's1', jobs: [logo, icon, job(3)], jobsTotal: 3, known: { j1: logo, j2: icon, j3: job(3) }, picked: ['job:j1', 'job:j2', 'job:j3'] as PanelState['jobs']['picked'] };
    const tiles = (root: HTMLElement, sel: string) => [...root.querySelectorAll(sel)].map((e) => e.querySelector('img')?.getAttribute('src') ?? e.textContent);
    const want = ['https://cdn.test/logo.png', 'https://cdn.test/icon.png', 'AC'];
    expect(tiles(draw({ jobs }).root, '.job .av')).toEqual(want);
    expect(tiles(draw({ jobs, sheet: true }).root, '.mini .av')).toEqual(want);
  });

  it('the sheet lists the picked jobs with a remove control, states the rules, and Start is the only control that starts', () => {
    const jobs = { ...base().jobs, known: { j1: job(1), j2: job(2) }, picked: ['job:j1', 'job:j2', 'item:iPENDING'] as PanelState['jobs']['picked'] };
    const { root, a, buttons } = draw({ items: [item('PENDING')], jobs, sheet: true, settings: { autoSubmit: true, coverLetter: true, speed: 'smart', customMessage: '', tabs: 4, resume: null, resumeMode: 'profile' }, autoSubmitPreview: true });
    const t = root.textContent!;
    expect(t).toContain('Apply to these jobs?');
    expect(t).toContain(`3`);
    expect(t).toContain('One round at a time');
    expect(t).toContain('another round when this one finishes');
    expect(t).toContain('up to 3 open tabs at once');
    expect(root.querySelectorAll('.mini').length).toBe(3);
    (root.querySelector('.mini .ibtn') as HTMLButtonElement).click();
    expect(a.jobs.toggle).toHaveBeenCalledWith('job:j1');
    (root.querySelector('#start-batch') as HTMLButtonElement).click();
    expect(a.jobs.start).toHaveBeenCalled();
    expect(buttons.filter((b) => /^(start|apply to \d)/i.test(b))).toEqual(['Apply to 3 jobs']);
  });

  it('a job tried before shows how it ended and how many rounds it was in; one Plato is on now says so', () => {
    const search = { id: 's', title: 'Frontend', locations: [], remote: null, job_count: 2, featured: false, created_at: '2026-10-01' };
    const failed = job(1, { outcome: 'failed', tries: 2 });
    const busy = job(2, { outcome: 'in_progress', tries: 1, applyable: false });
    const list = draw({ jobs: { ...base().jobs, searches: [search], searchId: 's', jobs: [failed, busy], jobsTotal: 2 } });
    const row = list.root.querySelector('.job[data-key="job:j1"]')!;
    expect(row.getAttribute('aria-disabled')).toBe('false');
    expect(row.textContent).toContain('Failed');
    expect(row.textContent).toContain('Tried 2×');
    (row as HTMLElement).click();
    expect(list.a.jobs.toggle).toHaveBeenCalledWith('job:j1');
    const on = list.root.querySelector('.job[data-key="job:j2"]')!;
    expect(on.getAttribute('aria-disabled')).toBe('true');
    expect(on.textContent).toContain('Plato is applying to it now.');
  });

  it('a running batch locks the jobs view: rows are disabled, the dock shows progress, the nav badge counts', () => {
    const b = batch([item('FILLING'), item('PENDING', { id: 'i2' })], { iFILLING: { step: 'review' } });
    const { root } = draw({ ...b, view: 'jobs', items: [item('FILLING'), item('PENDING', { id: 'i2' }), item('PENDING', { id: 'i3' })] });
    expect(root.textContent).toContain('Plato is applying');
    expect(root.querySelector('.job')!.getAttribute('aria-disabled')).toBe('true'); // i3, queued earlier, waits
    expect(root.querySelector('.dock')!.textContent).toContain('when this round finishes');
    expect(root.querySelector('#tab-batch')!.textContent).toBe('Applying0/2');
  });

  it('batch view: the inline answer goes to that job; VERIFY offers only the person’s answers; Release for an interrupted job', () => {
    const items = [item('NEEDS_USER', { id: 'n' }), item('VERIFY', { id: 'v' }), item('REVIEW', { id: 'i' })];
    const b = batch(items, { n: { step: 'needs-user', message: 'questions', detail: 'Expected salary?' } }, { finish: true });
    const { root, a } = draw({ ...b, items });
    // an older engine gives only words: they become one free-answer question in the same form
    const box = root.querySelector('#ask-n-answer') as HTMLTextAreaElement;
    expect(root.querySelector('#answer-n')).toBeNull(); // no bare text box any more
    box.value = '  60k  ';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    (root.querySelector('#ask-send-n') as HTMLButtonElement).click();
    expect(a.batch.answerJob).toHaveBeenCalledWith(expect.objectContaining({ id: 'n' }), 'Expected salary? → 60k', [{ id: 'answer', label: 'Expected salary?', value: '60k' }]);
    const verify = root.querySelector('[data-item="v"]')!;
    expect([...verify.querySelectorAll('button')].map((x) => x.textContent!.trim())).toEqual(['It was sent', 'It was not', 'Check the page']);
    (verify.querySelector('button:nth-child(2)') as HTMLButtonElement).click();
    expect(a.batch.notSubmitted).toHaveBeenCalledWith(expect.objectContaining({ id: 'v' }));
    const interrupted = root.querySelector('[data-item="i"]')!;
    expect(interrupted.textContent).toContain('has not been sent');
    expect([...interrupted.querySelectorAll('button')].map((x) => x.textContent!.trim())).toEqual(['Pick it up', 'Let it go']);
  });

  it('batch view: a human check asks the person to do it on the page and continue; an armed job with auto-submit off asks THEM to press Submit', () => {
    const items = [item('NEEDS_USER', { id: 'c' }), item('AWAITING_SUBMIT', { id: 'a' })];
    const b = batch(items, { c: { step: 'needs-user', message: 'questions', detail: 'The site asks for a human check (captcha). Solve it on the page, then press Try again.' }, a: { step: 'armed' } }, { autoSubmit: false, finish: true });
    const { root, a } = draw({ ...b, items });
    (root.querySelector('#continue-c') as HTMLButtonElement).click();
    expect(a.batch.retry).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }));
    const armed = root.querySelector('[data-item="a"]')!;
    expect(armed.textContent).toContain('Press Submit on the job page yourself');
    expect([...armed.querySelectorAll('button')].map((x) => x.textContent!.trim())).toEqual(['Submit for me', 'Go to that tab', 'Check the page', 'I submitted it', 'I am not sure']);
  });

  it('batch view: while Plato itself is submitting a job, its card offers no Submit buttons that would do nothing', () => {
    const items = [item('AWAITING_SUBMIT', { id: 'a' })];
    const b = batch(items, { a: { step: 'armed' } }, { autoSubmit: false, finish: true });
    const { root } = draw({ ...b, items, inMotion: ['a'] });
    const card = root.querySelector('[data-item="a"]')!;
    expect(card.textContent).toContain('Plato is submitting this application now.');
    expect([...card.querySelectorAll('button')].map((x) => x.textContent!.trim())).toEqual(['Watch']);
  });

  it('the sheet asks how to submit: the saved choice is preselected, a press saves the other, the line says what it means', () => {
    const jobs = { ...base().jobs, known: { j1: job(1) }, picked: ['job:j1'] as PanelState['jobs']['picked'] };
    const review = draw({ jobs, sheet: true, autoSubmitPreview: true });
    const mode = review.root.querySelector('#submit-mode')!;
    expect([...mode.querySelectorAll('button')].map((b) => [b.textContent, b.getAttribute('aria-checked')])).toEqual([['Apply for me', 'false'], ['Check with me before each Submit', 'true']]);
    expect(review.root.textContent).toContain('Each job stops before Submit');
    (mode.querySelector('button') as HTMLButtonElement).click();
    expect(review.a.jobs.submitMode).toHaveBeenCalledWith('auto');
    const auto = draw({ jobs: { ...jobs, submitMode: 'auto' }, sheet: true, autoSubmitPreview: true });
    expect(auto.root.textContent).toContain('Plato fills and submits.');
    expect(auto.root.querySelector('#submit-mode [aria-checked="true"]')!.textContent).toBe('Apply for me');
    // a build that never presses Submit (fixtures, --submit=off) has no choice to offer
    const off = draw({ jobs, sheet: true, autoSubmitPreview: false });
    // a test build without auto-submit still shows the choice, with Apply for me off
    const offAuto = [...off.root.querySelectorAll('#submit-mode button')].find((b) => b.textContent === 'Apply for me')!;
    expect(offAuto.hasAttribute('disabled')).toBe(true);
    expect(offAuto.getAttribute('aria-checked')).toBe('false');
    expect(off.root.textContent).toContain('you press Submit');
  });

  it('batch view: a job held before Submit shows every answer with its source, the ones to look at first; edits go to Fix, approval submits', () => {
    const items = [item('AWAITING_SUBMIT', { id: 'a' })];
    const fields = [
      { label: 'First name', value: 'Sara', source: 'cv', verified: true, status: 'ok', sensitive: false },
      { label: 'Expected salary (USD)', value: '3000', source: 'guess', verified: false, status: 'guess', sensitive: true, category: 'pay' },
      { label: 'Authorized to work in Egypt?', value: 'Yes', source: 'profile', verified: false, status: 'unverified', sensitive: true, category: 'work_auth' },
    ] as const;
    const reviews = { a: { fields: [...fields], complete: true, hold: true, holdReason: 'review_mode' as const } };
    const { root, a } = draw({ ...batch(items, { a: { step: 'armed' } }, { finish: true }), items, reviews });
    const card = root.querySelector('#review-a')!;
    const rows = [...card.querySelectorAll('.rv')];
    expect(rows.map((r) => r.querySelector('label')!.textContent)).toEqual(['Expected salary (USD)', 'Authorized to work in Egypt?', 'First name']);
    expect(rows.map((r) => r.classList.contains('warn'))).toEqual([true, true, false]);
    expect(rows.map((r) => r.querySelector('.rv-src')!.textContent)).toEqual(['Guessed', 'Profile · not verified', 'From your CV']);
    expect(rows[0]!.querySelector('.rv-sens')!.textContent).toBe('Pay');
    expect(rows[0]!.querySelector('.rv-why')!.textContent).toContain('guessed');
    expect(card.querySelector('.qt')!.textContent).toBe('Check 2 answers before Plato submits');
    expect(card.querySelector('#review-pages-a')!.textContent).toContain('open the tab and fix it there by hand');
    expect(root.querySelector('[data-item="a"]')!.textContent).not.toContain('Press Submit on the job page yourself');
    const fix = card.querySelector('#review-fix-a') as HTMLButtonElement;
    const ok = card.querySelector('#review-ok-a') as HTMLButtonElement;
    expect(fix.disabled).toBe(true);
    ok.click();
    expect(a.batch.submitNow).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    // an edit: Fix is the action now, approval waits until the change is on the form
    const again = draw({ ...batch(items, { a: { step: 'armed' } }, { finish: true }), items, reviews });
    const box = again.root.querySelector('#review-a .rv input') as HTMLInputElement;
    box.value = '3500';
    box.dispatchEvent(new Event('input'));
    expect((again.root.querySelector('#review-ok-a') as HTMLButtonElement).disabled).toBe(true);
    (again.root.querySelector('#review-fix-a') as HTMLButtonElement).click();
    expect(again.a.batch.fixReview).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), [{ label: 'Expected salary (USD)', value: '3500' }]);
    expect([...again.root.querySelectorAll('[data-item="a"] button')].map((x) => x.textContent!.trim())).toEqual(['Looks right, submit', 'Fix this', 'Go to that tab', 'Check the page', 'I submitted it', 'I am not sure']);
  });

  it('batch view: a review without a list says so and sends the seeker to the tab first', () => {
    const items = [item('AWAITING_SUBMIT', { id: 'a' })];
    const { root } = draw({ ...batch(items, { a: { step: 'armed' } }, { finish: true }), items, reviews: { a: { fields: [], complete: false, hold: true, holdReason: 'no_list' } } });
    expect(root.querySelector('#review-a .qt')!.textContent).toBe('Plato could not list what it filled');
    expect(root.querySelector('#review-ok-a')!.textContent).toBe('I checked the tab, submit');
  });

  it('empty states: nothing to pick from; no batch yet; no jobs match the filters', () => {
    expect(draw({}).root.textContent).toContain('Nothing to pick from yet');
    expect(draw({ view: 'batch' }).root.textContent).toContain('Not applying to anything yet');
    const s = draw({ jobs: { ...base().jobs, searches: [{ id: 's', title: 'Frontend', locations: ['Cairo'], remote: null, job_count: 0, featured: false, created_at: '2026-10-01' }], searchId: 's', q: 'zzz' } });
    expect(s.root.textContent).toContain('No jobs match');
  });

  it('shows queued updates and errors', () => {
    const { root } = draw({ pendingOutbox: 2, error: 'Cannot reach Plato right now.' });
    expect(root.textContent).toContain('2 update(s) waiting');
    expect(root.querySelector('.banner.err')?.textContent).toContain('Cannot reach');
  });
});

describe('jobs view: the site chips filter the loaded jobs on the client', () => {
  const search = { id: 's1', title: 'Frontend', locations: ['Cairo'], remote: null, job_count: 3, featured: false, created_at: '2026-10-30T00:00:00Z' };
  const jobs = [job(1, { source: 'LINKEDIN' }), job(2, { source: 'LEVER' }), job(3, { source: 'INDEED', site: 'GREENHOUSE' }), job(4, { source: 'LINKEDIN' })];
  const state = (site: string | null = null): Partial<PanelState> => ({ jobs: { ...base().jobs, searches: [search], searchId: 's1', jobs, jobsTotal: 9, site } });
  it('one chip per site with its count on this page; a click asks for that site; the list and the count follow; the chip toggles off', () => {
    const d = draw(state());
    const chips = [...d.root.querySelectorAll('#sites button')].map((b) => b.textContent!.trim());
    expect(chips).toEqual(['All sites · 4', 'LinkedIn · 2', 'Lever · 1', 'Greenhouse · 1']);
    expect(d.root.querySelectorAll('#jobs .job').length).toBe(4);
    (d.root.querySelector('#f-site-lever') as HTMLButtonElement).click();
    expect(d.a.jobs.site).toHaveBeenCalledWith('LEVER');
    const f = draw(state('LEVER'));
    expect(f.root.querySelectorAll('#jobs .job').length).toBe(1);
    expect(f.root.querySelector('#count')!.textContent).toBe('1 of 9 jobs · Lever');
    expect(f.root.querySelector('#f-site-lever')!.getAttribute('aria-pressed')).toBe('true');
    (f.root.querySelector('#f-site-lever') as HTMLButtonElement).click();
    expect(f.a.jobs.site).toHaveBeenCalledWith(null);
    expect(f.root.querySelector('#select-visible')!.textContent).toContain('Select 1');
  });
  it('a stale site (no longer on the page) shows everything; one site only shows no chips', () => {
    const d = draw(state('WORKABLE'));
    expect(d.root.querySelectorAll('#jobs .job').length).toBe(4);
    const one = draw({ jobs: { ...base().jobs, searches: [search], searchId: 's1', jobs: [job(1, { source: 'LEVER' })], jobsTotal: 1 } });
    expect(one.root.querySelector('#sites')).toBeNull();
  });
});

describe('applying view: the owner’s board (run feed, finished, one question at a time, the end list)', () => {
  const ask = (label: string, id = 'q1', type: 'choice' | 'text' = 'choice') => [{ id, label, type, ...(type === 'choice' && { options: ['2 weeks', '1 month'] }) }];
  it('while it runs: what went, one compact card per job Plato is on, what is in line; nothing is asked mid-batch', () => {
    const items = [item('FILLING', { id: 'r1' }), item('REVIEW', { id: 'r2' }), item('PENDING', { id: 'q' }), item('NEEDS_USER', { id: 'n' }), item('CLAIMED', { id: 'e', mine: false }), item('FILLING', { id: 's' }), item('FILLING', { id: 'k' })];
    const b = batch(items, { r1: { step: 'review' }, r2: { step: 'preparing' }, n: { step: 'needs-user', message: 'questions', stop: 'ask', ask: ask('What is your notice period?') } }, { outcomes: [['s', 'submitted', 'The page confirmed it.'], ['k', 'skipped', 'Closed.']] });
    const { root, a } = draw({ ...b, items });
    expect(b.run.status).toBe('running');
    expect(root.querySelector('#batch-head')!.textContent).toBe('Frontend1 sent · 5 left');
    const t = root.textContent!;
    expect(t).toContain('Applying to 7 jobs');
    expect(t).toContain('Nothing is needed from you until the end.');
    expect(t).not.toMatch(/one at a time/i);
    expect(t).not.toContain('What is your notice period?'); // asked at the end, not now
    expect(root.querySelector('.qcard, .jrow')).toBeNull();
    expect(root.querySelector('.fl[data-item="s"] .fsent')).not.toBeNull();
    expect(root.querySelector('.fl[data-item="k"]')!.textContent).toContain('Skipped');
    const cards = [...root.querySelectorAll('.nowc.compact')];
    expect(cards.map((c) => c.getAttribute('data-item'))).toEqual(['r1', 'r2']);
    expect(cards.map((c) => c.querySelector('.steps3 .on')!.textContent)).toEqual(['Filling the form from your profile', 'Opening the job page']);
    expect(root.querySelector('#queue summary')!.textContent).toBe('3 more in lineShowHide');
    expect([...root.querySelectorAll('#queue .fl')].map((x) => [x.getAttribute('data-item'), x.querySelector('.ftag')?.textContent ?? null])).toEqual([['q', null], ['n', 'At the end'], ['e', 'Other browser']]);
    expect(root.querySelector('#skip-now')).toBeNull(); // two at once: each card has its own Skip
    (cards[1]!.querySelector('button') as HTMLButtonElement).click();
    expect(a.batch.cancelJob).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' }));
    (root.querySelector('#pause-batch') as HTMLButtonElement).click();
    expect(a.batch.pause).toHaveBeenCalledWith(true);
    expect(root.querySelector('#tab-batch')!.textContent).toBe('Applying2/7'); // no "needs you" badge mid-batch
    for (const x of [...root.querySelectorAll('button:not([role="tab"])')].filter((x) => !x.closest('header'))) expect(x.textContent!.trim()).not.toMatch(/^(submit|send|apply|resubmit)/i);
  });

  it('one job at a time: the board’s card with its three steps, and Skip this job', () => {
    const one = item('REVIEW', { id: 'r', job: { title: 'Analyst', company: 'Synpulse · Dubai', url: 'https://fx.test/r' } });
    const { root, a } = draw({ ...batch([one], { r: { step: 'review' } }), items: [one], here: 'r', did: { r: { filled: 6 } } });
    const card = root.querySelector('.nowc[data-item="r"]')!;
    expect(card.classList.contains('compact')).toBe(false);
    expect(card.textContent).toContain('Synpulse · Dubai · this tab');
    expect([...card.querySelectorAll('.steps3 li')].map((x) => [x.className, x.textContent])).toEqual([['done', 'Opening the job page'], ['on', 'Filling the form from your profile · 6 fields'], ['todo', 'Sending the application']]);
    (root.querySelector('#skip-now') as HTMLButtonElement).click();
    expect(a.batch.cancelJob).toHaveBeenCalledWith(expect.objectContaining({ id: 'r' }));
    const sending = { ...one, state: 'AWAITING_SUBMIT' as const };
    expect(draw({ ...batch([sending], { r: { step: 'review' } }), items: [sending] }).root.querySelector('.steps3 .on')!.textContent).toBe('Sending the application');
  });

  it('paused: the line says so, and Resume carries on', () => {
    const items = [item('REVIEW', { id: 'r' }), item('PENDING', { id: 'p' })];
    const b = batch(items, { r: { step: 'review' } });
    const { root, a } = draw({ ...b, run: { ...b.run, paused: true }, items });
    expect(root.querySelector('#batch-head span')!.textContent).toBe('Paused · 0 sent · 2 left');
    (root.querySelector('#pause-batch') as HTMLButtonElement).click();
    expect(a.batch.pause).toHaveBeenCalledWith(false);
  });

  it('CVs waiting for the seeker’s OK: nothing mid-batch, they do not hold the batch open, one card at the end', () => {
    const items = [item('PENDING', { id: 'x', held: 'review' }), item('PENDING', { id: 'y', held: 'review' }), item('FILLING', { id: 'r' })];
    expect(draw({ ...batch(items), items }).root.querySelector('#check-cvs')).toBeNull();
    const done = batch(items, {}, { outcomes: [['r', 'submitted', 'Sent']], finish: true });
    expect(done.run.status).toBe('finished');
    const { root } = draw({ ...done, items });
    expect(root.querySelector('#check-cvs')!.textContent).toContain('2 CVs are ready');
    expect(root.querySelector('#check-cvs a')!.getAttribute('href')).toMatch(/\/jobs\/review$/);
  });

  it('grouping: the wordings that depend on the country (the same list as the server test)', () => {
    for (const label of ['Are you legally allowed to work in this country?', 'Are you eligible to work here?', 'Expected CTC', 'Expected remuneration', 'Monthly package expectation', 'هل تحتاج إلى تأشيرة؟', 'الراتب المتوقع'])
      expect(questionKey({ label, type: 'text' }, { country: 'EG', currency: 'EGP' })).not.toBe(questionKey({ label, type: 'text' }, { country: 'SA', currency: 'SAR' }));
    expect(questionKey({ label: 'Notice period?', type: 'text' }, { country: 'EG' })).toBe(questionKey({ label: 'Notice period?', type: 'text' }, { country: 'SA' }));
  });

  it('grouping: a work-permit answer holds per country; what was answered on Plato is not asked again', () => {
    const where = (country: string) => ({ title: 'Job', company: 'Co', url: 'https://fx.test/', where: { country, currency: null } });
    const items = [item('NEEDS_USER', { id: 'x', job: where('EG') }), item('NEEDS_USER', { id: 'y', job: where('AE') }), item('NEEDS_USER', { id: 'z', job: where('EG'), given: [{ id: 'n3', value: '1 month' }] })];
    const permit = (id: string) => ({ id, label: 'Are you authorized to work here?', type: 'boolean' as const });
    const notice = (id: string) => ({ id, label: 'Notice period?', type: 'text' as const });
    const b = batch(items, {
      x: { step: 'needs-user', message: 'questions', stop: 'ask', ask: [permit('p1'), notice('n1')] },
      y: { step: 'needs-user', message: 'questions', stop: 'ask', ask: [permit('p2')] },
      z: { step: 'needs-user', message: 'questions', stop: 'ask', ask: [permit('p3'), notice('n3')] },
    }, { finish: true });
    const g = groupsOf({ ...b, items } as unknown as PanelState);
    expect(g.map((x) => [x.question.label, x.asked.map((a) => a.id)])).toEqual([
      ['Are you authorized to work here?', ['p1', 'p3']], // Egypt
      ['Notice period?', ['n1']], // z answered it on Plato
      ['Are you authorized to work here?', ['p2']], // the UAE: its own answer
    ]);
  });

  // the finished batch: three forms asked two questions, three jobs wait on the site, one was sent
  const finished = () => {
    const items = [item('NEEDS_USER', { id: 'x' }), item('NEEDS_USER', { id: 'y', job: { title: 'Cloud Architect', company: 'Altura · Dubai', url: 'https://fx.test/y' } }), item('NEEDS_USER', { id: 'z' }), item('VERIFY', { id: 'v' }), item('NEEDS_USER', { id: 'c' }), item('REVIEW', { id: 'i' }), item('FILLING', { id: 's' })];
    const b = batch(items, {
      x: { step: 'needs-user', message: 'questions', stop: 'ask', ask: [...ask('What is your notice period?', 'a1'), ...ask('Expected salary?', 'a2', 'text')] },
      y: { step: 'needs-user', message: 'questions', stop: 'ask', ask: ask('What is your notice period ', 'b7') },
      z: { step: 'needs-user', message: 'questions', stop: 'ask', ask: ask('Expected salary', 'c3', 'text') },
      c: { step: 'needs-user', message: 'questions', stop: 'captcha', detail: 'The site asks for a human check.' },
    }, { outcomes: [['s', 'submitted', 'The page confirmed it.']], finish: true });
    return { items: items.filter((i) => i.id !== 's'), b };
  };
  it('finished: "N of M sent", the forms with questions, the jobs waiting on the job site with their own action', () => {
    const { items, b } = finished();
    expect(b.run.status).toBe('finished'); // every job looped: waiting jobs do not hold the batch open
    const { root, a } = draw({ ...b, items });
    expect(root.querySelector('#batch-head span')!.textContent).toBe('1 sent · 6 waiting');
    expect(root.querySelector('.apply h1')!.textContent).toBe('1 of 7 sent');
    expect(root.querySelector('.ftext')!.textContent).toBe('3 forms asked something Plato did not know. Answer 2 quick questions and they go too. 3 jobs need you: each card below says what to do.');
    expect([...root.querySelectorAll('#parked .pk')].map((x) => x.getAttribute('data-item'))).toEqual(['x', 'y', 'z']);
    expect([...root.querySelectorAll('#on-site > .jrow')].map((x) => x.getAttribute('data-item'))).toEqual(['v', 'c', 'i']);
    expect(root.querySelector('#on-site [data-item="c"]')!.textContent).toContain('Do the human check in that tab');
    expect(root.querySelector('#tab-batch .b.warn')!.textContent).toBe('6');
    (root.querySelector('#answer-questions') as HTMLButtonElement).click();
    expect(a.batch.ask).toHaveBeenCalledWith(true);
    expect(root.querySelector('#skip-parked')!.textContent).toBe('Skip these 3 jobs');
    (root.querySelector('#skip-parked') as HTMLButtonElement).click();
    expect(a.batch.skipMany).toHaveBeenCalledWith(['x', 'y', 'z'].map((id) => expect.objectContaining({ id })));
  });

  it('ask: one question at a time; the same question on two forms is asked once and answered for both', () => {
    const { items, b } = finished();
    const { root, a } = draw({ ...b, items, asking: { run: b.run.id, done: 0, total: 2 } });
    expect(root.querySelector('.qcount')!.textContent).toBe('Question 1 of 2');
    expect(root.querySelector('.qtext')!.textContent).toBe('What is your notice period?');
    expect(root.querySelector('.qfor')!.textContent).toBe('Asked by Acme and Altura');
    expect(root.textContent).toContain('Plato saves your answer, so no form asks you this again.');
    (root.querySelector('.qopt') as HTMLButtonElement).click(); // "2 weeks"
    expect(a.batch.answerGroup).toHaveBeenCalledWith(expect.objectContaining({ asked: [expect.objectContaining({ id: 'a1' }), expect.objectContaining({ id: 'b7' })] }), '2 weeks');
    expect(root.querySelector('#skip-question')!.textContent).toBe('Skip these 2 jobs');
    // answered on x already (it waits for its salary): the next question, a free answer, for x and z
    const next = draw({ ...b, items, asking: { run: b.run.id, done: 1, total: 2 }, given: { x: [{ id: 'a1', label: 'What is your notice period?', value: '2 weeks' }] }, rows: b.rows.map((r) => (r.itemId === 'y' ? { ...r, status: 'running' as const } : r)) });
    expect(next.root.querySelector('.qcount')!.textContent).toBe('Question 2 of 2');
    expect(next.root.querySelector('.qtext')!.textContent).toBe('Expected salary?');
    const box = next.root.querySelector('.apply input') as HTMLInputElement;
    box.value = '60k';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    (next.root.querySelector('[id^="ask-send-q-"]') as HTMLButtonElement).click();
    expect(next.a.batch.answerGroup).toHaveBeenCalledWith(expect.objectContaining({ asked: [expect.objectContaining({ id: 'a2' }), expect.objectContaining({ id: 'c3' })] }), '60k');
    expect(next.root.querySelector('#skip-question')!.textContent).toBe('Skip these 2 jobs');
  });

  it('end: every job and how it ended, the applications on Plato, and a retry of the ones that did not go', () => {
    const items = [item('FILLING', { id: 's' }), item('FILLING', { id: 'f' }), item('FILLING', { id: 'k' }), item('FILLING', { id: 'c' })];
    const b = batch(items, {}, { outcomes: [['s', 'submitted', 'Sent.'], ['f', 'failed', 'Refused.'], ['k', 'skipped', 'Closed.'], ['c', 'cancelled', 'Skipped by you.']], finish: true });
    const { root, a } = draw({ ...b, items: [] });
    expect(root.querySelector('#batch-head span')!.textContent).toBe('Finished');
    expect(root.querySelector('.apply h1')!.textContent).toBe('1 of 4 sent');
    expect(root.querySelector('.ftext')!.textContent).toBe('3 not sent. The rest are in Applications on Plato.');
    expect([...root.querySelectorAll('#end-list .ftag')].map((x) => x.textContent)).toEqual(['Sent', 'Didn’t go through', 'Skipped', 'Skipped']);
    expect(root.querySelector('#see-applications')!.getAttribute('href')).toMatch(/\/applications$/);
    expect(root.querySelector('#retry-failed')!.textContent).toBe('Try the 2 that didn’t go again');
    (root.querySelector('#retry-failed') as HTMLButtonElement).click();
    expect(a.batch.retryFailed).toHaveBeenCalled();
    const all = draw({ ...batch(items.slice(0, 2), {}, { outcomes: [['s', 'submitted', 'Sent.'], ['f', 'skipped', 'Closed.']], finish: true }), items: [] });
    expect(all.root.querySelector('.ftext')!.textContent).toBe('1 skipped. The rest are in Applications on Plato.');
    expect(all.root.querySelector('#retry-failed')).toBeNull();
  });
});

it('the summary above the questions counts what the form asks, not what the AI counted', async () => {
  const { withCount } = await import('../src/panel/batch-view');
  expect(withCount('Seven required questions on this form can’t be answered from your CV.', 6)).toBe('Six required questions on this form can’t be answered from your CV.');
  expect(withCount('It asks 3 questions Plato cannot answer.', 2)).toBe('It asks 2 questions Plato cannot answer.');
  expect(withCount('Plato could not answer two questions.', 1)).toBe('Plato could not answer one question.');
  expect(withCount('Name, email and phone are filled.', 4)).toBe('Name, email and phone are filled.');
});
