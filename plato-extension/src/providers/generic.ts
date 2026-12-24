import type { Evidence } from '../core/types';
import { PAGE_SETTLE, PAGE_STATE, PING } from '../core/messages';
import type { PageState } from '../dom/page-state';
import { ANY_SITE, ensureReader, type ReaderDeps } from '../panel/handoff';
import type { PrepareResult, ProviderAdapter } from './types';

// Generic adapter: a guest-fillable application form on the job page itself (Greenhouse, Lever,
// Ashby, Workable). prepare() only waits for the page and reports what it sees; filling is done by the
// panel's form review (zero-click), submitting by the opt-in auto-submit. Nothing here
// clicks or types. Enabled by the owner on 2026-10-17: plato-native-be/docs/providers/*.md.

async function state(tabId: number): Promise<PageState | undefined> {
  try {
    return (await chrome.tabs.sendMessage(tabId, { type: PAGE_STATE })) as PageState | undefined;
  } catch {
    return undefined; // the content script is not up yet
  }
}

// The tab finished loading: Chrome's own event, not a poll. Resolves at once if it already has.
function tabComplete(tabId: number, capMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: boolean) => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpd);
      clearTimeout(cap);
      resolve(v);
    };
    const onUpd = (id: number, info: { status?: string }) => id === tabId && info.status === 'complete' && finish(true);
    chrome.tabs.onUpdated.addListener(onUpd);
    const cap = setTimeout(() => finish(false), capMs);
    void chrome.tabs.get(tabId).then((t) => t.status === 'complete' && finish(true), () => finish(false));
  });
}
// Plato's page script answers once the page is loaded and quiet (dom/settle.ts); undefined = no script in the tab.
const settled = (tabId: number, capMs = 30_000) =>
  (chrome.tabs.sendMessage(tabId, { type: PAGE_SETTLE, capMs }) as Promise<{ settled: boolean } | undefined>).catch(() => undefined);

// Plato's page reader in the job's tab. A company's own careers site (henkel.csod.com) is not one of the manifest's
// job sites, so nothing loads the reader there by itself: it is loaded here, when the seeker allowed Plato on job sites.
const ping = (tabId: number) =>
  Promise.race([
    (chrome.tabs.sendMessage(tabId, { type: PING }) as Promise<unknown>).then((r) => !!r, () => false),
    new Promise<boolean>((r) => setTimeout(() => r(false), 3000)),
  ]);
export const pageReader: ReaderDeps = {
  ping,
  granted: () => chrome.permissions.contains(ANY_SITE).catch(() => false),
  inject: async (tabId) => void (await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] })),
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};
const hostOf = async (tabId: number) => {
  const url = (await chrome.tabs.get(tabId).catch(() => undefined))?.url;
  try {
    return url ? new URL(url).hostname : 'this site';
  } catch {
    return 'this site';
  }
};
/** The seeker has not allowed Plato on job sites: the stop says so and the card offers "Allow Plato on job sites". */
export const SITE_ACCESS = (host: string) => `This job’s page is on ${host}, and Plato is not allowed on job sites yet. Plato needs access to job sites to read and fill it: press “Allow Plato on job sites”.`;
export const PAGE_NOT_READY = 'Plato could not start on this page: it never finished loading, or Chrome keeps Plato out of it. Open the tab, reload it if it looks stuck, then press Try again.';

export const formAdapter: ProviderAdapter = {
  // Ready when the page says so: the tab finished loading (Chrome's event), Plato's script is there,
  // and the page went quiet (no DOM or network activity). A loaded tab without the script: the reader is loaded
  // (any site the seeker allowed), else the tab is reloaded once (a job site opened before the extension reloaded).
  // Time limits only catch a page that never loads.
  async prepare({ tabId }): Promise<PrepareResult> {
    let reader: Awaited<ReturnType<typeof ensureReader>> | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const loaded = await tabComplete(tabId, 60_000);
      let quiet = loaded ? await settled(tabId) : undefined;
      if (loaded && !quiet) {
        reader = await ensureReader(pageReader, tabId);
        if (reader === 'ready') quiet = await settled(tabId);
      }
      if (quiet) {
        const st = await state(tabId);
        if (st?.captcha) return { kind: 'needs-user', reason: 'captcha' };
        if (st?.closed) return { kind: 'skip', reason: 'closed', message: 'This posting is no longer accepting applications.' };
        return { kind: 'ready' }; // the form, or an "Apply" step first: the AI reads the page next
      }
      if (!loaded) break; // the page never finished loading
      if (attempt === 0) await chrome.tabs.reload(tabId).catch(() => undefined); // loaded but no Plato script yet
    }
    if (reader === 'no-access') return { kind: 'needs-user', reason: 'site_access', detail: SITE_ACCESS(await hostOf(tabId)) };
    return { kind: 'needs-user', reason: 'page_not_ready', detail: PAGE_NOT_READY };
  },

  async inspectOutcome(tabId): Promise<Evidence> {
    const s = await state(tabId);
    if (!s) return { kind: 'unknown' };
    if (s.confirmed) return { kind: 'confirmed', marker: s.confirmed.slice(0, 200) };
    if (s.formPresent) return { kind: 'form-present' };
    return { kind: 'unknown' }; // the page changed but proves nothing: VERIFY, never a resend
  },
};

/**
 * Indeed / Wuzzuf: the seeker's own logged-in browser. If the apply form is on the page we work on
 * it like any form; otherwise the job stops for the seeker.
 */
export const boardAdapter: ProviderAdapter = {
  async prepare(ctx): Promise<PrepareResult> {
    const r = await formAdapter.prepare(ctx);
    return r.kind === 'unsupported' ? { kind: 'needs-user', reason: 'questions' } : r;
  },
  inspectOutcome: formAdapter.inspectOutcome,
};
