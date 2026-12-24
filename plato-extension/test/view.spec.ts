// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ApiItem, ItemState } from '../src/core/types';
import { backInLine, createBatchRunner, type BatchRun, type Row } from '../src/core/batch-runner';
import { avatar, render, type Actions, type PanelState } from '../src/panel/view';
import { groupsOf, nextFromPlato, oldFromPlato, questionKey, runAgainPlan, sentJustNow } from '../src/panel/batch-view';
import { createRegistry } from '../src/providers/registry';
import { DEFINITIONS } from '../src/providers/definitions';
import type { ProviderDefinition } from '../src/providers/types';

const adapter = async () => ({ prepare: async () => ({ kind: 'ready' as const }), inspectOutcome: async () => ({ kind: 'unknown' as const }) });
const fx: ProviderDefinition = { id: 'fx', label: 'Fx', hosts: ['fx.test'], policy: 'FILL_ONLY', urlPatterns: ['https://fx.test/*'], capabilities: { fillForms: true, detectsOutcome: true, accountRequired: false, externalRedirects: false }, classify: () => ({ provider: 'fx', page: 'apply-form', applyVia: 'internal-form' }), adapter };
// the shipped definitions are enabled; these view tests exercise the blocked paths, so switch them off
const registry = createRegistry([...DEFINITIONS.map((d) => ({ ...d, policy: 'BLOCKED' as const, adapter: undefined })), fx]);

