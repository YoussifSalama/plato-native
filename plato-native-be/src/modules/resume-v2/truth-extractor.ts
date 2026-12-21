import { skillsIn } from './terms';

// ENGINE 1: Truth Extractor. 0 AI tokens. The original CV text -> facts, each with the exact CV line
// that proves it. Section headings, date ranges and numbers by regex; skills by the dictionary
// (terms.ts). A fact whose proof line is not in the CV is dropped.

export type FactType =
  | 'skill'
  | 'experience'
  | 'number'
  | 'education'
  | 'contact'
  | 'language'
  | 'project';
export interface Fact {
  fact_id: string;
  type: FactType;
  value: string;
  proof_line: string; // copied from the CV text
  company: string | null;
  date: string | null; // the date range as the CV writes it
}
export interface Job {
  title: string;
  company: string;
  date: string;
}
export interface TruthResult {
  facts: Fact[];
  jobs: Job[]; // in CV order (newest first in a normal CV)
  sections: string[]; // headings found, in order
  name: string | null; // the CV's first line
  contact: Contact; // as the CV writes it, never reworded
  projects: { title: string; link: string | null }[]; // bullets: experience facts with company === title
  education: { school: string; note: string | null; lines: string[] }[];
  languages: string[];
}
export interface Contact {
  email: string | null;
  phone: string | null;
  linkedin: string | null;
  city: string | null;
}

const HEADINGS: [RegExp, string][] = [
  [
    /^(professional |work |relevant |clinical |teaching |nursing |industry |practical |field )?(experiences?|employment( history)?|work history|career history)$/i,
    'experience',
  ],
  [
    /^((technical|core|key|professional|relevant|clinical|computer|hard|main|additional) )?(skills|competenc(ies|es)|expertise|tech stack|technologies)( & tools| and tools| & expertise| and expertise)?$|^areas of expertise$|^(it|software|computer) skills$/i,
    'skills',
  ],
  [/^(education|academic background|qualifications)$/i, 'education'],
  [
    /^(personal |key |selected |freelance |side |academic )?projects$/i,
    'projects',
  ],
  [
    /^((professional )?certifications?|certificates|licen[sc]es( (&|and) certifications)?|(training )?courses|training)$/i,
    'certifications',
  ],
  [/^languages$/i, 'languages'],
  [/^(professional )?(summary|profile|about( me)?|objective)$/i, 'summary'],
  [/^(achievements|awards|honou?rs)$/i, 'achievements'],
  [/^(volunteer(ing)?|activities|interests)$/i, 'other'],
];
export const sectionOf = (line: string) => {
  const t = line.replace(/[:•|]+$/, '').trim();
  if (t.length > 40) return null;
  return HEADINGS.find(([re]) => re.test(t))?.[1] ?? null;
};

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DATE = `(?:${MONTH}\\s*\\d{4}|\\d{1,2}[/.]\\d{4}|\\d{4})`;
export const RANGE = new RegExp(
  `${DATE}\\s*(?:[–—-]+|to)\\s*(?:${DATE}|present|current|now|today)`,
  'i',
);
const BULLET = /^[•▪●◦‣\-*–·]\s*/;

const GLUE =
  /^(to|with|and|or|in|on|of|for|from|by|at|the|a|an|per|across|over|under|than|as|into|via)$/i;
/** Numbers stated in a line, each with the word after it for context ("70%", "10 modules", "4.7/5"). */
export function numbersIn(line: string): string[] {
  const out: string[] = [];
  const re =
    /(?<![\w.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)((?:\s*[–-]\s*\d+(?:\.\d+)?)?(?:\/\d+)?)(\s*%|\+|(?:-|\s)(?:[a-z]+))?/gi;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const num = m[1] + m[2];
    // A year is not a result.
    if (/^(19|20)\d{2}$/.test(num)) continue;
    // Keep the unit when it says what was counted ("10 modules", "35%"), not a joining word ("58 to").
    const unit = m[3] && !GLUE.test(m[3].trim().replace(/^-/, '')) ? m[3] : '';
    out.push((num + unit).trim());
  }
  return out;
}

// "Full Stack Developer | Acme", "Acme — Full Stack Developer", "Developer at Acme".
function titleAndCompany(
  header: string,
  next: string | undefined,
): { title: string; company: string } {
  const parts = header
    .split(/\s+[|–—-]\s+|\s+at\s+|\s*,\s+(?=[A-Z])|\s{3,}/)
    .map((x) => x.trim())
    .filter(Boolean);
  const org = (s: string) => s.split(/\s+·\s+/)[0].trim();
  if (parts.length >= 2) return { title: parts[0], company: org(parts[1]) };
  // "Developer · Acme Cairo · Full-time"
  const dots = header.split(/\s+·\s*/).filter(Boolean);
  if (dots.length >= 2) return { title: dots[0], company: dots[1].trim() };
  // Title on the date line, company on the next one (or the other way round): the next line.
  return {
    title: parts[0] ?? '',
    company: next && !BULLET.test(next) && !RANGE.test(next) ? org(next) : '',
  };
}

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
const PHONE = /\+?\d[\d\s().-]{6,}\d/;
const LINKEDIN = /(https?:\/\/)?(www\.)?linkedin\.com\/[^\s|,]+/i;
const CITY = /^\p{Lu}[\p{L} .'-]+(,\s*\p{Lu}[\p{L} .'-]+)?$/u;
// The text of a link in the header ("Portfolio · GitHub · LinkedIn"), not a place.
const LINK_LABEL =
  /^(linked ?in|git ?hub|git ?lab|behance|dribbble|portfolio|website|blog|medium|twitter|facebook|instagram|kaggle|stack ?overflow|e-?mail|phone|resume|cv)$/i;
