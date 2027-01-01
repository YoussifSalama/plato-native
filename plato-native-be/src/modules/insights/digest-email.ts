import { button, esc, layout, MAIL, row } from '../mail/layout';
import { DIGEST_TOP } from './alert-rules';

export interface DigestJob {
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  posted_at: Date | null;
  // The seeker's match % (module 2); null when it could not be scored.
  fit?: number | null;
  url: string;
}

const ago = (d: Date | null, now: Date) => {
  if (!d) return '';
  const days = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

const where = (j: DigestJob) =>
  [j.remote ? 'Remote' : null, j.location].filter(Boolean).join(' · ');

const pct = (j: DigestJob) => (j.fit == null ? '' : `${j.fit}% match`);

// One digest email: the best matches first, at most DIGEST_TOP listed, the rest
// counted with a link to see them all in Plato. Plain table layout, inline
// styles: what email clients actually render.
export function digestEmail(input: {
  name: string;
  headline: string;
  jobs: DigestJob[];
  appUrl: string;
  unsubscribeUrl: string;
  cadenceLabel: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const shown = input.jobs.slice(0, DIGEST_TOP);
  const more = input.jobs.length - shown.length;
  const allUrl = `${input.appUrl}/insights`;
  const first = input.name.split(' ')[0] || 'there';
  const subject =
    input.jobs.length === 1
      ? `New job: ${input.jobs[0].title} at ${input.jobs[0].company}`
      : `${input.jobs.length} new jobs: ${input.headline}`;

  const rows = shown
    .map(
      (j) => `
      <tr><td style="padding:14px 0;border-bottom:1px solid ${MAIL.line}">
        <a href="${esc(j.url)}" style="font-size:16px;font-weight:700;color:${MAIL.ink};text-decoration:none">${esc(j.title)}</a>
        <div style="font-size:14px;color:${MAIL.text};margin-top:2px">${esc(j.company)}${where(j) ? ` · ${esc(where(j))}` : ''}</div>
        <div style="font-size:12px;color:${MAIL.soft};margin-top:2px">${pct(j) ? `<b style="color:${MAIL.brand}">${pct(j)}</b> · ` : ''}Posted ${esc(ago(j.posted_at, now))}</div>
      </td></tr>`,
    )
    .join('');

  const n = input.jobs.length;
  const grey = `color:${MAIL.soft}`;
  const html = layout({
    preview: `${input.headline}. All still open when we checked.`,
    title: `Hi ${first}, ${n === 1 ? 'a new job' : `${n} new jobs`} for you`,
    body: [
      row(
        `${esc(input.headline)}. All still open when we checked.`,
        `padding-top:8px;font-size:14px;line-height:1.6;color:${MAIL.text}`,
      ),
      rows,
      button(more > 0 ? `See all ${n} jobs` : 'Open your alerts', allUrl),
    ].join(''),
    footer: `You get this ${esc(input.cadenceLabel)} because you follow companies on Plato. <a href="${esc(allUrl)}" style="${grey}">Change alerts</a> · <a href="${esc(input.unsubscribeUrl)}" style="${grey}">Stop these emails</a>`,
  });

  const text = [
    `Hi ${first}, ${input.jobs.length} new job${input.jobs.length === 1 ? '' : 's'} for you.`,
    `${input.headline}.`,
    '',
    ...shown.map(
      (j) =>
        `- ${j.title} at ${j.company}${where(j) ? ` (${where(j)})` : ''}${pct(j) ? ` · ${pct(j)}` : ''}\n  ${j.url}`,
    ),
    '',
    more > 0 ? `${more} more: ${allUrl}` : `Your alerts: ${allUrl}`,
    `Stop these emails: ${input.unsubscribeUrl}`,
  ].join('\n');

  return { subject, html, text };
}
