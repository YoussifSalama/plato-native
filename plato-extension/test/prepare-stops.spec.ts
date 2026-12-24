// @vitest-environment jsdom
// The start of a job on a company's own careers site, and the stops that are not questions (owner's run, 24 Dec:
// both Henkel jobs stopped with "Plato could not start on this page" and an answer box; a 402 read as a server fault).
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { formAdapter, pageReader, SITE_ACCESS, PAGE_NOT_READY } from '../src/providers/generic';
import { PAGE_SETTLE, PAGE_STATE, PING } from '../src/core/messages';
import { ApiError, createApi } from '../src/core/api';
import { outOfTokens } from '../src/v3/run';
import type { ApiItem, ItemState } from '../src/core/types';
import { createBatchRunner, type BatchRun, type Row } from '../src/core/batch-runner';
import { render, type Actions, type PanelState } from '../src/panel/view';
import { createRegistry } from '../src/providers/registry';
import type { ProviderDefinition } from '../src/providers/types';

const URL_ = 'https://henkel.csod.com/ux/ats/careersite/1/home/requisition/123';
// A tab on a site outside the manifest's job sites: no Plato script answers until one is injected.
function fakeChrome(o: { granted: boolean; injectFails?: boolean }) {
  let injected = false;
  const noScript = () => Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
  const chrome = {
    tabs: {
      get: vi.fn(async () => ({ id: 7, status: 'complete', url: URL_ })),
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      reload: vi.fn(async () => undefined),
      sendMessage: vi.fn(async (_id: number, m: { type: string }) => {
        if (!injected) return noScript();
        if (m.type === PING) return true;
        if (m.type === PAGE_SETTLE) return { settled: true };
        if (m.type === PAGE_STATE) return { formPresent: true };
        return undefined;
      }),
    },
    permissions: { contains: vi.fn(async () => o.granted) },
    scripting: {
      executeScript: vi.fn(async () => {
        if (o.injectFails) throw new Error('Cannot access contents of the page');
        injected = true;
        return [];
      }),
    },
  };
  vi.stubGlobal('chrome', chrome);
  return chrome;
}

describe('prepare on a site outside the manifest (henkel.csod.com)', () => {
  const wait = pageReader.wait;
  pageReader.wait = async () => undefined; // the reader's pings are not timed here
  afterEach(() => vi.unstubAllGlobals());
  afterAll(() => (pageReader.wait = wait));

  it('allowed on job sites: Plato loads its page reader there, then the job goes on', async () => {
    const c = fakeChrome({ granted: true });
    expect(await formAdapter.prepare({ tabId: 7, jobUrl: URL_ })).toEqual({ kind: 'ready' });
    expect(c.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: ['content.js'] });
    expect(c.tabs.reload).not.toHaveBeenCalled();
  });
  it('not allowed: stops with the access reason ("Allow Plato on job sites"), never as a question', async () => {
    const c = fakeChrome({ granted: false });
    const r = await formAdapter.prepare({ tabId: 7, jobUrl: URL_ });
    expect(r).toEqual({ kind: 'needs-user', reason: 'site_access', detail: SITE_ACCESS('henkel.csod.com') });
    expect(r.kind === 'needs-user' && r.detail).toMatch(/needs access to job sites.*Allow Plato on job sites/);
    expect(c.scripting.executeScript).not.toHaveBeenCalled();
  });
  it('a page Chrome keeps scripts out of: a page problem, not a question', async () => {
    fakeChrome({ granted: true, injectFails: true });
    expect(await formAdapter.prepare({ tabId: 7, jobUrl: URL_ })).toEqual({ kind: 'needs-user', reason: 'page_not_ready', detail: PAGE_NOT_READY });
  });
});

describe('HTTP 402: the seeker ran out of Plato tokens', () => {
  it('says so in the server’s own words, never "server had a problem"', async () => {
    const api = createApi({ base: 'https://api.plato.test', getToken: async () => 't', fetch: (async () => new Response(JSON.stringify({ statusCode: 402, code: 'insufficient_tokens', message: 'You have run out of Plato tokens for this month.' }), { status: 402, statusText: 'Payment Required' })) as typeof fetch });
    const e = await api.settings().then(() => null, (x: unknown) => x as ApiError);
    expect(e).toBeInstanceOf(ApiError);
    const r = outOfTokens(e!.message);
    expect(r).toMatchObject({ kind: 'needs-user', stop: 'tokens', reason: 'out-of-tokens' });
    expect(r.kind === 'needs-user' && r.why).toMatch(/^You have run out of Plato tokens for this month\. /);
    expect(r.kind === 'needs-user' && r.why).not.toMatch(/server had a problem|HTTP 402|Try again/i);
    expect(outOfTokens('Payment Required')).toMatchObject({ why: expect.stringMatching(/^You have run out of Plato tokens\. /) }); // no message from the server
  });
});

