import type { Board, BoardRow } from '../core/types';
import { icon } from './icons';
import { avatar, h } from './view';

// The panel's one view (owner, 26 Dec): the Applications page of Plato in short, drawn from the very same read
// (GET /extension/v1/applications = the web's board). The same jobs, counts, steps and words as Plato: In progress, Needs
// you, Sent, Didn't go through, Skipped. Informative only: nothing here answers, decides, retries, skips or sends. A job
// that needs the seeker links to Plato, where every answer and decision is made.
// The look is the owner's "Plato Apply panel" board (27 Dec): "Your job applications", "N of M sent", the job being
// applied to now, then one Job / Status table. The board's in-panel questions, "Do not apply", "Run it again" and
// "Play the run" are decisions, so they stay on Plato and are not drawn here.
export const SECTIONS = [
  { key: 'progress', tab: 'active', title: 'In progress' },
  { key: 'needs', tab: 'needs', title: 'Needs you' },
  { key: 'sent', tab: 'applied', title: 'Sent' },
  { key: 'failed', tab: 'problems', title: 'Didn’t go through' },
  { key: 'skipped', tab: 'skipped', title: 'Skipped' },
] as const;
type Key = (typeof SECTIONS)[number]['key'];
// the table's order: what waits for the seeker first, then what is moving, then what is done
const ORDER: Key[] = ['needs', 'progress', 'sent', 'failed', 'skipped'];

const web = (path: string) => `${__WEB_ORIGIN__}${path}`;
const out = { target: '_blank', rel: 'noreferrer' };
/** Where a job is on Plato: its own page when it has an application, else the group it is in. */
export const platoHref = (r: Pick<BoardRow, 'application_id'>, tab: string) => web(r.application_id ? `/applications/${r.application_id}` : `/applications?tab=${tab}`);

