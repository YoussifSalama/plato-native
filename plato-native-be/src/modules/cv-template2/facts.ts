import { allowedForms, compactKey } from './words';
import type { ResumeProfile } from '../resume/resume.types';

// What the engine may say: the uploaded CV, completed by the Plato profile (read.ts), or the profile alone when there is
// no CV it can read. Code copies these; the model only orders and words the bullets, and names the ids it used.
export interface FactBullet {
  id: string;
  text: string;
}
export interface Role {
  id: string;
  company: string;
  location: string;
  // newest first; two titles that share one list of work are one role
  titles: {
    title: string;
    start: string | null;
    end: string | null; // null = current, '' = not said
    labels: string[]; // Part-time, Freelance, Internship...
  }[];
  tools: string[];
  bullets: FactBullet[];
}
export interface Project {
  id: string;
  name: string;
  label: string | null;
  tools: string[];
  link: string | null;
  bullets: FactBullet[];
}
export interface Facts {
  title: string; // their current title
  summary: string;
  contact: {
    name: string;
    phones: string[];
    email: string;
    location: string;
    links: string[];
    extra: string[];
  };
  roles: Role[];
  projects: Project[];
  skills: string[];
  education: {
    degree: string;
    school: string;
    location: string;
    date: string;
    details: string[];
  }[];
  certifications: string[];
  languages: { name: string; level: string }[];
  names: string[]; // clients, products and brands named inside the bullets
}

const GLYPH = /^\s*(?:[•●▪◦*·–—-]|\d{1,2}[.)])\s+/;

/** A description as its bullets: one per line, a wrapped line joined back, one long paragraph cut into sentences. */
export function bulletsOf(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of (text ?? '').split(/\r?\n|(?=[•●▪◦])/)) {
    const line = raw.replace(GLYPH, '').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const last = out[out.length - 1];
    if (
      last &&
      !GLYPH.test(raw) &&
      /^\p{Ll}/u.test(line) &&
      !/[.!?:;]$/.test(last)
    )
      out[out.length - 1] = `${last} ${line}`;
    else out.push(line);
  }
  return out.flatMap((b) =>
    b.length > 220 && out.length === 1
      ? b.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{Lo}])/u)
      : [b],
  );
}

