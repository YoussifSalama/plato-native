import { chromium } from 'playwright-core';
import { titlesOf } from './resume-checks';
import { ResumeDoc } from './resume.types';

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
// One date format everywhere, the one ATS parsers read best: "Mar 2019" (a bare year stays a year).
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
export const month = (d: string | null) => {
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(d ?? '');
  if (!m) return d ?? '';
  const mm = m[2] ? MONTHS[Number(m[2]) - 1] : undefined;
  return mm ? `${mm} ${m[1]}` : m[1];
};

// template2 writes the month in full ("April 2025"), in the resume's language.
const fullMonth = (d: string | null, rtl?: boolean) => {
  const m = /^(\d{4})-(\d{2})/.exec(d ?? '');
  return m
    ? `${new Date(Date.UTC(+m[1], +m[2] - 1)).toLocaleString(rtl ? 'ar-EG' : 'en', { month: 'long', timeZone: 'UTC' })} ${m[1]}`
    : month(d);
};
// A web address as a link, for template2; anything else as text.
const linked = (s: string) =>
  /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(s)
    ? `<a href="${esc(/^https?:/i.test(s) ? s : `https://${s}`)}">${esc(s)}</a>`
    : /^\S+@\S+$/.test(s)
      ? `<a href="mailto:${esc(s)}">${esc(s)}</a>`
      : /^\+?[\d\s()-]+$/.test(s)
        ? `<span dir="ltr">${esc(s)}</span>` // a phone number keeps its order on an Arabic page
        : esc(s);

// Both templates are parser-safe by construction: one column, real text,
// standard headings, no tables, images or header/footer content. They differ
// only in typography and one accent colour.
const STYLE = {
  classic: { font: 'Arial,Helvetica,sans-serif', accent: '#111', rule: '#999' },
  modern: {
    font: 'Calibri,Carlito,Arial,Helvetica,sans-serif', // standard fonts an ATS reads
    accent: '#1f3a8a',
    rule: '#1f3a8a',
  },
} as const;

