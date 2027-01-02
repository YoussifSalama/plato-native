import { z } from 'zod';
import { inSource } from '../cv-template/cv-template';
import type { ResumeProfile } from '../resume/resume.types';
import {
  Facts,
  factsOf,
  HEADING,
  namesIn,
  Project,
  projectKind,
  projectLine,
  REST,
  Role,
} from './facts';
import type { Problem } from './check';
import { DATA } from './prompts';
import {
  asWritten,
  compactKey,
  numbersIn,
  numbersSaid,
  sameSkill,
} from './words';

// Step 1 of the build guide: the uploaded resume turned into FACTS, checked against its own text, and then the gaps
// filled from the Plato profile (owner, 2 Jan 2027: the CV leads, the profile only completes it).

const bullets = z.array(z.object({ id: z.string(), text: z.string() }));
// The guide's Facts type (its section 16).
export const cvSchema = z.object({
  summary: z.string(),
  contact: z.object({
    name: z.string(),
    phones: z.array(z.string()),
    email: z.string(),
    location: z.string(),
    links: z.array(z.string()),
    extra: z.array(z.string()),
  }),
  roles: z.array(
    z.object({
      id: z.string(),
      company: z.string(),
      location: z.string(),
      tools: z.array(z.string()),
      titles: z.array(
        z.object({
          title: z.string(),
          start: z.string(),
          end: z.string().nullable(),
          labels: z.array(z.string()),
        }),
      ),
      bullets,
    }),
  ),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      label: z.string(),
      tools: z.array(z.string()),
      link: z.string(),
      date: z.string(),
      bullets,
    }),
  ),
  education: z.array(
    z.object({
      id: z.string(),
      degree: z.string(),
      school: z.string(),
      location: z.string(),
      date: z.string(),
      details: z.array(z.string()),
    }),
  ),
  certifications: z.array(z.string()),
  languages: z.array(z.object({ name: z.string(), level: z.string() })),
  skills: z.array(z.string()),
  names: z.array(z.string()),
});
export type Cv = z.infer<typeof cvSchema>;

// Prompt 1 of the guide, word for word; when brackets stay is the guide author's later note (2 Jan 2027).
export const READ_RESUME = `Turn this resume into FACTS. Copy, do not improve.

- Copy every bullet, title, company, date, degree, certificate and language level word for word. Fix only broken line breaks.
- Read every column, sidebar and page.
- Split skills so each item is one skill. "ETL tools (IBM DataStage, Infor Smart Data tool)" becomes ETL, IBM DataStage and Infor Smart Data tool. Split brackets only when the main word is general like this; "AWS (EC2, S3)" and "Next.js (App Router, SSR)" stay one skill.
- If two titles share one list of bullets, make one role with two titles. Do not guess which bullet belongs to which title.
- If a heading or sub-heading explains a bullet, such as a product or client name, add it to the start of that bullet.
- Nested lists, achievements and client projects are bullets too.
- labels: only words the resume uses, such as Part-time, Freelance, Internship, Contract, Remote.
- Dates: "2025-04". Only a year: "2025". No date: "". Current: null.
- contact.location: city and country.
- contact.extra: only military service, visa status or driving licence, if written.
- names: clients, products and brands named inside the bullets.
- Give every bullet an id: r1.1, r1.2, p1.1 and so on.
- Anything not in the resume stays empty. Never guess.

If PROBLEMS are given, fix exactly those.
Return JSON that matches the Facts type.

${DATA}`;

const wordsOf = (s: string): string[] => [
  ...(s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []),
];
const squeeze = (s: string) => wordsOf(s).join('');
const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) => (k === 'id' ? [] : strings(x)))
      : [];
const plain = (n: string) => n.replace(/^0+(?=\d)/, '');

// Hobbies and "references on request" have no place in the guide's Facts, so they are not missing from them.
const ASIDE =
  /^[^\p{L}]*(?:(?:personal )?interests|hobbies(?: (?:and|&) interests)?|interests (?:and|&) hobbies|references|declaration|الاهتمامات|الهوايات|المراجع)[^\p{L}]*$/iu;