const SCHOOL =
  /universit|college|institut|school|academy|centre|center|faculty/i;

// A project written as one sentence: "Margins (freelance) — property platform with an in-app CMS and a 5-step". The
// name, and the start of its description. A PDF that lost the dash leaves two spaces; then the name must look like one.
function projectSentence(raw: string): { title: string; text: string } | null {
  const m = raw.trim().match(/^(\p{Lu}.{1,79}?)(\s+[—–]\s+| {2,})(\S.*)$/u);
  if (!m || raw.includes('\t') || RANGE.test(raw)) return null;
  const text = m[3].replace(/\s+/g, ' ');
  // A short tail is part of the name: "Margins — Real-Estate Developer Platform".
  if (text.split(' ').length < 6) return null;
  // A bracket the line never closes is dropped from the name.
  const title = m[1].replace(/\s*\([^)]*$/, '').trim();
  const named = title
    .replace(/\s*\(.*$/, '')
    .split(/\s+/)
    .every((w) => /^[\p{Lu}\d&]/u.test(w) || GLUE.test(w));
  return title && (/[—–]/.test(m[2]) || named) ? { title, text } : null;
}

// Some PDFs map their dashes, brackets and bullets to private characters nobody can read. By where one stands: a
// bullet at the start of a line, a dash between spaces or digits; anywhere else it is dropped.
const readable = (text: string) =>
  text
    .replace(/^[^\S\n]*[\uE000-\uF8FF]+[^\S\n]+/gm, '• ')
    .replace(/(?<=\d)[\uE000-\uF8FF](?=\d)|(?<=\s)[\uE000-\uF8FF](?=\s)/g, '–')
    .replace(/[\uE000-\uF8FF]/g, '');

export function extractFacts(cvText: string): TruthResult {
  // Tabs kept apart: a PDF row "Cairo University<TAB>GPA 3.2/4.0" is two cells.
  const rows = readable(cvText)
    .split(/\r?\n/)
    .map((raw) => ({
      raw,
      line: raw.replace(/\s+/g, ' ').trim(),
      cells: raw
        .split(/\t+/)
        .map((c) => c.replace(/\s+/g, ' ').trim())
        .filter(Boolean),
    }))
    .filter((r) => r.line);
  const lines = rows.map((r) => r.line);
  const facts: Fact[] = [];
  const jobs: Job[] = [];
  const sections: string[] = [];
  let name: string | null = null;
  const contact: Contact = {
    email: null,
    phone: null,
    linkedin: null,
    city: null,
  };
  const projects: TruthResult['projects'] = [];
  const education: TruthResult['education'] = [];
  const languages: string[] = [];
  let section = 'header';
  let job: Job | null = null;
  let n = 0;
  const add = (type: FactType, value: string, proof: string) => {
    facts.push({
      fact_id: `f${++n}`,
      type,
      value,
      proof_line: proof,
      company: job?.company ?? null,
      date: job?.date || null,
    });
  };

  // Experience bullets: wrapped PDF lines joined back into one bullet before they become facts.
  const bullets: { text: string; job: Job | null }[] = [];
  let open: { text: string; job: Job | null } | null = null;
  const flush = () => {
    if (open) bullets.push(open);
    open = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sec = sectionOf(line);
    if (sec) {
      flush();
      section = sec;
      sections.push(sec);
      job = null;
      continue;
    }
    if (section === 'header') {
      if (i === 0 && !EMAIL.test(line) && !/\d/.test(line)) name = line;
      for (const part of line.split(/\s*\|\s*/)) {
        const set = (k: keyof Contact, v: string | undefined) => {
          if (!v || contact[k]) return;
          contact[k] = v.trim();
          add('contact', v.trim(), line);
        };
        set('email', part.match(EMAIL)?.[0]);
        set('linkedin', part.match(LINKEDIN)?.[0]);
        if (!EMAIL.test(part) && !/[a-z]\.[a-z]/i.test(part))
          set('phone', part.match(PHONE)?.[0]);
        if (
          i > 0 &&
          !part.includes(':') &&
          CITY.test(part) &&
          !LINK_LABEL.test(part.trim())
        )
          set('city', part);
      }
      continue;
    }
    if (
      section === 'projects' &&
      !BULLET.test(line) &&
      (!open || /[.!?]$/.test((open as { text: string }).text))
    ) {
      const p = projectSentence(rows[i].raw);
      if (p) {
        flush();
        job = { title: p.title, company: p.title, date: '' };
        projects.push({ title: p.title, link: null });
        add('project', p.title, line);
        open = { text: p.text, job }; // its next lines join it
        continue;
      }
    }
    // A project with no dates: "Margins — Real-Estate Developer Platform<TAB>margins-development.vercel.app".
    if (
      section === 'projects' &&
      !BULLET.test(line) &&
      /\s[—–]\s/.test(rows[i].cells[0]) &&
      (!open || /[.!?]$/.test((open as { text: string }).text))
    ) {
      flush();
      const title = rows[i].cells[0];
      const rest = rows[i].cells.slice(1).join(' ');
      const link = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(rest)
        ? rest
        : null;
      job = { title, company: title, date: '' };
      projects.push({ title, link });
      add('project', title, line);
      for (const sk of skillsIn(rest)) add('skill', sk, line);
      continue;
    }
    if (section === 'experience' || section === 'projects') {
      const range = line.match(RANGE);
      if (range) {
        flush();
        const header = line
          .replace(range[0], '')
          .replace(/[|,–—-]\s*$/, '')
          .trim();
        // Header text on the line before the dates when the date line has none.
        const prev = lines[i - 1];
        const usePrev =
          !header && prev && !BULLET.test(prev) && !sectionOf(prev);
        const { title, company } = titleAndCompany(
          usePrev ? prev : header,
          lines[i + 1],
        );
        job = { title, company, date: range[0] };
        if (section === 'experience') jobs.push(job);
        else projects.push({ title: title || company, link: null });
        if (!usePrev && company && lines[i + 1]?.startsWith(company)) i++; // company line consumed
        continue;
      }
      if (!job) continue;
      const stack = skillsIn(line);
      // A stack line: short comma-separated items, mostly skills ("Next.js, TypeScript, MongoDB, Tiptap").
      if (
        stack.length >= 3 &&
        line.replace(/[^,]/g, '').length >= 2 &&
        !/[.;]$/.test(line) &&
        line.split(',').every((p) => p.trim().split(' ').length <= 3)
      ) {
        flush();
        for (const s of stack) add('skill', s, line);
        continue;
      }
      if (BULLET.test(line) || !open || /[.!?]$/.test(open.text)) {
        flush();
        open = { text: line.replace(BULLET, ''), job };
      } else open.text += ' ' + line; // a wrapped line
      continue;
    }
    if (section === 'education') {
      const text = line.replace(BULLET, '');
      const last = education[education.length - 1];
      if (!last || rows[i].cells.length > 1 || SCHOOL.test(rows[i].cells[0])) {
        const [school, ...note] = rows[i].cells.map((c) =>
          c.replace(BULLET, ''),
        );
        education.push({ school, note: note.join(' ') || null, lines: [] });
        add('education', text, line);
      } else if (
        last.lines.length &&
        !/[.!?)]$/.test(last.lines[last.lines.length - 1]) &&
        /^[a-z0-9]/.test(text)
      ) {
        // A wrapped line ("... scored" / "98/100."): one line again, one fact.
        last.lines[last.lines.length - 1] += ' ' + text;
        const f = facts[facts.length - 1];
        f.value = f.proof_line = last.lines[last.lines.length - 1];
      } else {
        last.lines.push(text);
        add('education', text, text);
      }
      continue;
    }
    if (section === 'languages') {
      for (const l of line.split(/\s+[·•|]\s+|\s*[,;]\s*/).filter(Boolean)) {
        languages.push(l);
        add('language', l, line);
      }
      continue;
    }
    // Skills: every dictionary skill a skills line names.
    if (
      section === 'skills' ||
      section === 'certifications' ||
      section === 'summary'
    )
      for (const s of skillsIn(line)) add('skill', s, line);
  }
  flush();

  for (const b of bullets) {
    job = b.job;
    // A bullet with no bullet mark can hold several sentences: one fact each.
    const parts = b.text
      .split(/(?<=[.!?])\s+(?=[A-Z])/)
      .filter((x) => x.length > 3);
    for (const p of parts) {
      add('experience', p, p);
      for (const num of numbersIn(p)) add('number', num, p);
      for (const s of skillsIn(p)) add('skill', s, p);
    }
  }

  // Keep one skill fact per skill: the skills-section line first, else the first bullet that names it.
  const seen = new Set<string>();
  const kept = facts.filter((f) => {
    if (f.type !== 'skill') return true;
    if (seen.has(f.value)) return false;
    seen.add(f.value);
    return true;
  });
  // No proof line in the CV, no fact. (Joined wrapped lines are checked word by word.)
  const flat = lines.join(' ');
  return {
    facts: kept.filter((f) => f.proof_line && flat.includes(f.proof_line)),
    jobs,
    sections,
    name,
    contact,
    projects,
    education,
    languages,
  };
}
