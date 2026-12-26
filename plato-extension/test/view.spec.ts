// @vitest-environment jsdom
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';
import type { Board, BoardRow } from '../src/core/types';
import { avatar, render, type Actions, type PanelState } from '../src/panel/view';
import { boardSummary, SECTIONS } from '../src/panel/board-view';
import { createRegistry } from '../src/providers/registry';
import { DEFINITIONS } from '../src/providers/definitions';
import type { ProviderDefinition } from '../src/providers/types';

// The panel (owner, 26 Dec): Plato's Applications page in short, from the same read, and nothing to answer or decide.
// board.json is what the backend's board read returns for one seeker (held equal to it by plato-native-be
// applications-board.fixture.spec.ts), so the panel is checked against exactly what the web page draws.
const board = (): Board => JSON.parse(readFileSync(join(__dirname, 'fixtures/board.json'), 'utf8')) as Board;
const adapter = async () => ({ prepare: async () => ({ kind: 'ready' as const }), inspectOutcome: async () => ({ kind: 'unknown' as const }) });
const fx: ProviderDefinition = { id: 'fx', label: 'Fx', hosts: ['fx.test'], policy: 'FILL_ONLY', urlPatterns: ['https://fx.test/*'], capabilities: { fillForms: true, detectsOutcome: true, accountRequired: false, externalRedirects: false }, classify: () => ({ provider: 'fx', page: 'apply-form', applyVia: 'internal-form' }), adapter };
const registry = createRegistry([...DEFINITIONS.map((d) => ({ ...d, policy: 'BLOCKED' as const, adapter: undefined })), fx]);
const actions = () => ({ pair: vi.fn(), unlink: vi.fn(), refresh: vi.fn(), allow: vi.fn(), menu: vi.fn(), toggleLog: vi.fn() }) satisfies Actions;
const base = (): PanelState => ({ status: 'ready', toasts: [], items: [], board: board(), sessions: {}, progress: {}, cards: {}, pendingOutbox: 0, policy: { fx: 'FILL_ONLY' } });
const draw = (s: Partial<PanelState> = {}, a = actions()) => {
  const root = document.createElement('main');
  render(document, root, { ...base(), ...s }, a, registry);
  return { root, a, buttons: [...root.querySelectorAll('button')].filter((b) => !b.closest('header')).map((b) => b.textContent!.trim()) };
};
const texts = (root: HTMLElement, sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent!.trim());
// What the web's Applications page draws from the same payload (app/(app)/applications/page.tsx): each column's count
// from `counts`, each card's title, company and step, each Needs you card's sentence.
const web = (b: Board) => ({
  counts: b.counts,
  progress: b.progress.items.map((r) => [r.title, r.company, r.step]),
  needs: b.needs.items.map((r) => [r.title, r.company, r.need!.text]),
  sent: b.sent.items.map((r) => r.title),
  failed: b.failed.items.map((r) => [r.title, r.label]),
  skipped: b.skipped.items.map((r) => [r.title, r.label]),
});