// ---- the finished screen's cards for these stops ----
const adapter = async () => ({ prepare: async () => ({ kind: 'ready' as const }), inspectOutcome: async () => ({ kind: 'unknown' as const }) });
const fx: ProviderDefinition = { id: 'fx', label: 'Fx', hosts: ['fx.test'], policy: 'FILL_ONLY', urlPatterns: ['https://fx.test/*'], capabilities: { fillForms: true, detectsOutcome: true, accountRequired: false, externalRedirects: false }, classify: () => ({ provider: 'fx', page: 'apply-form', applyVia: 'internal-form' }), adapter };
const registry = createRegistry([fx]);
const item = (state: ItemState, id: string): ApiItem => ({ id, batch_id: 'b', provider: 'fx', state, attempt_id: 'a', seq: 1, lease_expires_at: null, detail: null, verify_reason: null, job: { title: 'Engineer', company: 'Henkel', url: URL_ }, job_id: `j-${id}` });
const actions = () => {
  const fns = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, vi.fn()]));
  return { ...fns(['pair', 'unlink', 'refresh', 'allow', 'startOld', 'dropOld', 'menu', 'toggleLog', 'chat', 'answer']), batch: fns(['pause', 'cancelJob', 'release', 'resume', 'answerJob', 'retry', 'submitNow', 'fixReview', 'checkPage', 'attest', 'notSure', 'notSubmitted', 'resumeChoice', 'watch', 'ticket', 'retryFailed', 'ask', 'answerGroup', 'skipMany']) } as unknown as Actions & { batch: Record<string, ReturnType<typeof vi.fn>> };
};
function drawStop(sess: PanelState['sessions'][string]) {
  const items = [item('NEEDS_USER', 'h')];
  const r = createBatchRunner({ get: async () => null, set: async () => undefined });
  r.start(items.map((i) => ({ itemId: i.id, meta: { jobId: i.job_id, title: 'Engineer', company: 'Henkel', provider: 'fx', logo: null, icon: null } })), 'Frontend', true);
  const sessions = { h: sess };
  const rows: Row[] = r.settle(items, { sessions, tabsAlive: new Set<string>() });
  const a = actions();
  const root = document.createElement('main');
  render(document, root, { status: 'ready', toasts: [], items, sessions, progress: {}, cards: {}, pendingOutbox: 0, policy: { fx: 'FILL_ONLY' }, run: r.current() as BatchRun, rows }, a, registry);
  const card = root.querySelector('[data-item="h"]')!;
  return { a, card, buttons: [...card.querySelectorAll('button')].map((b) => b.textContent!.trim()) };
}

describe('stop cards that are not questions', () => {
  it('no access to the site: "Allow Plato on job sites" (asks Chrome, then runs again), no answer box', () => {
    const { a, card, buttons } = drawStop({ step: 'needs-user', message: 'site_access', detail: SITE_ACCESS('henkel.csod.com') });
    expect(card.querySelector('.qcard.ask, form, textarea')).toBeNull();
    expect(card.querySelector('.qcard.access .qt')!.textContent).toBe('Plato needs access to job sites');
    expect(buttons).toEqual(['Allow Plato on job sites', 'Go to that tab']);
    (card.querySelector('#continue-h') as HTMLButtonElement).click();
    expect(a.batch.retry).toHaveBeenCalled();
  });
  it('a page Plato could not start on: a site problem with Go to that tab / Try again', () => {
    const { card, buttons } = drawStop({ step: 'needs-user', message: 'page_not_ready', detail: PAGE_NOT_READY });
    expect(card.querySelector('.qcard.ask, form, textarea')).toBeNull();
    expect(card.querySelector('.qcard.blocked .qt')!.textContent).toBe('Plato could not work on this page');
    expect(buttons).toEqual(['Go to that tab', 'Try again']);
  });
  it('tokens ran out: the server’s words and Plans on Plato, no Try again and no error code', () => {
    const r = outOfTokens('You have run out of Plato tokens for this month.');
    const { card, buttons } = drawStop({ step: 'needs-user', message: 'questions', detail: r.kind === 'needs-user' ? r.why : '', stop: 'tokens', code: 'PL-ABCDEF' });
    expect(card.querySelector('.qt')!.textContent).toBe('Your Plato tokens ran out');
    expect(card.textContent).toContain('You have run out of Plato tokens for this month.');
    const plans = card.querySelector('a#plans-h') as HTMLAnchorElement;
    expect(plans.getAttribute('href')).toBe('https://app.plato.test/plans');
    expect(plans.target).toBe('_blank');
    expect(buttons).not.toContain('Try again');
    expect(card.querySelector('.ecode')).toBeNull();
    expect(card.textContent).not.toMatch(/server had a problem|HTTP 402/);
  });
});
