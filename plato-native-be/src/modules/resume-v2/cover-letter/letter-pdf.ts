// The cover letter as a file, for a form that asks for it as an upload (owner 26 Dec): the engine's letter in the
// resume's family (resume-render.ts, "modern"): one column, real text an ATS reads, the seeker's name and contact
// on top like the CV, then the date, the company and the letter. Pure HTML here; the PDF is one call away.

export interface LetterDoc {
  name: string | null; // the seeker's full name, as the letter signs it
  contact: string[]; // email, phone (as the signature has them)
  date: string; // "26 December 2026"
  company: string;
  title: string; // the role applied for
  text: string; // the engine's letter: paragraphs, then the signature block
}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The name and contact in the signature the engine writes in code (write.ts): "Sincerely,\nName\nemail | phone". */
export function signatureOf(text: string): {
  name: string | null;
  contact: string[];
} {
  const last =
    text
      .trim()
      .split(/\n\s*\n/)
      .pop() ?? '';
  const [closing, name, reach] = last.split('\n').map((l) => l.trim());
  if (!/^(sincerely|best regards|kind regards|regards)\b/i.test(closing ?? ''))
    return { name: null, contact: [] };
  return {
    name: name || null,
    contact: (reach ?? '')
      .split('|')
      .map((x) => x.trim())
      .filter(Boolean),
  };
}

/** "Jane_Doe_Cover_Letter.pdf"; "Cover_Letter.pdf" without a name. */
export function letterFileName(name: string | null): string {
  const parts = (name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/\s+/)
    .map((p) => p.replace(/[^\p{L}\p{N}-]+/gu, ''))
    .filter(Boolean)
    .slice(0, 4);
  return `${[...parts, 'Cover', 'Letter'].join('_')}.pdf`;
}

export const letterDate = (d: Date) =>
  d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

export function letterHtml(d: LetterDoc): string {
  const blocks = d.text
    .trim()
    .split(/\n\s*\n/)
    .map((b) => `<p>${b.split('\n').map(esc).join('<br>')}</p>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.name ?? 'Cover letter')} Cover Letter</title><style>
body{font:11pt/1.5 Calibri,Carlito,Arial,Helvetica,sans-serif;color:#111;margin:0}
h1{font-size:20pt;margin:0;color:#1f3a8a}
.c{color:#444;font-size:10pt;border-bottom:1px solid #1f3a8a;padding-bottom:8px;margin-bottom:18px}
.to{margin:0 0 14px}p{margin:0 0 12px}
</style></head><body>
${d.name ? `<h1>${esc(d.name)}</h1>` : ''}<div class="c">${d.contact.map(esc).join(' | ')}</div>
<p>${esc(d.date)}</p>
<p class="to">Hiring Team<br>${esc(d.company)}<br>Re: ${esc(d.title)}</p>
<p>Dear Hiring Team,</p>
${blocks}
</body></html>`;
}
