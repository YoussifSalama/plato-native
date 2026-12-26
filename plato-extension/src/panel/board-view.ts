import type { Board, BoardRow } from '../core/types';
import { icon } from './icons';
import { avatar, h } from './view';

// The panel's one view (owner, 26 Dec): the Applications page of Plato in short, drawn from the very same read
// (GET /extension/v1/applications = the web's board). The same jobs, counts, steps and words as Plato: In progress, Needs
// you, Sent, Didn't go through, Skipped. Informative only: nothing here answers, decides, retries, skips or sends. A job
// that needs the seeker links to Plato, where every answer and decision is made.
export const SECTIONS = [
  { key: 'progress', tab: 'active', title: 'In progress' },
  { key: 'needs', tab: 'needs', title: 'Needs you' },
  { key: 'sent', tab: 'applied', title: 'Sent' },
  { key: 'failed', tab: 'problems', title: 'Didn’t go through' },
  { key: 'skipped', tab: 'skipped', title: 'Skipped' },
] as const;
type Key = (typeof SECTIONS)[number]['key'];

const web = (path: string) => `${__WEB_ORIGIN__}${path}`;
const out = { target: '_blank', rel: 'noreferrer' };
/** Where a job is on Plato: its own page when it has an application, else the group it is in. */
export const platoHref = (r: Pick<BoardRow, 'application_id'>, tab: string) => web(r.application_id ? `/applications/${r.application_id}` : `/applications?tab=${tab}`);

/** The words on the right of the header, from the same counts Plato shows: "2 in progress · 1 needs you". */
export function boardSummary(b: Board | null | undefined) {
  if (!b) return '';
  const c = b.counts;
  return [c.progress && `${c.progress} in progress`, c.needs && `${c.needs} need${c.needs === 1 ? 's' : ''} you`, c.sent && `${c.sent} sent`].filter(Boolean).join(' · ');
}

// The company tile as on Plato (web board-ui.tsx CompanyTile): its logo, else its website's icon, else initials.
const tile = (doc: Document, r: BoardRow) => avatar(doc, r.company, 'av', r);
const head = (doc: Document, r: BoardRow) =>
  h(doc, 'span', { class: 'bt' }, tile(doc, r), h(doc, 'span', { class: 't' }, h(doc, 'b', { text: r.title }), h(doc, 'span', { text: r.company })));

function progressCard(doc: Document, r: BoardRow) {
  return h(doc, 'div', { class: 'bcard', attrs: { 'data-key': r.key, ...(r.item_id && { 'data-item': r.item_id }) } },
    head(doc, r),
    h(doc, 'span', { class: 'bar', attrs: { 'aria-hidden': 'true' } }, h(doc, 'span', { attrs: { style: `width:${Math.max(0, Math.min(100, r.percent))}%` } })),
    h(doc, 'span', { class: 'bstep', text: r.step }));
}

function needCard(doc: Document, r: BoardRow) {
  return h(doc, 'div', { class: 'bcard need', attrs: { 'data-key': r.key, ...(r.item_id && { 'data-item': r.item_id }) } },
    head(doc, r),
    h(doc, 'p', { class: 'why', text: r.need?.text ?? 'This job needs you for one step. See it on Plato.' }),
    h(doc, 'a', { class: 'btn primary sm', href: platoHref(r, 'needs'), attrs: out }, 'Answer on Plato'));
}

function line(doc: Document, r: BoardRow, tag: string, tone: string) {
  const row = h(doc, 'div', { class: 'fl', attrs: { 'data-key': r.key, ...(r.item_id && { 'data-item': r.item_id }) } },
    tile(doc, r),
    h(doc, 'span', { class: 't' }, h(doc, 'b', { text: r.title }), h(doc, 'span', { text: ` · ${r.company}` })),
    h(doc, 'span', { class: `ftag ${tone}`, text: tag, ...(r.error && { attrs: { title: r.error } }) }));
  return r.code ? h(doc, 'div', { class: 'fl-wrap' }, row, ecode(doc, r.code)) : row;
}
// A server problem's code, to copy and send to Plato's support.
const ecode = (doc: Document, code: string) => h(doc, 'p', { class: 'ecode' }, 'Error code ', h(doc, 'code', { text: code }));