/** The same counts Plato shows, in words: "2 in progress · 1 needs you" (read out to screen readers as the board moves). */
export function boardSummary(b: Board | null | undefined) {
  if (!b) return '';
  const c = b.counts;
  return [c.progress && `${c.progress} in progress`, c.needs && `${c.needs} need${c.needs === 1 ? 's' : ''} you`, c.sent && `${c.sent} sent`].filter(Boolean).join(' · ');
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const total = (b: Board) => b.counts.progress + b.counts.needs + b.counts.sent + b.counts.failed + b.counts.skipped;
const isEmpty = (b: Board) => total(b) === 0;
// every job that waits is waiting on a question from its form (the board's words fit only then)
const allAsk = (b: Board) => !b.cvs_to_check && b.needs.items.length > 0 && b.needs.items.length === b.counts.needs && b.needs.items.every((r) => r.need?.kind === 'ask');
const questions = (b: Board) => b.needs.items.reduce((n, r) => n + Math.max(1, r.need?.questions?.length ?? 0), 0);

/** The line under "N of M sent", in the board's words, for where the jobs are now. */
export function boardLine(b: Board) {
  const c = b.counts;
  const need = !c.needs ? ''
    : allAsk(b) ? `${plural(c.needs, 'job is', 'jobs are')} not sent yet. The form asked something that is not in your profile. Answer on Plato and Plato sends ${c.needs === 1 ? 'it' : 'them'}.`
    : `${plural(c.needs, 'job is', 'jobs are')} not sent yet. ${c.needs === 1 ? 'It needs' : 'Each one needs'} one thing from you on Plato.`;
  if (c.progress) return need ? `Plato is filling in and sending the rest for you. ${need}` : 'Plato is filling in and sending each application for you. You do not need to do anything. If a form asks something Plato does not know, you answer it on Plato.';
  if (need) return need;
  const off = [c.failed && `${c.failed} didn’t go through`, c.skipped && `${c.skipped} skipped`].filter(Boolean).join(' and ');
  if (!off) return 'Every application went through. You can see them all in Applications on Plato.';
  return c.sent ? `${off}. The rest are in Applications on Plato.` : `${off}. You can see each one in Applications on Plato.`;
}

// The company tile as on Plato (web board-ui.tsx CompanyTile): its logo, else its website's icon, else initials.
const tile = (doc: Document, r: BoardRow, cls = 'av') => avatar(doc, r.company, cls, r);
const ids = (r: BoardRow) => ({ 'data-key': r.key, ...(r.item_id && { 'data-item': r.item_id }) });
const spinner = (doc: Document) => h(doc, 'i', { class: 'spin', attrs: { 'aria-hidden': 'true' } });
const okMark = (doc: Document) => h(doc, 'i', { class: 'okm', attrs: { 'aria-hidden': 'true' } }, icon(doc, 'check'));
// A server problem's code, to copy and send to Plato's support.
const ecode = (doc: Document, code: string) => h(doc, 'p', { class: 'ecode' }, 'Error code ', h(doc, 'code', { text: code }));

const when = (at: string) => {
  const d = new Date(at);
  return Number.isNaN(+d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

// "Applying now": each job Plato has open, its step and how far it is, in Plato's words.
function nowCard(doc: Document, rows: BoardRow[]) {
  return h(doc, 'section', { class: 'now', id: 'now', attrs: { 'aria-label': 'Applying now' } },
    h(doc, 'p', { class: 'now-h', text: 'Applying now' }),
    ...rows.map((r) => h(doc, 'div', { class: 'now-job', attrs: ids(r) },
      h(doc, 'div', { class: 'who' }, tile(doc, r, 'av lg'), h(doc, 'span', { class: 't' }, h(doc, 'b', { text: r.title }), h(doc, 'span', { text: r.company }))),
      h(doc, 'p', { class: 'now-step' }, spinner(doc), h(doc, 'span', { class: 'bstep', text: r.step }), h(doc, 'span', { class: 'pct num', text: `${Math.max(0, Math.min(100, Math.round(r.percent)))}%` })))));
}

// One line of the table: the job on the left, where it is on the right, and under it what Plato says about it.
function row(doc: Document, group: Key, r: BoardRow) {
  const working = group === 'progress' && r.stage === 'working';
  const status =
    group === 'sent' ? h(doc, 'div', { class: 'js ok', attrs: { role: 'cell' } }, okMark(doc), h(doc, 'span', { class: 'chip-t', text: 'Sent' }))
    : group === 'needs' ? h(doc, 'div', { class: 'js need', attrs: { role: 'cell' } }, h(doc, 'span', { class: 'chip-t', text: 'Not sent yet' }))
    : working ? h(doc, 'div', { class: 'js now', attrs: { role: 'cell' } }, spinner(doc), h(doc, 'span', { class: 'chip-t', text: 'Applying' }))
    : group === 'progress' ? h(doc, 'div', { class: 'js', attrs: { role: 'cell' } }, h(doc, 'span', { class: 'chip-t', text: 'In line' }))
    : h(doc, 'div', { class: `js${group === 'failed' ? ' err' : ''}`, attrs: { role: 'cell', ...(r.error && { title: r.error }) } }, h(doc, 'span', { class: 'chip-t', text: r.label || r.step }));
  // the second line: the company, and what Plato says when the chip alone does not (the date it was sent, "CV ready")
  const said = group === 'sent' ? when(r.at) : group === 'progress' && !working && r.step !== 'Next in line' ? r.step : '';
  const box = h(doc, 'div', { class: `jr ${group}${working ? ' on' : ''}`, attrs: { role: 'row', 'data-group': group, ...ids(r) } },
    h(doc, 'div', { class: 'jl' },
      h(doc, 'div', { class: 'jc', attrs: { role: 'cell' } }, tile(doc, r), h(doc, 'span', { class: 't' }, h(doc, 'b', { text: r.title }), h(doc, 'span', { class: 'co', text: said ? `${r.company} · ${said}` : r.company }))),
      status));
  if (group === 'needs')
    box.append(h(doc, 'div', { class: 'jx', attrs: { role: 'cell' } },
      h(doc, 'p', { class: 'why', text: r.need?.text ?? 'This job needs you for one step. See it on Plato.' }),
      h(doc, 'a', { class: 'go', href: platoHref(r, 'needs'), attrs: out }, 'Answer on Plato')));
  else if (r.code) box.append(h(doc, 'div', { class: 'jx', attrs: { role: 'cell' } }, ecode(doc, r.code)));
  return box;
}

// The CVs Plato made for jobs, waiting for the seeker's OK on Plato (counted in Needs you, as on Plato).
function cvRow(doc: Document, n: number) {
  return h(doc, 'div', { class: 'jr needs cv', attrs: { role: 'row', 'data-group': 'needs' } },
    h(doc, 'div', { class: 'jl' },
      h(doc, 'div', { class: 'jc', attrs: { role: 'cell' } }, h(doc, 'span', { class: 'av', attrs: { 'aria-hidden': 'true' } }, icon(doc, 'file')),
        h(doc, 'span', { class: 't' }, h(doc, 'b', { text: n === 1 ? '1 CV is ready to check' : `${n} CVs are ready to check` }), h(doc, 'span', { class: 'co', text: 'Plato applies as soon as you approve' }))),
      h(doc, 'div', { class: 'js need', attrs: { role: 'cell' } }, h(doc, 'span', { class: 'chip-t', text: 'Not sent yet' }))),
    h(doc, 'div', { class: 'jx', attrs: { role: 'cell' } }, h(doc, 'a', { class: 'go', href: web('/jobs/review'), attrs: out }, n === 1 ? 'Check the CV on Plato' : 'Check the CVs on Plato')));
}

function table(doc: Document, b: Board) {
  const box = h(doc, 'div', { class: 'jobs', id: 'jobs', attrs: { role: 'table', 'aria-label': 'Your job applications' } },
    h(doc, 'div', { class: 'jh', attrs: { role: 'row' } }, h(doc, 'span', { text: 'Job', attrs: { role: 'columnheader' } }), h(doc, 'span', { text: 'Status', attrs: { role: 'columnheader' } })));
  if (b.cvs_to_check) box.append(cvRow(doc, b.cvs_to_check));
  for (const key of ORDER) {
    const page = b[key];
    for (const r of page.items) box.append(row(doc, key, r));
    // the rest of a group is on Plato, as its "See all"
    const s = SECTIONS.find((x) => x.key === key)!;
    if (page.total > page.items.length) box.append(h(doc, 'a', { class: 'more', href: web(`/applications?tab=${s.tab}`), attrs: { ...out, 'data-group': key } }, `See all ${page.total} on Plato`));
  }
  return box;
}

/** The panel's body: "Your job applications", how many are sent, the job being applied to now, then every job. */
export function renderBoard(doc: Document, b: Board | null | undefined): Node[] {
  if (!b) return [h(doc, 'section', { class: 'board', attrs: { 'aria-busy': 'true' } }, h(doc, 'p', { class: 'eyebrow', text: 'Your job applications' }), h(doc, 'div', { class: 'skel line' }), h(doc, 'div', { class: 'skel' }), h(doc, 'div', { class: 'skel' }))];
  if (isEmpty(b))
    return [h(doc, 'section', { class: 'board bempty', id: 'board-empty' },
      h(doc, 'p', { class: 'eyebrow', text: 'Your job applications' }),
      h(doc, 'h1', { class: 'headline', text: 'No applications yet' }),
      h(doc, 'p', { class: 'sub intro', text: 'Pick jobs on Plato and press Apply. Plato applies to them here, and each one shows on this page.' }))];
  const working = b.progress.items.filter((r) => r.stage === 'working');
  return [h(doc, 'section', { class: 'board', id: 'board' },
    h(doc, 'p', { class: 'eyebrow', text: 'Your job applications' }),
    h(doc, 'h1', { class: 'headline num', id: 'headline', text: `${b.counts.sent} of ${total(b)} sent` }),
    h(doc, 'p', { class: 'sub', id: 'board-line', text: boardLine(b) }),
    working.length ? nowCard(doc, working) : null,
    table(doc, b))];
}

/** The buttons pinned under the board: only links to Plato, where every answer and decision is made. */
export function boardFooter(doc: Document, b: Board | null | undefined): HTMLElement | null {
  if (!b) return null;
  const link = (id: string, cls: string, href: string, text: string) => h(doc, 'a', { class: cls, id, href: web(href), attrs: out }, text);
  if (isEmpty(b)) return h(doc, 'div', { class: 'abar col' }, link('open-jobs', 'btn primary big', '/jobs', 'Find jobs on Plato'));
  const n = b.counts.needs;
  if (!n) return h(doc, 'div', { class: 'abar col' }, link('open-applications', 'btn primary big', '/applications', 'See my applications'));
  const q = questions(b);
  return h(doc, 'div', { class: 'abar col' },
    link('answer-on-plato', 'btn primary big', '/applications?tab=needs', allAsk(b) ? `Answer ${plural(q, 'question')} on Plato` : `See what ${n === 1 ? '1 job needs' : `${n} jobs need`} on Plato`),
    link('open-applications', 'btn text', '/applications', 'See my applications'));
}