describe('the panel is Plato’s Applications page in short', () => {
  it('the same groups, counts, steps and words as the web page, from the same payload', () => {
    const b = board();
    const { root } = draw();
    const panel = {
      counts: Object.fromEntries([...root.querySelectorAll<HTMLElement>('#counts [data-count]')].map((e) => [e.dataset.count, Number(e.querySelector('b')!.textContent)])),
      progress: [...root.querySelectorAll('#sec-progress .bcard')].map((c) => [c.querySelector('.t b')!.textContent, c.querySelector('.t span')!.textContent, c.querySelector('.bstep')!.textContent]),
      needs: [...root.querySelectorAll('#sec-needs .bcard')].map((c) => [c.querySelector('.t b')!.textContent, c.querySelector('.t span')!.textContent, c.querySelector('.why')!.textContent]),
      sent: texts(root, '#sec-sent .fl .t b'),
      failed: [...root.querySelectorAll('#sec-failed .fl')].map((c) => [c.querySelector('.t b')!.textContent, c.querySelector('.ftag')!.textContent]),
      skipped: [...root.querySelectorAll('#sec-skipped .fl')].map((c) => [c.querySelector('.t b')!.textContent, c.querySelector('.ftag')!.textContent]),
    };
    expect(panel).toEqual(web(b));
    // every section header carries Plato's count, in Plato's order
    expect(texts(root, '.bsec h2 span:first-child')).toEqual(SECTIONS.map((s) => s.title));
    expect(texts(root, '.bsec h2 .n')).toEqual(SECTIONS.map((s) => String(b.counts[s.key])));
    expect(root.querySelector('#summary')!.textContent).toBe('3 in progress · 2 need you · 1 sent');
    expect(boardSummary(null)).toBe('');
  });

  it('in progress shows Plato’s step and progress bar: “Filling the form”, “CV ready, next in line”', () => {
    const { root } = draw();
    expect(texts(root, '#sec-progress .bstep')).toEqual(['Filling the form', 'CV ready, next in line', 'Next in line']);
    expect((root.querySelector('#sec-progress .bar span') as HTMLElement).getAttribute('style')).toBe('width:80%');
  });

  it('needs you: the plain reason, the error code of a server problem, and only a link to answer on Plato', () => {
    const { root } = draw();
    const cards = [...root.querySelectorAll('#sec-needs .bcard')];
    expect(cards[0]!.querySelector('.why')!.textContent).toBe('Plato’s server had a problem, so it stopped. Nothing was sent. Press Try again on Plato. Error code: PL-FXT234.');
    expect(cards[1]!.querySelector('.why')!.textContent).toMatch(/^The form asks something Plato can’t answer from your profile: “What is your notice period\?”/);
    expect(root.textContent).not.toMatch(/SUBMIT_READY|told me twice/);
    for (const c of cards) {
      const link = c.querySelector('a')!;
      expect(link.textContent).toBe('Answer on Plato');
      expect(link.getAttribute('href')).toBe('https://app.plato.test/applications?tab=needs');
      expect(link.getAttribute('target')).toBe('_blank');
    }
    // a job with an application opens that application on Plato
    const b = board();
    b.needs.items[0] = { ...b.needs.items[0]!, application_id: 'app123' } as BoardRow;
    expect(draw({ board: b }).root.querySelector('#sec-needs a')!.getAttribute('href')).toBe('https://app.plato.test/applications/app123');
  });

  it('no decision in the panel: no Try again, Skip, Start, Remove, Submit, Pause or Run it again, and no answer box, in any state', () => {
    const b = board();
    b.needs.items.push({ ...b.needs.items[0]!, key: 'v', need: { kind: 'verify', text: 'Plato pressed Send, but the site never confirmed it got the application.' } } as BoardRow);
    b.needs.items.push({ ...b.needs.items[0]!, key: 'r', need: { kind: 'review', text: 'The form is filled. Check Plato’s answers on Plato, then Plato sends it.' } } as BoardRow);
    b.cvs_to_check = 2;
    for (const s of [{}, { board: b }, { board: b, access: false }, { board: b, menuOpen: true }, { board: null }] as Partial<PanelState>[]) {
      const { root, buttons } = draw(s);
      expect(root.querySelector('input, textarea, select, form')).toBeNull();
      expect(buttons.filter((t) => t !== 'Allow Plato on job sites' && !/^(Activity log|Hide activity log|Refresh|Unlink this browser)$/.test(t))).toEqual([]);
      const words = [...root.querySelectorAll('button, a')].map((e) => e.textContent!.trim());
      expect(words.filter((t) => /try again|\bskip\b|^start|remove|submit|send it|pause|resume|run it again|continue|it was sent|release/i.test(t))).toEqual([]);
    }
    // the CVs Plato made: a link to check them on Plato, counted in Needs you as on Plato
    const cv = draw({ board: { ...b, counts: { ...b.counts, needs: b.counts.needs + 1 } } }).root;
    expect(cv.querySelector('#sec-needs a[href$="/jobs/review"]')!.textContent).toBe('Check the CVs on Plato');
  });

  it('a group longer than the page links to the rest on Plato; a failed job with a server problem shows its code', () => {
    const b = board();
    b.sent.total = 14;
    b.failed.items[0] = { ...b.failed.items[0]!, code: 'PL-ERR777', label: 'Didn’t go through' } as BoardRow;
    const { root } = draw({ board: b });
    expect(root.querySelector('#sec-sent .more')!.getAttribute('href')).toBe('https://app.plato.test/applications?tab=applied');
    expect(root.querySelector('#sec-sent .more')!.textContent).toBe('See all 14 on Plato');
    expect(root.querySelector('#sec-failed .ecode code')!.textContent).toBe('PL-ERR777');
  });

  it('nothing yet: one line and the way to Plato', () => {
    const empty: Board = { progress: { items: [], total: 0 }, needs: { items: [], total: 0 }, sent: { items: [], total: 0 }, failed: { items: [], total: 0 }, skipped: { items: [], total: 0 }, cvs_to_check: 0, counts: { progress: 0, needs: 0, sent: 0, failed: 0, skipped: 0 } };
    const { root, buttons } = draw({ board: empty });
    expect(root.querySelector('#summary')!.textContent).toBe('');
    expect(root.querySelector('#board-empty .intro')!.textContent).toMatch(/^No applications yet\./);
    expect(root.querySelector('#open-jobs')!.getAttribute('href')).toBe('https://app.plato.test/jobs');
    expect(buttons).toEqual([]);
  });
});