export function resumeHtml(d: ResumeDoc): string {
  const s = STYLE[d.template];
  const size = d.compact ? '10pt' : '11pt';
  const section = (key: (typeof d.sections)[number], body: string) =>
    body ? `<h2>${titlesOf(d)[key]}</h2>${body}` : '';
  const list = (bullets: string[]) =>
    bullets.length
      ? `<ul>${bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`
      : '';

  // Grouped skills (template2), true to the list: one removed by hand is not drawn, one added joins the last group.
  const grouped = (d.skillGroups ?? [])
    .map((g) => ({
      ...g,
      skills: g.skills.filter((x) => d.skills.includes(x)),
    }))
    .filter((g) => g.skills.length);
  const added = d.skills.filter(
    (x) => !grouped.some((g) => g.skills.includes(x)),
  );
  if (grouped.length) grouped[grouped.length - 1].skills.push(...added);
  // template2 prints an entry as two lines: what it is in bold, then where and when.
  const stacked = !!d.skillGroups;
  const entry = (
    title: string,
    under: (string | null | undefined)[],
    bullets: string[],
  ) =>
    `<div class="e"><b>${esc(title)}</b>${
      under.some(Boolean)
        ? `<div class="u">${under
            .filter((x): x is string => !!x)
            .map(linked)
            .join(' | ')}</div>`
        : ''
    }</div>${list(bullets)}`;
  const place = (name: string, where?: string | null) =>
    [name, where].filter(Boolean).join(', ');
  const dates = (e: { start: string | null; end: string | null }) =>
    stacked
      ? // what the profile says and no more: no date saved, no date shown
        [
          fullMonth(e.start, d.rtl),
          e.end !== null
            ? fullMonth(e.end, d.rtl)
            : e.start && (d.rtl ? 'حتى الآن' : 'Present'),
        ]
          .filter(Boolean)
          .join(' - ')
      : `${e.start ? `${month(e.start)} – ` : ''}${e.end ? month(e.end) : 'Present'}`;

  const body: Record<(typeof d.sections)[number], string> = {
    summary: d.summary ? `<p>${esc(d.summary)}</p>` : '',
    skills:
      (grouped.length
        ? grouped
            .map(
              (g) =>
                `<p><b>${esc(g.name)}:</b> ${g.skills.map(esc).join(', ')}</p>`,
            )
            .join('')
        : d.skills.length
          ? `<p>${d.skills.map(esc).join(', ')}</p>`
          : '') +
      (d.learning.length
        ? `<p>Currently learning: ${d.learning.map(esc).join(', ')}</p>`
        : ''),
    experience: d.experiences
      .map((e) =>
        stacked
          ? entry(e.title, [place(e.company, e.location), dates(e)], e.bullets)
          : `<div class="row"><span><b>${esc(e.title)}</b>, ${esc(e.company)}</span><span>${dates(e)}</span></div>${list(e.bullets)}`,
      )
      .join(''),
    projects: d.projects
      .map((p) =>
        stacked
          ? entry(p.name, [p.role, p.tools?.join(', '), p.url], p.bullets)
          : `<div class="row"><span><b>${esc(p.name)}</b>${p.role ? `, ${esc(p.role)}` : ''}</span>${p.url ? `<span>${esc(p.url)}</span>` : ''}</div>${list(p.bullets)}`,
      )
      .join(''),
    education: d.educations
      .map((e) =>
        stacked
          ? entry(
              [e.degree, e.field].filter(Boolean).join(', '),
              [place(e.institution, e.location), fullMonth(e.end, d.rtl)],
              e.details ?? [],
            )
          : `<div class="row"><span><b>${esc(e.degree)}${e.field ? `, ${esc(e.field)}` : ''}</b>, ${esc(e.institution)}</span><span>${month(e.end)}</span></div>`,
      )
      .join(''),
    certifications: d.certifications
      .map(
        (c) =>
          `<div>${esc(c.name)}${c.issuer ? `, ${esc(c.issuer)}` : ''}</div>`,
      )
      .join(''),
    languages: d.languages.length
      ? `<p>${d.languages.map((l) => `${esc(l.language)}${l.proficiency ? ` (${esc(l.proficiency)})` : ''}`).join(', ')}</p>`
      : '',
  };
  const contact = [
    ...d.contact,
    ...(d.nationality ? [`Nationality: ${d.nationality}`] : []),
  ];

  return `<!doctype html><html${d.rtl ? ' lang="ar" dir="rtl"' : ''}><head><meta charset="utf-8"><title>${esc(d.name)} Resume</title><style>
body{font:${size}/1.4 ${s.font};color:#111;margin:0}
h1{font-size:20pt;margin:0;color:${s.accent}}
h2{font-size:11pt;text-transform:uppercase;letter-spacing:.04em;color:${s.accent};border-bottom:1px solid ${s.rule};margin:${d.compact || d.tight ? '10px' : '14px'} 0 6px}
.h{font-size:12pt;font-weight:600;margin:2px 0}.c{color:#444;font-size:10pt}.row{display:flex;justify-content:space-between;gap:12px;margin-top:6px}
.e{margin-top:7px;break-inside:avoid;break-after:avoid}.u{color:#444;font-size:10pt}li{break-inside:avoid}h2{break-after:avoid}
ul{margin:4px 0 0;margin-inline-start:18px;padding:0}a{color:inherit;text-decoration:none}p{margin:0}
</style></head><body>
<h1>${esc(d.name)}</h1>${d.headline ? `<div class="h">${esc(d.headline)}</div>` : ''}<div class="c">${contact.map(stacked ? linked : esc).join(' | ')}</div>
${d.sections.map((k) => section(k, body[k])).join('')}
</body></html>`;
}

export async function resumePdf(
  d: ResumeDoc,
  browserChannel: string,
): Promise<Buffer> {
  return htmlPdf(
    resumeHtml(d),
    browserChannel,
    d.compact || d.tight ? '11mm' : '16mm',
  );
}

/** An HTML page as an A4 PDF with real text (the resume, the cover letter). */
export async function htmlPdf(
  html: string,
  browserChannel: string,
  margin = '16mm',
): Promise<Buffer> {
  // In the API image (Alpine) Chrome cannot be installed: the distro's Chromium is, at CHROMIUM_PATH
  // (Dockerfile). No sandbox there: the container runs as a non-root user without user namespaces.
  // Locally: the Chrome channel, as before.
  const path = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch({
    ...(path
      ? { executablePath: path, args: ['--no-sandbox'] }
      : { channel: browserChannel }),
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    return await page.pdf({
      format: 'A4',
      margin: { top: margin, bottom: margin, left: margin, right: margin },
    });
  } finally {
    await browser.close().catch(() => undefined);
  }
}
