// @vitest-environment jsdom
// The start of a job on a company's own careers site, and the stops that are not questions (owner's run, 24 Dec:
// both Henkel jobs stopped with "Plato could not start on this page" and an answer box; a 402 read as a server fault).
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { formAdapter, pageReader, SITE_ACCESS, PAGE_NOT_READY } from '../src/providers/generic';
import { PAGE_SETTLE, PAGE_STATE, PING } from '../src/core/messages';
import { ApiError, createApi } from '../src/core/api';
import { outOfTokens } from '../src/v3/run';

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
    expect(outOfTokens('This needs about 300 Plato tokens; you have 12.')).toMatchObject({ stop: 'tokens', why: expect.stringMatching(/^This needs about 300 Plato tokens; you have 12\. /) });
    expect(outOfTokens('Payment Required')).toMatchObject({ why: expect.stringMatching(/^You have run out of Plato tokens\. /) }); // no message from the server
  });
});