// Names written with a capital inside a sentence ("for Wasel Fleet, a live ..."). A bullet typed In Title Case says
// nothing about names, so it is skipped.
export function namesIn(texts: string[], known: string[]): string[] {
  const skip = new Set(known.flatMap(allowedForms));
  const found = new Map<string, string>();
  for (const t of texts) {
    // the first word always has a capital, and a short form (VAT, SAP) says nothing either way
    const toks = t.split(/\s+/).slice(1);
    const caps = toks.filter((w) => /^\p{Lu}\p{Ll}/u.test(w)).length;
    if (toks.length > 2 && caps > toks.length / 2) continue;
    for (const m of t.matchAll(
      /(?<=[\p{Ll}\p{N},;:(]\s?)\p{Lu}[\p{L}\p{N}&'’.-]*(?:\s+\p{Lu}[\p{L}\p{N}&'’.-]*)*/gu,
    )) {
      const name = m[0].replace(/[.,'’-]+$/, '');
      const k = compactKey(name);
      if (k.length > 2 && !skip.has(k) && !found.has(k)) found.set(k, name);
    }
  }
  return [...found.values()];
}

/** The profile's results saved with no job or project of their own. */
export const REST = 'Key achievements';
const same = (a: string, b: string) => compactKey(a) === compactKey(b);
const uniq = (list: string[]) =>
  list
    .map((s) => s.trim())
    .filter((s, i, all) => s && all.findIndex((x) => same(x, s)) === i);

export function factsOf(p: ResumeProfile, confirmed: string[] = []): Facts {
  const used = new Set<string>();
  const extra = (test: (a: ResumeProfile['achievements'][number]) => boolean) =>
    p.achievements
      .filter((a) => !used.has(a.id) && test(a))
      .map((a) => {
        used.add(a.id);
        return a.metric && !a.text.includes(a.metric)
          ? `${a.text} (${a.metric})`
          : a.text;
      });
  const number = (unit: string, texts: string[]) =>
    uniq(texts).map((text, i) => ({ id: `${unit}.${i + 1}`, text }));

  // Two titles at one company saved with the same description are one role.
  const jobs: ResumeProfile['experiences'][] = [];
  for (const e of p.experiences) {
    const one = jobs.find(
      ([x]) =>
        same(x.company, e.company) &&
        !!e.description?.trim() &&
        x.description === e.description,
    );
    if (one) one.push(e);
    else jobs.push([e]);
  }
  const roles = jobs.map((titles, i): Role => {
    const id = `r${i + 1}`;
    const e = titles[0];
    return {
      id,
      company: e.company,
      location: '',
      titles: titles.map(({ title, start, end }) => ({
        title,
        start,
        end,
        labels: [],
      })),
      tools: [...new Set(titles.flatMap((x) => x.technologies))],
      bullets: number(id, [
        ...bulletsOf(e.description),
        ...extra(
          (a) => !a.projectName && !!a.company && same(a.company, e.company),
        ),
      ]),
    };
  });
  const projects = p.projects.map((x, i): Project => {
    const id = `p${i + 1}`;
    return {
      id,
      name: x.name,
      label: x.role,
      tools: x.technologies,
      link: x.url,
      bullets: number(id, [
        ...bulletsOf(x.description),
        ...bulletsOf(x.result),
        ...extra((a) => !!a.projectName && same(a.projectName, x.name)),
      ]),
    };
  });
  // Saved with no job or project of theirs: still their work, so still on the resume.
  const rest = extra(() => true);
  if (rest.length)
    projects.push({
      id: `p${projects.length + 1}`,
      name: REST,
      label: null,
      tools: [],
      link: null,
      bullets: number(`p${projects.length + 1}`, rest),
    });

  const skills = uniq([
    ...p.skills,
    ...p.skillEvidence
      .filter((e) => e.level !== 'LEARNING')
      .map((e) => e.skill),
    ...confirmed,
  ]);
  const units = [...roles, ...projects];
  return {
    title: p.headline || roles[0]?.titles[0].title || '',
    summary: p.summary,
    contact: {
      name: p.fullName,
      phones: [p.phone].filter(Boolean),
      email: p.email,
      location: p.location,
      links: [p.links.linkedin, p.links.github, p.links.portfolio].filter(
        (x): x is string => !!x,
      ),
      extra: [],
    },
    roles,
    projects,
    skills,
    education: p.educations.map((e) => ({
      degree: [e.degree, e.field].filter(Boolean).join(', '),
      school: e.institution,
      location: '',
      date: e.end ?? '',
      details: [],
    })),
    certifications: p.certifications.map((c) =>
      [c.name, c.issuer].filter(Boolean).join(', '),
    ),
    languages: p.languages.map((l) => ({
      name: l.language,
      level: l.proficiency ?? '',
    })),
    names: namesIn(
      units.flatMap((u) => u.bullets.map((b) => b.text)),
      [...skills, ...units.flatMap((u) => u.tools)],
    ),
  };
}

/** Every fact as one text, for "is this in their data". */
export const factsText = (f: Facts) =>
  [
    f.title,
    f.summary,
    ...f.skills,
    ...f.roles.flatMap((r) => [
      ...r.titles.map((t) => t.title),
      r.company,
      ...r.tools,
      ...r.bullets.map((b) => b.text),
    ]),
    ...f.projects.flatMap((p) => [
      p.name,
      p.label ?? '',
      ...p.tools,
      ...p.bullets.map((b) => b.text),
    ]),
    ...f.education.flatMap((e) => [e.degree, e.school, ...e.details]),
    ...f.certifications,
    ...f.languages.map((l) => `${l.name} ${l.level}`),
  ].join('\n');

const monthIndex = (d: string | null, now: Date) => {
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(d ?? '');
  return m
    ? Number(m[1]) * 12 + Number(m[2] ?? 1) - 1
    : now.getFullYear() * 12 + now.getMonth();
};
/** Months worked in these roles, overlapping jobs counted once. */
export function monthsIn(roles: Role[], now: Date): number {
  const spans = roles
    .flatMap((r) => r.titles)
    .filter((t) => t.start)
    .map((t) => [
      monthIndex(t.start, now),
      monthIndex(t.end === '' ? t.start : t.end, now), // an end the CV does not say adds nothing
    ])
    .filter(([a, b]) => b >= a)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let upTo = -Infinity;
  for (const [a, b] of spans) {
    total += Math.max(0, b - Math.max(a, upTo));
    upTo = Math.max(upTo, b);
  }
  return total;
}
/** "3+ years of experience"; "experience since 2026" under a year, or when the job asks for more years; null when no job has a date. */
export function experiencePhrase(
  roles: Role[],
  now: Date,
  arabic = false,
  asked: number | null = null,
): string | null {
  const starts = roles
    .flatMap((r) => r.titles)
    .map((t) => t.start?.slice(0, 4))
    .filter((y): y is string => !!y);
  if (!starts.length) return null;
  const years = Math.floor(monthsIn(roles, now) / 12);
  if (years < Math.max(1, asked ?? 0))
    return arabic
      ? `خبرة منذ ${starts.sort()[0]}`
      : `experience since ${starts.sort()[0]}`;
  return arabic
    ? `خبرة تزيد عن ${years} سنوات`
    : `${years}+ years of experience`;
}

const KIND =
  /^(freelance|personal|university|academic|college|school|graduation|part-time|full-time|internship|contract|volunteer(?:ing)?|open[- ]source|hackathon|side|client|commercial|team|training|course|حر|شخصي|جامعي|تخرج)$/i;
/** "FREELANCE PROJECTS", "Graduation project" or "Personal": the kind alone, never a heading or capitals. */
export function projectKind(label: string | null): string | null {
  const text = (label ?? '')
    .replace(/\b(?:projects?|work)\b|مشاريع|مشروع|[:()]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return KIND.test(text)
    ? text[0].toUpperCase() + text.slice(1).toLowerCase()
    : null;
}
/** A section's own title: it says nothing about one project. */
export const HEADING =
  /^(?:[\p{L}&]+\s+){0,3}(?:projects?|portfolio|experience|work|activities)$|^(?:ال)?مشاريع/iu;

/** A project's label says only what kind it is, in one or two words; what it is ("E-Wallet Backend") stays with its name. */
export function projectLine(name: string, label: string | null) {
  const kind = projectKind(label);
  const says = (label ?? '').trim();
  if (kind || !says || HEADING.test(says) || name.includes(says))
    return { name, label: kind };
  return { name: `${name} — ${says}`, label: null };
}
