// @vitest-environment jsdom
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';
import type { Board, BoardRow } from '../src/core/types';
import { avatar, render, type Actions, type PanelState } from '../src/panel/view';
import { boardLine, boardSummary } from '../src/panel/board-view';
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
    const rows = (g: string) => [...root.querySelectorAll(`#jobs .jr[data-group="${g}"]`)];
    const name = (c: Element) => [c.querySelector('.t b')!.textContent, c.querySelector('.t .co')!.textContent!.split(' · ')[0]];
    const panel = {
      // "N of M sent" and the screen reader's line are Plato's counts
      counts: { ...b.counts, sent: Number(/^(\d+) of (\d+) sent$/.exec(root.querySelector('#headline')!.textContent!)![1]) },
      // each job in progress: its title and company in the table, its step in Plato's words (the "Applying now" card, or the row)
      progress: rows('progress').map((c) => [...name(c), c.classList.contains('on') ? root.querySelector(`#now [data-key="${c.getAttribute('data-key')}"] .bstep`)!.textContent : (c.querySelector('.t .co')!.textContent!.split(' · ')[1] ?? c.querySelector('.js')!.textContent!.replace('In line', 'Next in line'))]),
      needs: rows('needs').map((c) => [...name(c), c.querySelector('.why')!.textContent]),
      sent: rows('sent').map((c) => c.querySelector('.t b')!.textContent),
      failed: rows('failed').map((c) => [c.querySelector('.t b')!.textContent, c.querySelector('.js')!.textContent]),
      skipped: rows('skipped').map((c) => [c.querySelector('.t b')!.textContent, c.querySelector('.js')!.textContent]),
    };
    expect(panel).toEqual(web(b));
    const total = Object.values(b.counts).reduce((n, x) => n + x, 0);
    expect(root.querySelector('#headline')!.textContent).toBe(`${b.counts.sent} of ${total} sent`);
    // one table, what waits for the seeker first, then what is moving, then what is done
    expect([...new Set(texts(root, '#jobs .jr').map((_, i) => root.querySelectorAll('#jobs .jr')[i]!.getAttribute('data-group')))]).toEqual(['needs', 'progress', 'sent', 'failed', 'skipped']);
    expect(texts(root, '#jobs .js')).toEqual(['Not sent yet', 'Not sent yet', 'Applying', 'In line', 'In line', 'Sent', 'Posting closed', 'Skipped']);
    expect(root.querySelector('#summary')!.textContent).toBe('3 in progress · 2 need you · 1 sent');
    expect(boardSummary(null)).toBe('');
  });

  it('in progress shows Plato’s step and how far it is: “Filling the form · 80%”, “CV ready, next in line”', () => {
    const { root } = draw();
    // the job Plato has open: "Applying now", its step and percent, and its row marked Applying
    expect(texts(root, '#now .now-job .t b')).toEqual(['Frontend Engineer']);
    expect(texts(root, '#now .bstep')).toEqual(['Filling the form']);
    expect(texts(root, '#now .pct')).toEqual(['80%']);
    expect(root.querySelector('#now .spin')).not.toBeNull();
    expect(root.querySelector('#jobs .jr.on .js')!.textContent).toBe('Applying');
    // the jobs in line keep Plato's words where the chip alone does not say them
    expect(texts(root, '#jobs .jr[data-group="progress"]:not(.on) .co')).toEqual(['Henkel · CV ready, next in line', 'MigrationIT']);
    // every job Plato has open shows in the card (a batch runs several at once)
    const b = board();
    b.progress.items[1] = { ...b.progress.items[1]!, stage: 'working', step: 'Opening the job page', percent: 60 } as BoardRow;
    expect(texts(draw({ board: b }).root, '#now .bstep')).toEqual(['Filling the form', 'Opening the job page']);
    // nothing open: no card
    b.progress = { items: [], total: 0 };
    b.counts.progress = 0;
    expect(draw({ board: b }).root.querySelector('#now')).toBeNull();
  });

  it('the line under “N of M sent” says where the jobs are, in the board’s words', () => {
    const b = board();
    expect(boardLine(b)).toBe('Plato is filling in and sending the rest for you. 2 jobs are not sent yet. Each one needs one thing from you on Plato.');
    const asks = { ...b, needs: { items: [b.needs.items[1]!], total: 1 }, counts: { ...b.counts, needs: 1 } };
    expect(boardLine(asks)).toBe('Plato is filling in and sending the rest for you. 1 job is not sent yet. The form asked something that is not in your profile. Answer on Plato and Plato sends it.');
    const idle = { ...asks, progress: { items: [], total: 0 }, counts: { ...asks.counts, progress: 0 } };
    expect(boardLine(idle)).toMatch(/^1 job is not sent yet\./);
    const running = { ...b, needs: { items: [], total: 0 }, counts: { ...b.counts, needs: 0 } };
    expect(boardLine(running)).toMatch(/^Plato is filling in and sending each application for you\. You do not need to do anything\./);
    const done = { ...running, progress: { items: [], total: 0 }, counts: { ...running.counts, progress: 0 } };
    expect(boardLine(done)).toBe('1 didn’t go through and 1 skipped. The rest are in Applications on Plato.');
    expect(boardLine({ ...done, counts: { ...done.counts, failed: 0, skipped: 0 } })).toBe('Every application went through. You can see them all in Applications on Plato.');
  });

  it('the button under the board only links to Plato: the jobs that need you, else Applications', () => {
    const b = board();
    const { root } = draw();
    const answer = root.querySelector('#answer-on-plato')!;
    expect(answer.textContent).toBe('See what 2 jobs need on Plato');
    expect(answer.getAttribute('href')).toBe('https://app.plato.test/applications?tab=needs');
    expect(answer.getAttribute('target')).toBe('_blank');
    expect(root.querySelector('#open-applications')!.getAttribute('href')).toBe('https://app.plato.test/applications');
    // every job waits on its form's questions: the board's "Answer N questions"
    const asks = { ...b, needs: { items: [b.needs.items[1]!], total: 1 }, counts: { ...b.counts, needs: 1 } };
    expect(draw({ board: asks }).root.querySelector('#answer-on-plato')!.textContent).toBe('Answer 1 question on Plato');
    // nothing waits for the seeker: one button, to Applications
    const none = draw({ board: { ...b, needs: { items: [], total: 0 }, counts: { ...b.counts, needs: 0 } } }).root;
    expect(none.querySelector('#answer-on-plato')).toBeNull();
    expect(none.querySelector('.abar #open-applications')!.textContent).toBe('See my applications');
  });

  it('needs you: the plain reason, the error code of a server problem, and only a link to answer on Plato', () => {
    const { root } = draw();
    const cards = [...root.querySelectorAll('#jobs .jr[data-group="needs"]')];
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
    expect(draw({ board: b }).root.querySelector('#jobs .jr[data-group="needs"] a')!.getAttribute('href')).toBe('https://app.plato.test/applications/app123');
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
    expect(cv.querySelector('#jobs .jr[data-group="needs"] a[href$="/jobs/review"]')!.textContent).toBe('Check the CVs on Plato');
  });

  it('a group longer than the page links to the rest on Plato; a failed job with a server problem shows its code', () => {
    const b = board();
    b.sent.total = 14;
    b.failed.items[0] = { ...b.failed.items[0]!, code: 'PL-ERR777', label: 'Didn’t go through' } as BoardRow;
    const { root } = draw({ board: b });
    expect(root.querySelector('#jobs .more[data-group="sent"]')!.getAttribute('href')).toBe('https://app.plato.test/applications?tab=applied');
    expect(root.querySelector('#jobs .more[data-group="sent"]')!.textContent).toBe('See all 14 on Plato');
    expect(root.querySelector('#jobs .jr[data-group="failed"] .ecode code')!.textContent).toBe('PL-ERR777');
    expect(root.querySelector('#jobs .jr[data-group="failed"] .js')!.textContent).toBe('Didn’t go through');
  });

  it('nothing yet: one line and the way to Plato', () => {
    const empty: Board = { progress: { items: [], total: 0 }, needs: { items: [], total: 0 }, sent: { items: [], total: 0 }, failed: { items: [], total: 0 }, skipped: { items: [], total: 0 }, cvs_to_check: 0, counts: { progress: 0, needs: 0, sent: 0, failed: 0, skipped: 0 } };
    const { root, buttons } = draw({ board: empty });
    expect(root.querySelector('#summary')!.textContent).toBe('');
    expect(root.querySelector('#board-empty .headline')!.textContent).toBe('No applications yet');
    expect(root.querySelector('#board-empty .intro')!.textContent).toMatch(/^Pick jobs on Plato and press Apply\./);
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
    const tiles = [...draw({ board: b }).root.querySelectorAll('#jobs .jr[data-group="progress"] .av')].map((e) => e.querySelector('img')?.getAttribute('src') ?? e.textContent);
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