const when = (at: string) => {
  const d = new Date(at);
  return Number.isNaN(+d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

function section(doc: Document, b: Board, key: Key) {
  const s = SECTIONS.find((x) => x.key === key)!;
  const page = b[key];
  const total = b.counts[key];
  const box = h(doc, 'section', { class: `bsec ${key}`, id: `sec-${key}`, attrs: { 'aria-label': s.title } },
    h(doc, 'h2', {}, h(doc, 'span', { text: s.title }), h(doc, 'span', { class: 'n num', text: String(total) })));
  if (key === 'needs' && b.cvs_to_check)
    box.append(h(doc, 'div', { class: 'bcard need' },
      h(doc, 'span', { class: 'bt' }, h(doc, 'span', { class: 'av', attrs: { 'aria-hidden': 'true' } }, icon(doc, 'file')), h(doc, 'span', { class: 't' }, h(doc, 'b', { text: b.cvs_to_check === 1 ? '1 CV is ready to check' : `${b.cvs_to_check} CVs are ready to check` }), h(doc, 'span', { text: 'Plato applies as soon as you approve' }))),
      h(doc, 'a', { class: 'btn primary sm', href: web('/jobs/review'), attrs: out }, b.cvs_to_check === 1 ? 'Check the CV on Plato' : 'Check the CVs on Plato')));
  for (const r of page.items)
    box.append(
      key === 'progress' ? progressCard(doc, r)
      : key === 'needs' ? needCard(doc, r)
      : key === 'sent' ? line(doc, r, when(r.at) || 'Sent', 'ok')
      : line(doc, r, r.label || r.step, key === 'failed' ? 'err' : ''));
  // the rest of a group is on Plato, as its "See all"
  if (page.total > page.items.length) box.append(h(doc, 'a', { class: 'more', href: web(`/applications?tab=${s.tab}`), attrs: out }, `See all ${page.total} on Plato`));
  return box;
}

/** The panel's body: the counts, then each group that has jobs, in Plato's order. */
export function renderBoard(doc: Document, b: Board | null | undefined): Node[] {
  if (!b) return [h(doc, 'div', { class: 'skel' }), h(doc, 'div', { class: 'skel' })];
  const c = b.counts;
  if (!c.progress && !c.needs && !c.sent && !c.failed && !c.skipped)
    return [h(doc, 'section', { class: 'bempty', id: 'board-empty' },
      h(doc, 'p', { class: 'intro', text: 'No applications yet. Pick jobs on Plato and press Apply: Plato applies to them here, and each one shows on this page.' }),
      h(doc, 'a', { class: 'btn primary block', id: 'open-jobs', href: web('/jobs'), attrs: out }, 'Find jobs on Plato'))];
  const counts = h(doc, 'div', { class: 'bcounts', id: 'counts', attrs: { role: 'list' } },
    ...SECTIONS.filter((s) => s.key === 'progress' || s.key === 'needs' || s.key === 'sent' || c[s.key] > 0).map((s) =>
      h(doc, 'a', { class: `bcount ${s.key}`, href: web(`/applications?tab=${s.tab}`), attrs: { ...out, role: 'listitem', 'data-count': s.key } }, h(doc, 'b', { class: 'num', text: String(c[s.key]) }), h(doc, 'span', { text: s.title }))));
  return [counts, ...SECTIONS.filter((s) => c[s.key] > 0).map((s) => section(doc, b, s.key)),
    h(doc, 'a', { class: 'btn block', id: 'open-applications', href: web('/applications'), attrs: out }, 'Open Applications on Plato')];
}