describe('panel view', () => {
  it('unpaired: asks for the code and calls pair with what was typed', () => {
    const { root, a } = draw({ status: 'unpaired' });
    const first = root.querySelector('#code-0') as HTMLInputElement;
    const paste = new Event('paste', { cancelable: true }) as Event & { clipboardData: unknown };
    paste.clipboardData = { getData: () => ' abcd-efgh ' };
    first.dispatchEvent(paste);
    expect(Array.from(root.querySelectorAll<HTMLInputElement>('.box'), (b) => b.value).join('')).toBe('ABCDEFGH');
    (root.querySelector('#link') as HTMLButtonElement).click();
    expect(a.pair).toHaveBeenCalledWith('ABCD-EFGH', expect.any(String));
  });

  it('renders listing text as text, never as HTML', () => {
    const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';
    const b = board();
    b.progress.items[0] = { ...b.progress.items[0]!, title: evil, company: evil } as BoardRow;
    b.needs.items[0] = { ...b.needs.items[0]!, title: evil, need: { kind: 'stop', text: evil } } as BoardRow;
    const { root } = draw({ board: b });
    expect(root.querySelector('img:not([referrerpolicy])')).toBeNull();
    expect(root.querySelector('script')).toBeNull();
    expect(root.textContent).toContain(evil);
  });

  it('the company tile: its logo, else its website’s icon, else initials', () => {
    const b = board();
    b.progress.items[0] = { ...b.progress.items[0]!, logo: 'https://cdn.test/logo.png' } as BoardRow;
    b.progress.items[1] = { ...b.progress.items[1]!, icon: 'https://icons.test/henkel.png' } as BoardRow;
    const tiles = [...draw({ board: b }).root.querySelectorAll('#sec-progress .av')].map((e) => e.querySelector('img')?.getAttribute('src') ?? e.textContent);
    expect(tiles).toEqual(['https://cdn.test/logo.png', 'https://icons.test/henkel.png', 'M']);
    expect(avatar(document, 'Altura Systems · Dubai').textContent).toBe('AS');
  });

  it('without access to job sites: one line and its one button, which asks Chrome', () => {
    const { root, a, buttons } = draw({ access: false });
    expect(root.querySelector('#access')!.textContent).toContain('Plato needs your OK to open job sites.');
    expect(buttons).toEqual(['Allow Plato on job sites']);
    (root.querySelector('#allow') as HTMLButtonElement).click();
    expect(a.allow).toHaveBeenCalled();
  });

  it('tells the person when no site is enabled at all, and shows queued updates and errors', () => {
    const root = document.createElement('main');
    render(document, root, { ...base(), policy: {} }, actions(), createRegistry(DEFINITIONS));
    expect(root.textContent).toContain('No sites are enabled yet');
    const shown = draw({ pendingOutbox: 2, error: 'Cannot reach Plato right now.' }).root;
    expect(shown.textContent).toContain('2 update(s) waiting');
    expect(shown.querySelector('.banner.err')?.textContent).toContain('Cannot reach');
  });
});