const item = (state: ItemState, over: Partial<ApiItem> = {}): ApiItem => ({ id: 'i' + state, batch_id: 'b', provider: 'fx', state, attempt_id: 'a', seq: 1, lease_expires_at: null, detail: null, verify_reason: null, job: { title: 'Engineer', company: 'Acme', url: 'https://fx.test/1' }, ...over, job_id: `j-${over.id ?? 'i' + state}` });
type Mocked = Actions & { batch: Record<string, ReturnType<typeof vi.fn>> } & Record<string, unknown>;
const actions = (): Mocked => {
  const fns = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, vi.fn()]));
  return { ...fns(['pair', 'unlink', 'refresh', 'allow', 'startOld', 'dropOld', 'menu', 'toggleLog', 'chat', 'answer']), batch: fns(['pause', 'cancelJob', 'release', 'resume', 'answerJob', 'retry', 'submitNow', 'fixReview', 'checkPage', 'attest', 'notSure', 'notSubmitted', 'resumeChoice', 'watch', 'ticket', 'retryFailed', 'ask', 'answerGroup', 'skipMany']) } as unknown as Mocked;
};
const base = (): PanelState => ({ status: 'ready', toasts: [], items: [], sessions: {}, progress: {}, cards: {}, pendingOutbox: 0, policy: { fx: 'FILL_ONLY' }, run: null, rows: [] });
const draw = (s: Partial<PanelState>, a = actions()) => {
  const root = document.createElement('main');
  render(document, root, { ...base(), ...s }, a, registry);
  return { root, a, buttons: [...root.querySelectorAll('button')].filter((b) => !b.closest('header')).map((b) => b.textContent!.trim()) };
};
// a batch view state from a runner, so the rows are what production computes
const batch = (items: ApiItem[], sessions: PanelState['sessions'] = {}, o: { outcomes?: [string, 'submitted' | 'failed' | 'skipped' | 'cancelled', string][]; autoSubmit?: boolean; finish?: boolean } = {}) => {
  const r = createBatchRunner({ get: async () => null, set: async () => undefined });
  r.start(items.map((i) => ({ itemId: i.id, meta: { jobId: i.job_id, title: i.job?.title ?? 'Job', company: i.job?.company ?? '', provider: i.provider, logo: i.job?.logo ?? null, icon: i.job?.icon ?? null } })), 'Frontend', o.autoSubmit ?? true);
  for (const [id, kind, note] of o.outcomes ?? []) r.record(id, kind, note);
  const live = { sessions, tabsAlive: new Set<string>() };
  const rows: Row[] = o.finish ? r.settle(items.filter((i) => !o.outcomes?.some((x) => x[0] === i.id)), live) : r.rows(items, live);
  return { run: r.current() as BatchRun, rows, sessions };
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

  it('renders listing text as text, never as HTML (jobs from Plato, batch rows)', () => {
    const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';
    const queued = draw({ items: [item('PENDING', { job: { title: evil, company: evil, url: 'https://fx.test/1' } })] });
    const rows = draw(batch([item('FILLING', { job: { title: evil, company: evil, url: 'https://fx.test/1' } })], { iFILLING: { step: 'review' } }));
    for (const { root } of [queued, rows]) {
      expect(root.querySelector('img')).toBeNull();
      expect(root.querySelector('script')).toBeNull();
      expect(root.textContent).toContain(evil);
    }
  });

  it('tells the person when no site is enabled at all', () => {
    const reg = createRegistry(DEFINITIONS);
    const root = document.createElement('main');
    render(document, root, { ...base(), policy: {} }, actions(), reg);
    expect(root.textContent).toContain('No sites are enabled yet');
  });

  it('idle: the header and one quiet line with the way to Plato; nothing to pick, nothing to choose', () => {
    const { root, buttons } = draw({});
    expect(root.querySelector('header h1')!.textContent).toBe('Plato Apply');
    expect(root.querySelector('#summary')!.textContent).toBe(''); // no summary before a batch
    expect(root.querySelector('#batch-idle')!.textContent).toBe('Pick jobs on Plato and press Apply. They run here.');
    const link = root.querySelector('#open-jobs')!;
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toMatch(/\/jobs$/);
    expect(buttons).toEqual([]);
  });

  it('jobs sent from Plato show while they start; a site Plato cannot open is not among them', () => {
    const items = [item('PENDING', { id: 'p1' }), item('PENDING', { id: 'p2', provider: 'workable' })];
    const starting = draw({ items, policy: { fx: 'FILL_ONLY', workable: 'FILL_ONLY' } });
    expect(starting.root.querySelector('.intro')!.textContent).toBe('Starting 1 job from Plato…');
    expect([...starting.root.querySelectorAll('#batch-idle .fl')].map((x) => x.getAttribute('data-item'))).toEqual(['p1']);
    expect(starting.buttons).toEqual([]);
  });

  it('first run without access to job sites: one line in the header area, its one button asks Chrome; the run view has no Start', () => {
    const items = [item('PENDING', { id: 'p1' }), item('PENDING', { id: 'p2' })];
    const { root, a, buttons } = draw({ items, access: false });
    expect(root.querySelector('#access')!.textContent).toContain('Plato needs your OK to open job sites.');
    expect(buttons).toEqual(['Allow Plato on job sites']);
    expect(root.querySelector('.intro')!.textContent).toBe('2 jobs from Plato are ready. They start once Plato may open job sites.');
    (root.querySelector('#allow') as HTMLButtonElement).click();
    expect(a.allow).toHaveBeenCalled();
    const run = draw({ ...batch([item('FILLING', { id: 'r' })], { r: { step: 'review' } }), items: [item('FILLING', { id: 'r' })] });
    expect(run.buttons.filter((b) => /^(start|play|apply|allow)/i.test(b))).toEqual([]);
    expect(run.root.querySelector('#access')).toBeNull();
  });

  it('only what was just sent from Plato starts by itself; jobs queued weeks ago wait for the seeker', () => {
    const now = Date.parse('2026-12-24T12:00:00Z');
    const at = (iso: string) => item('PENDING', { batch: { label: 'x', created_at: iso } } as Partial<ApiItem>);
    expect(sentJustNow(at('2026-12-24T11:58:00Z'), new Map(), now)).toBe(true); // the batch the web made a minute ago
    expect(sentJustNow(at('2026-12-01T09:00:00Z'), new Map(), now)).toBe(false); // weeks old: never sent on panel open
    const old = at('2026-12-01T09:00:00Z');
    expect(sentJustNow(old, new Map([[old.job_id, now - 60_000]]), now)).toBe(true); // Apply pressed on Plato again just now
    expect(sentJustNow(item('PENDING'), new Map(), now)).toBe(false); // no date at all: not fresh
  });

  it('jobs sent from Plato earlier are listed with one Start and a Remove; nothing else to choose', () => {
    const items = [item('PENDING', { id: 'o1' }), item('PENDING', { id: 'o2' })];
    const { root, a, buttons } = draw({ items, waitingOld: ['o1', 'o2'] });
    expect(root.querySelector('#batch-old .intro')!.textContent).toBe('2 jobs you sent from Plato earlier are still waiting. They start only when you say so.');
    expect([...root.querySelectorAll('#batch-old .fl')].map((x) => x.getAttribute('data-item'))).toEqual(['o1', 'o2']);
    expect(buttons).toEqual(['Start 2 jobs', 'Remove them']);
    (root.querySelector('#start-old') as HTMLButtonElement).click();
    expect(a.startOld).toHaveBeenCalled();
    (root.querySelector('#drop-old') as HTMLButtonElement).click();
    expect(a.dropOld).toHaveBeenCalled();
    // after a batch: the same two buttons on a card under the end list
    const b = batch([item('FILLING', { id: 's' })], {}, { outcomes: [['s', 'submitted', 'Sent.']], finish: true });
    const end = draw({ ...b, items, waitingOld: ['o1', 'o2'] });
    expect([...end.root.querySelectorAll('#old-jobs button')].map((x) => x.textContent)).toEqual(['Start 2 jobs', 'Remove them']);
  });

  it('the old-jobs list never holds this batch\'s own jobs: the end card shows exactly what Start / Remove act on', () => {
    // a finished batch: b1 went back in line (answered on Plato, not this batch's to drop), f1 could not start (failed, still PENDING)
    const b1 = item('PENDING', { id: 'b1' }), f1 = item('PENDING', { id: 'f1' }), o1 = item('PENDING', { id: 'o1' });
    const r = createBatchRunner({ get: async () => null, set: async () => undefined });
    r.start([b1, f1, item('FILLING', { id: 's' })].map((i) => ({ itemId: i.id, meta: { jobId: i.job_id, title: 'Engineer', company: 'Acme', provider: 'fx' } })), 'Frontend', true);
    r.record('s', 'submitted', 'Sent.');
    r.record('f1', 'failed', 'Plato could not start it.');
    r.markStarted('b1');
    r.record('b1', 'skipped', 'x'); // settle it so the batch finishes, then put it back in line as the server would after an answer on Plato
    const run = r.current() as BatchRun;
    delete run.outcomes.b1;
    run.status = 'finished';
    const st = { ...base(), run, items: [b1, f1, o1] };
    st.rows = r.rows(st.items, { sessions: {}, tabsAlive: new Set() });
    const old = oldFromPlato(st, registry, () => false);
    expect(old).toEqual(['o1']);
    expect(nextFromPlato(st, registry).map((i) => i.id)).not.toContain('f1'); // a job that could not start waits for "Run it again", never a new batch by itself
    const end = draw({ ...st, waitingOld: old });
    expect(end.root.querySelector('#old-jobs strong')!.textContent).toBe('1 job sent from Plato earlier is still waiting');
    expect([...end.root.querySelectorAll('#old-jobs button')].map((x) => x.textContent)).toEqual(['Start 1 job', 'Remove it']);
  });

  it('Run it again: the job that did not go through plus one sent from Plato just now; a job queued long ago stays listed', () => {
    const f = item('FILLING', { id: 'f' }), fresh = item('PENDING', { id: 'n' }), old = item('PENDING', { id: 'o' });
    const b = batch([f], {}, { outcomes: [['f', 'failed', 'The site refused it.']], finish: true });
    const st = { ...base(), ...b, items: [fresh, old] };
    const plan = runAgainPlan(st, registry, (i) => i.id === 'n');
    expect(plan.jobIds).toEqual([f.job_id]); // the failed job: a new queue entry
    expect(plan.items.map((i) => i.id)).toEqual(['n']); // the fresh one goes with it
    expect(oldFromPlato(st, registry, (i) => i.id === 'n')).toEqual(['o']); // the old one keeps its own Start
  });

  it('a job still queued when the batch finished (claim taken, reply lost: never marked started) counts as not finished and runs again', () => {
    const lost = item('PENDING', { id: 'l' }), cv = item('PENDING', { id: 'c', held: 'review' });
    const r = createBatchRunner({ get: async () => null, set: async () => undefined });
    r.start([lost, cv].map((i) => ({ itemId: i.id, meta: { jobId: i.job_id, title: 'Engineer', company: 'Acme', provider: 'fx' } })), 'Frontend', true);
    const run = r.current() as BatchRun;
    expect(backInLine(r.rows([lost], { sessions: {}, tabsAlive: new Set() })[0]!, run)).toBe(false); // while the batch runs it is simply queued
    run.status = 'finished';
    const rows = r.rows([lost, cv], { sessions: {}, tabsAlive: new Set() });
    expect(rows.map((x) => backInLine(x, run))).toEqual([true, false]); // a CV the seeker still has to OK on Plato waits there
    const end = draw({ ...base(), run, rows, items: [lost, cv] });
    expect(end.root.querySelector('#end-list')!.textContent).toContain('Not finished');
    expect(runAgainPlan({ ...base(), run, rows, items: [lost, cv] }, registry, () => false).items.map((i) => i.id)).toEqual(['l']);
  });

  it('no Find jobs tab, no tab switcher, no job picking, no start sheet and no CV or submit choice, in any state', () => {
    const items = [item('PENDING', { id: 'p1' })];
    const states: Partial<PanelState>[] = [{}, { items }, { items, access: false }, { ...batch([item('FILLING', { id: 'r' })], { r: { step: 'review' } }), items: [item('FILLING', { id: 'r' })] }];
    for (const st of states) {
      const { root } = draw(st);
      expect(root.querySelector('[role="tablist"], [role="tab"], #tab-jobs, #tab-batch, #sheet, #dock, #picker, .job, [role="checkbox"], #submit-mode, #resume-mode, [role="radiogroup"]')).toBeNull();
      for (const words of ['Find jobs', 'Apply to these jobs?', 'Before Submit', 'Resume to upload', 'My profile resume', 'One built per job', 'Check with me before each Submit', 'Keep editing', 'Review and apply']) expect(root.textContent).not.toContain(words);
    }
  });

  it('the run, finished and end lists show the company logo, else its icon, else initials (the board’s letter tile: one letter for a one-word name, two for two words)', () => {
    const logo = { title: 'A', company: 'Logo Co', url: 'https://fx.test/1', logo: 'https://cdn.test/logo.png' };
    const ico = { title: 'B', company: 'Icon Co', url: 'https://fx.test/2', icon: 'https://cdn.test/icon.png' };
    const plain = { title: 'C', company: 'Acme', url: 'https://fx.test/3' };
    const items = [item('FILLING', { id: 'a', job: logo }), item('FILLING', { id: 'b', job: ico }), item('FILLING', { id: 'c', job: plain })];
    const tiles = (root: HTMLElement, sel: string) => [...root.querySelectorAll(sel)].map((e) => e.querySelector('img')?.getAttribute('src') ?? e.textContent);
    const want = ['https://cdn.test/logo.png', 'https://cdn.test/icon.png', 'A'];
    // run: the feed of what went
    const run = batch(items, {}, { outcomes: [['a', 'submitted', 'Sent'], ['b', 'submitted', 'Sent'], ['c', 'skipped', 'Closed']] });
    expect(tiles(draw({ ...run, items: [] }).root, '.fl .av')).toEqual(want);
    // finished: the forms that asked something
    const q = (id: string) => ({ step: 'needs-user' as const, message: 'questions', stop: 'ask' as const, ask: [{ id: `q${id}`, label: 'Notice period?', type: 'text' as const }] });
    const fin = batch(items.map((i) => ({ ...i, state: 'NEEDS_USER' as const })), { a: q('a'), b: q('b'), c: q('c') }, { finish: true });
    expect(tiles(draw({ ...fin, items: items.map((i) => ({ ...i, state: 'NEEDS_USER' as const })) }).root, '#parked .av')).toEqual(want);
    // end: every job, from the batch record (the server no longer lists them)
    const end = batch(items, {}, { outcomes: [['a', 'submitted', 'Sent'], ['b', 'failed', 'No'], ['c', 'skipped', 'Closed']], finish: true });
    const endRoot = draw({ ...end, items: [] }).root;
    expect(tiles(endRoot, '#end-list .av')).toEqual(want);
    expect(endRoot.querySelector('#end-list .av:not(.img)')!.className).toMatch(/\bt[0-7]\b/); // a tint, not a blank tile
    expect(avatar(document, 'Altura Systems · Dubai').textContent).toBe('AS');
    expect(avatar(document, 'Sahl').textContent).toBe('S');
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

  it('shows queued updates and errors', () => {
    const { root } = draw({ pendingOutbox: 2, error: 'Cannot reach Plato right now.' });
    expect(root.textContent).toContain('2 update(s) waiting');
    expect(root.querySelector('.banner.err')?.textContent).toContain('Cannot reach');
  });
});

describe('applying view: the owner’s board (run feed, finished, one question at a time, the end list)', () => {
  const ask = (label: string, id = 'q1', type: 'choice' | 'text' = 'choice') => [{ id, label, type, ...(type === 'choice' && { options: ['2 weeks', '1 month'] }) }];
  it('while it runs: what went, one compact card per job Plato is on, what is in line; nothing is asked mid-batch', () => {
    const items = [item('FILLING', { id: 'r1' }), item('REVIEW', { id: 'r2' }), item('PENDING', { id: 'q' }), item('NEEDS_USER', { id: 'n' }), item('CLAIMED', { id: 'e', mine: false }), item('FILLING', { id: 's' }), item('FILLING', { id: 'k' })];
    const b = batch(items, { r1: { step: 'review' }, r2: { step: 'preparing' }, n: { step: 'needs-user', message: 'questions', stop: 'ask', ask: ask('What is your notice period?') } }, { outcomes: [['s', 'submitted', 'The page confirmed it.'], ['k', 'skipped', 'Closed.']] });
    const { root, a } = draw({ ...b, items });
    expect(b.run.status).toBe('running');
    expect(root.querySelector('#summary')!.textContent).toBe('1 sent · 5 left');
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
    for (const x of [...root.querySelectorAll('button')].filter((x) => !x.closest('header'))) expect(x.textContent!.trim()).not.toMatch(/^(submit|send|apply|resubmit)/i);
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
    expect(root.querySelector('#summary')!.textContent).toBe('Paused · 0 sent · 2 left');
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
    expect(root.querySelector('#summary')!.textContent).toBe('1 sent · 6 waiting');
    expect(root.querySelector('.apply h1')!.textContent).toBe('1 of 7 sent');
    expect(root.querySelector('.ftext')!.textContent).toBe('3 forms asked something Plato did not know. Answer 2 quick questions and they go too. 3 jobs need you: each card below says what to do.');
    expect([...root.querySelectorAll('#parked .pk')].map((x) => x.getAttribute('data-item'))).toEqual(['x', 'y', 'z']);
    expect([...root.querySelectorAll('#on-site > .jrow')].map((x) => x.getAttribute('data-item'))).toEqual(['v', 'c', 'i']);
    expect(root.querySelector('#on-site [data-item="c"]')!.textContent).toContain('Do the human check in that tab');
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
    expect(root.querySelector('#summary')!.textContent).toBe('Finished');
    expect(root.querySelector('.apply h1')!.textContent).toBe('1 of 4 sent');
    expect(root.querySelector('.ftext')!.textContent).toBe('3 not sent. The rest are in Applications on Plato.');
    expect([...root.querySelectorAll('#end-list .ftag')].map((x) => x.textContent)).toEqual(['Sent', 'Didn’t go through', 'Skipped', 'Skipped']);
    expect(root.querySelector('#see-applications')!.getAttribute('href')).toMatch(/\/applications$/);
    expect(root.querySelector('#retry-failed')!.textContent).toBe('Run it again');
    expect(root.querySelector('#retry-failed')!.getAttribute('aria-label')).toBe('Run the 2 jobs that did not go through again');
    expect(root.querySelector('#foot #see-applications')).not.toBeNull(); // pinned below the body, as on the board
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