const SECTION =
  /^[^\p{L}]*(?:(?:professional|work|technical|key|core|career|academic)\s+)*(?:summary|profile|objective|experience|history|employment|skills|competencies|projects|education|qualifications|certifi[a-z]+|courses|training|languages|awards|achievements|volunteer[a-z]*|activities|publications|contact|الخبرات?|الخبرة العملية|المهارات|التعليم|اللغات|الشهادات|المشاريع|الدورات)[^\p{L}]*$/iu;
function withoutHobbies(text: string): string {
  let aside = false;
  return text
    .split('\n')
    .filter((l) => {
      if (ASIDE.test(l)) aside = true;
      else if (SECTION.test(l)) aside = false;
      return !aside;
    })
    .join('\n');
}

export interface ReadCheck {
  problems: Problem[];
  kept: number; // share of the resume's words that are in the facts
  ok: boolean; // usable: nothing invented, and as good as all of it read
}

/** Is all of the resume in the facts, and nothing else? */
export function checkRead(cv: Cv, text: string): ReadCheck {
  const problems: Problem[] = [];
  const source = squeeze(text);
  const has = (s: string) => wordsOf(s).every((w) => source.includes(w));
  const digits = text.replace(/\D/g, '');

  const c = cv.contact;
  const contact = [
    ...[c.name, c.email, c.location, ...c.links, ...c.extra].filter(
      (x) => !has(x.replace(/^https?:\/\//, '')),
    ),
    ...c.phones.filter((p) => !digits.includes(p.replace(/\D/g, ''))),
  ];
  if (contact.length)
    problems.push({
      code: 'FACTS_CONTACT',
      text: `Not in the resume: ${contact.join('; ')}. Copy the contact details exactly, or leave them empty.`,
    });

  const items = [
    ...cv.skills,
    ...cv.certifications,
    ...cv.roles.flatMap((r) => [r.company, ...r.titles.map((t) => t.title)]),
    ...cv.projects.map((p) => p.name),
    ...cv.education.flatMap((e) => [e.degree, e.school]),
    ...cv.languages.flatMap((l) => [l.name, l.level]),
  ].filter((x) => !has(x));
  const lines = [...cv.roles, ...cv.projects]
    .flatMap((u) => u.bullets.map((b) => b.text))
    .concat(cv.summary)
    .filter((b) => {
      const w = wordsOf(b);
      return w.filter((x) => source.includes(x)).length < w.length * 0.9;
    });
  const invented = [...items, ...lines];
  if (invented.length)
    problems.push({
      code: 'FACTS_INVENTED',
      text: `Not written in the resume: ${invented.map((x) => `"${x}"`).join('; ')}. Copy the resume's own words, or leave it out.`,
    });

  // ---- what was not read ----
  const all = strings(cv);
  const facts = squeeze(all.join(' '));
  const body = withoutHobbies(text)
    .replace(/\S+@\S+|(?:https?:\/\/|www\.)\S+/g, ' ')
    .replace(/\+?\d[\d\s()-]{7,}\d/g, (m) => (/(19|20)\d\d/.test(m) ? m : ' ')) // a phone number, not "2019 - 2021"
    .replace(/(?:page|-+)\s*\d+\s*(?:of|\/)\s*\d+(?:\s*-+)?/gi, ' ');
  const long = (s: string) => wordsOf(s).filter((w) => w.length > 2);
  const inFacts = (w: string) => facts.includes(w);
  const words = long(body);
  const kept = words.length ? words.filter(inFacts).length / words.length : 1;
  const lost = body.split('\n').filter((l) => {
    const w = long(l);
    return w.length > 3 && w.filter(inFacts).length < w.length * 0.6;
  });
  if (lost.length)
    problems.push({
      code: 'FACTS_TEXT',
      text: `These lines of the resume are missing. Add each where it belongs: ${lost.map((l) => `"${l.trim()}"`).join('; ')}`,
    });
  const said = new Set(all.flatMap(numbersSaid).map(plain));
  const numbers = [...new Set(numbersIn(body).map(plain))];
  // a month and a day of a date, or the number of a list, say nothing by themselves
  const gone = numbers.filter((n) => !said.has(n) && Number(n) > 12);
  if (gone.length)
    problems.push({
      code: 'FACTS_NUMBERS',
      text: `These numbers of the resume are missing: ${gone.join(', ')}. Copy the lines they are in.`,
    });
  return {
    problems,
    kept,
    ok:
      !contact.length &&
      !invented.length &&
      kept >= 0.85 &&
      gone.length <= Math.max(1, numbers.length * 0.1),
  };
}

export const READS = 3;
/**
 * The resume read and checked. Any problem goes back once; after that a line that fits no part of a resume (hobbies,
 * "references on request") no longer holds it up, but an invented or a lost one does. Null: it could not be read.
 */
export async function readCv(
  text: string,
  read: (prompt: string) => Promise<Cv>,
): Promise<{ cv: Cv | null; log: string[] }> {
  const log: string[] = [];
  let best: { cv: Cv; check: ReadCheck } | null = null;
  let problems = 'none';
  for (let t = 1; t <= READS; t++) {
    let cv: Cv;
    try {
      cv = await read(`RESUME:\n${text}\n\nPROBLEMS:\n${problems}`);
    } catch (e) {
      log.push(`read ${t}: AI_FAILED (${(e as Error).message})`);
      break;
    }
    const check = checkRead(cv, text);
    if (!check.problems.length) return { cv, log };
    log.push(
      `read ${t}: ${check.problems.map((p) => p.code).join(',')} (${Math.round(check.kept * 100)}%)`,
    );
    if (
      !best ||
      (check.ok && !best.check.ok) ||
      (check.ok === best.check.ok && check.kept > best.check.kept)
    )
      best = { cv, check };
    if (t > 1 && best.check.ok) break;
    problems = check.problems.map((p) => `- ${p.text}`).join('\n');
  }
  return { cv: best?.check.ok ? best.cv : null, log };
}

// ---- the profile completes it ----
const near = (a: string, b: string) => {
  const [x, y] = [squeeze(a), squeeze(b)];
  return !!x && !!y && (x.includes(y) || y.includes(x));
};
const span = (t: { start: string | null; end: string | null }) => [
  t.start?.slice(0, 7) ?? '',
  t.end === null ? '9999' : t.end.slice(0, 7) || (t.start ?? ''),
];
const overlap = (
  a: Role['titles'][number],
  b: Role['titles'][number],
): boolean => {
  const [[s1, e1], [s2, e2]] = [span(a), span(b)];
  return (
    !s1 || !s2 || (s1 < e2 && s2 < e1) || s1.slice(0, 4) === s2.slice(0, 4)
  );
};

/** The kind in the section title a project stands under: "FREELANCE PROJECTS" above it makes it Freelance. */
function kindAbove(text: string, name: string): string | null {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => squeeze(l).startsWith(squeeze(name)));
  for (let i = at - 1; i >= 0; i--)
    if (SECTION.test(lines[i]) || HEADING.test(lines[i].trim()))
      return projectKind(lines[i]);
  return null;
}

/**
 * The CV's facts, completed by the profile: an empty field is filled, and a job, project, skill, degree, certificate
 * or language the CV does not have at all is added whole. Where both have it the CV's own is kept, never a mix.
 */
export function completeCv(
  cv: Cv,
  text: string,
  profile: ResumeProfile,
  confirmed: string[] = [],
): Facts {
  const own = factsOf(profile, confirmed);
  const source = squeeze(text);
  const inCv = (s: string) => !!squeeze(s) && source.includes(squeeze(s));

  const roles: Role[] = cv.roles.map((r) => ({
    ...r,
    titles: r.titles.map((t) => ({ ...t, start: t.start || null })),
  }));
  // one job: the same employer at the same time, or the same title from the same month under another spelling of it
  const isOne = (a: Role, b: Role) =>
    a.titles.some((x) =>
      b.titles.some(
        (y) =>
          (near(a.company, b.company) &&
            (near(x.title, y.title) || overlap(x, y))) ||
          (near(x.title, y.title) && !!x.start && x.start === y.start),
      ),
    );
  for (const r of own.roles)
    if (!roles.some((x) => isOne(x, r))) {
      const start = r.titles[0].start ?? '';
      const at = roles.findIndex((x) => (x.titles[0].start ?? '') < start);
      roles.splice(start && at >= 0 ? at : roles.length, 0, r);
    }

  const projects: Project[] = cv.projects.map((p) => ({
    ...p,
    name: projectLine(p.name, p.label).name,
    label: projectLine(p.name, p.label).label ?? kindAbove(text, p.name),
    link: p.link || null,
  }));
  // a saved achievement with no job of its own may be a CV line in other words: it is left to the CV
  for (const p of own.projects.filter((x) => x.name !== REST))
    if (!inCv(p.name) && !projects.some((x) => near(x.name, p.name)))
      projects.push(p);

  const kind = (l: string) =>
    /linkedin|github/i.exec(l)?.[0].toLowerCase() ?? 'site';
  const links = cv.contact.links.filter((l) => /\w\.\w/.test(l)); // the word "LinkedIn" alone is no address
  const added = [
    ...roles.filter((r) => own.roles.includes(r)),
    ...projects.filter((p) => own.projects.includes(p)),
  ].flatMap((u) => u.bullets.map((b) => b.text));

  const skills = asWritten(cv.skills, text);
  for (const s of own.skills)
    // named anywhere in the CV ("Agile/Scrum"): it is not missing from it
    if (!skills.some((x) => sameSkill(x, s)) && !inSource(text, s))
      skills.push(s);
  const number = <T extends Role | Project>(list: T[], letter: string): T[] =>
    list.map((u, i) => ({
      ...u,
      id: `${letter}${i + 1}`,
      bullets: u.bullets.map((b, n) => ({
        id: `${letter}${i + 1}.${n + 1}`,
        text: b.text,
      })),
    }));
  return {
    title: cv.roles[0]?.titles[0]?.title || own.title,
    summary: cv.summary || own.summary,
    contact: {
      name: cv.contact.name || own.contact.name,
      phones: cv.contact.phones.length ? cv.contact.phones : own.contact.phones,
      email: cv.contact.email || own.contact.email,
      location: cv.contact.location || own.contact.location,
      links: [
        ...links,
        ...own.contact.links.filter(
          (l) => !links.some((x) => kind(x) === kind(l)),
        ),
      ],
      extra: cv.contact.extra,
    },
    roles: number(roles, 'r'),
    projects: number(projects, 'p'),
    skills,
    education: [
      ...cv.education,
      ...own.education.filter(
        (e) =>
          !cv.education.some(
            (x) => near(x.school, e.school) || near(x.degree, e.degree),
          ) && !inCv(e.school),
      ),
    ],
    certifications: [
      ...cv.certifications,
      ...own.certifications.filter(
        (c) =>
          !inCv(c.split(',')[0]) && !cv.certifications.some((x) => near(x, c)),
      ),
    ],
    languages: [
      ...cv.languages.map((l) => ({
        ...l,
        level:
          l.level ||
          (own.languages.find((x) => compactKey(x.name) === compactKey(l.name))
            ?.level ??
            ''),
      })),
      ...own.languages.filter(
        (l) => !cv.languages.some((x) => near(x.name, l.name)),
      ),
    ],
    names: [
      ...new Set([
        ...cv.names,
        ...namesIn(added, [...skills, ...roles.flatMap((r) => r.tools)]),
      ]),
    ],
  };
}
