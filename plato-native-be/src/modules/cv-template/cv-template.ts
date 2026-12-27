import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import { metered } from '../usage/usage';

// The CV engine built from the manager's template, and nothing else: its sections in its order, its
// "Step 1/2/3" for matching a job post, its "BEFORE YOU SEND IT" list as code checks. It shares no
// rule with resume-v2 (that engine stays as it is). One more rule is the owner's: never invent a fact.

// A whole CV in one call under ~25 rules: the mini model that follows long instructions best.
export const CV_MODEL = 'gpt-4.1-mini';

// ---------- Step 1: read the job post ----------

export const postSchema = z.object({
  job_title: z.string(),
  years: z.string().nullable(),
  must_have: z.array(z.string()),
  nice_to_have: z.array(z.string()),
  duties: z.array(z.string()),
  languages: z.array(z.string()),
  location: z.string().nullable(),
  work_type: z.string().nullable(),
  certificates: z.array(z.string()),
  asks_gpa: z.boolean(),
});
export type Post = z.infer<typeof postSchema>;

export interface JobPost {
  title: string;
  company: string;
  description: string;
  location: string | null;
  work_type: string | null;
}

const READ_POST = `Read the job post and pull out its important words, exactly as the post writes them.
job_title: the job title word for word (no company, no place, nothing added). Use the post's title line unless the text names the role differently.
years: the years of experience asked, as written ("3+ years"); null if none.
must_have: every required skill, tool, software, method or area of knowledge, each 1-5 words, spelled the post's way (if it writes React.js, keep React.js), in the post's order.
nice_to_have: skills the post calls a plus, preferred or nice to have, spelled its way.
duties: the 3-8 main duties, short, in the post's own words.
languages: languages asked, as written ("Good English").
location: the job's city and country; null if none. work_type: on-site, hybrid or remote as written; null if none.
certificates: every certificate the post names, full name as written.
asks_gpa: true only if the post asks for a GPA or grades.`;

// ---------- the CV ----------

const LEVELS = [
  'Native',
  'Fluent',
  'Professional',
  'Intermediate',
  'Basic',
] as const;
const str = z.string();
const opt = z.string().nullable();
export const cvSchema = z.object({
  stage: z.enum([
    'student',
    'recent_graduate',
    'career_changer',
    'experienced',
  ]),
  summary: str,
  skills: z.array(z.object({ group: str, items: z.array(str) })),
  experience: z.array(
    z.object({
      title: str,
      company: str,
      city: opt,
      country: opt,
      start: str,
      end: str,
      bullets: z.array(str),
    }),
  ),
  projects: z.array(
    z.object({ name: str, context: str, date: opt, bullets: z.array(str) }),
  ),
  education: z.array(
    z.object({
      degree: str,
      major: opt,
      university: str,
      city: opt,
      country: opt,
      date: opt,
      gpa: opt,
    }),
  ),
  certifications: z.array(z.object({ name: str, issuer: opt, date: opt })),
  languages: z.array(z.object({ language: str, level: z.enum(LEVELS) })),
});
export type CvBody = z.infer<typeof cvSchema>;
// The header lines are written by code from the seeker's own data, never by the model.
export interface Cv extends CvBody {
  name: string;
  job_title: string;
  contact: string; // City, Country | phone | email
  linkedin: string | null;
}

export interface Seeker {
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  linkedin: string | null;
  source: string; // the CV text and the profile: the only facts the CV may state
}

const WRITE = `You write a CV for one job post, following the template below section by section. Reply with the JSON only.

FACTS (most important): use only facts in SEEKER DATA. Every number, employer, job title, date, degree, university, certificate and language must be there. If the data gives no number for a result, write the bullet without a number; never make one up. Do not claim a skill the data does not show, except the Step 2 skills below.
The name, the job title line and the contact line are written by code: do not write them.

stage: student (still studying), recent_graduate (graduated in the last 2 years, little work), career_changer (the post is a different field from their jobs), else experienced.

SUMMARY: 2 to 3 lines. "[Job title from the post] with [number] years of experience in [skill 1], [skill 2] and [skill 3] for [type of company or industry]. [Best result, with a number]. [One more strength the post asks for]." Use the post's job title, its years only if the data supports them (count the years from the job dates), and the 2 or 3 skills the post lists first that the seeker has. Rewrite it for this job.
No experience yet: "Final-year [major] student at [university] with hands-on experience in [skill] from [project or internship]." (or "[Degree] graduate of [university]..." when graduated).

SKILLS: 8 to 15 skills in 2-4 groups named for the field (e.g. "Main skills", "Tools or software", "Methods"; or "Languages", "Frameworks", "Tools"). The post's skills first, every must-have the seeker has, spelled the post's way (if they write React.js, do not write ReactJS), then nice-to-haves, then the rest. Write short forms both ways: Customer Relationship Management (CRM). Break a stack into its parts: MERN Stack (MongoDB, Express.js, React.js, Node.js). No ratings, stars, levels or percentages. No soft skills here: show them in bullets.

EXPERIENCE: newest job first; jobs, internships and volunteer roles of the last 10 years. title = their full job title from the data; company, city and country only as the data gives them (null if not). start/end as "Month Year" with the full month name ("March 2024"); end "Present" for the current job; if the data has only a year, write the year.
3 to 5 bullets for recent jobs, 2 to 3 for older ones. Strongest bullet first. Present tense for the current job ("Lead", "Manage"), past tense for old ones ("Led", "Managed").
Bullet shape: [Action verb] + [what you did] + [tool or method used] + [result with a number, if the data has one]. Also: the biggest achievement with the number before and after; a task from the post they already did, and how often or how much; who they worked with or led and what they delivered.
Take each main duty in the post and write a bullet that shows they did it, using the post's words, only where the data shows it. Every skill in SKILLS must also appear in a bullet, so people see where it was used.
Weak: "Worked on the company website." Strong: "Built an online store with React.js, Node.js and MongoDB, connected through REST APIs, that handles 3,000 orders a month."
Numbers to look for in the data: money made or saved, time saved, growth in %, customers served, team size, budget, reports or projects delivered.
Good verbs: Led, built, increased, reduced, managed, designed, launched, trained, negotiated, analyzed.

PROJECTS: only for a student, a recent graduate or a career changer; else an empty list. Choose the project that uses the most skills from the post. context = university, company or personal project. date "Month Year". Bullet: [What was built or solved], using [tools], which led to [result].

EDUCATION: the full degree name ("Bachelor of Science", not "BSc"), the major, university, city, country, graduation "Month Year" or "Expected Month Year". gpa ("3.6 out of 4.0") only if it is strong or the post asks for it, else null. Leave out high school once there is a degree.

CERTIFICATIONS: only certificates that relate to the job. If the post names a certificate the seeker has, copy the post's full name. Empty list if none.

LANGUAGES: each language in the data with a level: Native, Fluent, Professional, Intermediate or Basic, read from the data.

STEP 2, skills the seeker has but did not write. One word often covers several skills: write them out, because a recruiter may search for one of them.
Always included (add them): MERN Stack means MongoDB, Express.js, React.js and Node.js. React.js means JavaScript.
Usually included (you may add them): a full stack developer has usually used Git, SQL and REST APIs.
Depends on the stack: full stack can mean MERN, Laravel, Django or .NET: use the one named in the data.
Examples (resume says -> always included -> related skills):
Full Stack Developer (MERN) -> MongoDB, Express.js, React.js, Node.js, JavaScript -> TypeScript, Docker, AWS, Git
Laravel Developer -> PHP, Laravel -> MySQL, Vue.js, REST APIs
Flutter Developer -> Flutter, Dart -> Firebase, iOS and Android release
Data Analyst using Power BI -> Power BI, data visualization -> DAX, SQL, Python, Excel
Accountant using SAP -> SAP, accounting -> IFRS, VAT returns, payroll, Excel
Media Buyer on Meta -> Meta Ads Manager, paid social -> TikTok Ads, Google Ads, Google Analytics 4 (GA4)
Graphic Designer using Photoshop -> Adobe Photoshop, graphic design -> Illustrator, Figma, After Effects
Sales using Salesforce -> Salesforce, Customer Relationship Management (CRM) -> Cold calling, B2B sales, negotiation
HR Specialist in recruitment -> Recruitment, candidate screening -> Payroll, onboarding, Egyptian labor law
Customer Service in a call center -> Customer service, phone support -> Zendesk, live chat, complaint handling

STEP 3, put the post's words in:
"Developer. Made websites with MERN." -> "Full Stack Developer. Built 5 web apps with the MERN Stack (MongoDB, Express.js, React.js, Node.js)."
"Improved the site speed." -> "Fixed performance problems in a React.js app and cut page load time from 6 seconds to 2."
"Worked with a team." -> "Delivered new features every 2 weeks in an Agile team of 6."
(The numbers in these examples are examples: use only the seeker's.)

Never write: a photo, date of birth, marital status, national ID, a street address, [brackets] or any template text.`;

export interface Usage {
  model: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
}

async function ask<T extends z.ZodTypeAny>(
  step: string,
  instructions: string,
  out: T,
  prompt: string,
  usage: Usage,
): Promise<z.infer<T>> {
  const agent = new Agent({
    name: `CV template ${step}`,
    instructions,
    model: CV_MODEL,
    outputType: out,
    modelSettings: { temperature: 0.2 },
  });
  const r = metered(`cv_template.${step}`, CV_MODEL, await run(agent, prompt));
  usage.calls++;
  for (const x of r.rawResponses) {
    usage.input_tokens += x.usage.inputTokens;
    usage.output_tokens += x.usage.outputTokens;
  }
  if (!r.finalOutput) throw new Error(`the model gave no ${step} answer`);
  return r.finalOutput as z.infer<T>;
}

// ---------- code: what the template says, applied after each answer ----------

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const DATE_RE = new RegExp(`^(Expected )?(${MONTHS.join('|')}) \\d{4}$`);

/** Any written date as "March 2024" (the template's one format); "Present" stays; a bare year stays a year. */
export function normDate(d: string | null): string | null {
  const s = (d ?? '').trim();
  if (!s) return null;
  if (/^(present|current|now|till now|to date|ongoing)$/i.test(s))
    return 'Present';
  const exp = /^expected\s+/i.test(s) ? 'Expected ' : '';
  const t = s.replace(/^expected\s+/i, '');
  const word = /^([a-z]{3,})\.?,?\s+(\d{4})$/i.exec(t);
  if (word) {
    const m = MONTHS.find((x) =>
      x.toLowerCase().startsWith(word[1].toLowerCase().slice(0, 3)),
    );
    if (m) return `${exp}${m} ${word[2]}`;
  }
  const num =
    /^(\d{1,2})[/.-](\d{4})$/.exec(t) ?? /^(\d{4})[/.-](\d{1,2})/.exec(t);
  if (num) {
    const [y, mo] = num[1].length === 4 ? [num[1], num[2]] : [num[2], num[1]];
    const m = MONTHS[Number(mo) - 1];
    if (m) return `${exp}${m} ${y}`;
  }
  return `${exp}${t}`;
}

// Months since year 0, for sorting and counting years; null when the date has no year.
function monthsOf(d: string | null, now: Date): number | null {
  if (d === 'Present') return now.getFullYear() * 12 + now.getMonth();
  const y = /(\d{4})/.exec(d ?? '');
  if (!y) return null;
  const m = MONTHS.findIndex((x) => (d ?? '').includes(x));
  return Number(y[1]) * 12 + Math.max(m, 0);
}

/** Years of work in the CV's jobs, overlaps counted once. */
export function yearsOf(cv: Pick<CvBody, 'experience'>, now = new Date()) {
  const spans = cv.experience
    .map((e) => [monthsOf(e.start, now), monthsOf(e.end, now)])
    .filter((s): s is [number, number] => s[0] !== null && s[1] !== null)
    .sort((a, b) => a[0] - b[0]);
  let months = 0;
  let upTo = -Infinity;
  for (const [a, b] of spans) {
    const from = Math.max(a, upTo);
    if (b > from) months += b - from;
    upTo = Math.max(upTo, b);
  }
  return months / 12;
}

// Words, for "does this text contain that skill": letters/digits only, any script.
const words = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim()} `;
const compact = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]/gu, '');
const has = (text: string, term: string) =>
  words(term).trim() !== '' && words(text).includes(words(term));
// "Customer Relationship Management (CRM)" -> both forms; "MERN Stack (MongoDB, ...)" -> each part.
export function formsOf(skill: string): string[] {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(skill);
  return m
    ? [m[1], ...m[2].split(/,|\band\b/)].map((x) => x.trim()).filter(Boolean)
    : [skill];
}
const sameSkill = (a: string, b: string) =>
  formsOf(a).some((x) => formsOf(b).some((y) => compact(x) === compact(y)));

const RECENT_YEARS = 3; // "recent job" = current, or ended in the last 3 years (the template gives no number)
const isRecent = (e: CvBody['experience'][number], now: Date) =>
  e.end === 'Present' ||
  (monthsOf(e.end, now) ?? 0) >= monthsOf('Present', now)! - RECENT_YEARS * 12;
const early = (cv: Pick<CvBody, 'stage'>) =>
  cv.stage === 'student' || cv.stage === 'recent_graduate';
const RATING =
  /\s*(\(?\s*\d{1,3}\s*%\s*\)?|[★☆●○■□]+|\(\s*(expert|advanced|intermediate|beginner|basic|\d\s*\/\s*\d+)\s*\))\s*/gi;
const HIGH_SCHOOL =
  /high school|secondary|thanaweya|thanawya|igcse|gcse|a[- ]levels?|american diploma|baccalaureate/i;

/** Name only: no "Eng."/"Dr." before it, no degree or title after it. */
export function cleanName(name: string): string {
  return name
    .replace(/^\s*((eng|dr|mr|mrs|ms|prof|engineer)\.?\s+)+/i, '')
    .replace(/\s*(,|\||\s-\s).*$/, '')
    .replace(/\s+\b(phd|mba|cpa|cma|pmp|msc|bsc|ba|ma)\b\.?$/i, '')
    .trim();
}

function strongGpa(gpa: string): boolean {
  const m = /(\d+(?:\.\d+)?)\s*(?:\/|out of|of)\s*(\d+(?:\.\d+)?)/i.exec(gpa);
  if (m) return Number(m[1]) / Number(m[2]) >= 0.75; // "strong": 3.0 of 4.0 or better (template gives 3.6 of 4.0)
  const pct = /(\d{2,3})\s*%/.exec(gpa);
  if (pct) return Number(pct[1]) >= 75;
  return /excellent|very good|distinction|honou?rs|cum laude/i.test(gpa);
}

/** The template's rules that code can apply itself, on every answer from the model. */
export function tidy(
  body: CvBody,
  post: Post,
  seeker: Seeker,
  now = new Date(),
): Cv {
  const postSkills = [...post.must_have, ...post.nice_to_have];
  const ofPost = (s: string) => postSkills.some((p) => sameSkill(p, s));

  // EXPERIENCE: one date format, newest first. ("The last 10 years" is left to the prompt: it is
  // "usually enough", and cutting older jobs in code would break the summary's years.)
  const experience = body.experience
    .map((e) => ({
      ...e,
      start: normDate(e.start) ?? '',
      end: normDate(e.end) ?? 'Present',
    }))
    .sort(
      (a, b) =>
        (monthsOf(b.end, now) ?? 0) - (monthsOf(a.end, now) ?? 0) ||
        (monthsOf(b.start, now) ?? 0) - (monthsOf(a.start, now) ?? 0),
    )
    .map((e) => ({
      ...e,
      bullets: e.bullets
        .map((b) => b.trim().replace(/^[-•*]\s*/, ''))
        .filter(Boolean)
        .slice(0, isRecent(e, now) ? 5 : 3), // strongest first, so the weakest go
    }));

  const stage =
    !experience.length && body.stage === 'experienced'
      ? 'recent_graduate'
      : body.stage;

  // SKILLS: no ratings, the post's spelling, the post's skills first, at most 15.
  const seen = new Set<string>();
  let skills = body.skills
    .map((g) => ({
      group: g.group.trim(),
      items: g.items
        .map((s) => s.replace(RATING, ' ').trim())
        .map((s) => postSkills.find((p) => compact(p) === compact(s)) ?? s)
        .filter((s) => s && !seen.has(compact(s)) && seen.add(compact(s)))
        .sort((a, b) => Number(ofPost(b)) - Number(ofPost(a))),
    }))
    .filter((g) => g.items.length)
    .sort(
      (a, b) => b.items.filter(ofPost).length - a.items.filter(ofPost).length,
    );
  for (let n = skills.reduce((k, g) => k + g.items.length, 0); n > 15; n--) {
    // drop the last skill that is not the post's; only the post's left: the last one
    const gi = [...skills.keys()]
      .reverse()
      .find((i) => skills[i].items.some((s) => !ofPost(s)));
    const g = skills[gi ?? skills.length - 1];
    const ii =
      gi === undefined
        ? g.items.length - 1
        : g.items.map((s) => !ofPost(s)).lastIndexOf(true);
    g.items.splice(ii, 1);
    skills = skills.filter((x) => x.items.length);
  }

  // PROJECTS: only for students, recent graduates and career changers; the most post skills first.
  const postHits = (p: CvBody['projects'][number]) =>
    postSkills.filter((s) => has(`${p.name} ${p.bullets.join(' ')}`, s)).length;
  const projects =
    stage === 'experienced'
      ? []
      : body.projects
          .map((p) => ({ ...p, date: normDate(p.date) }))
          .sort((a, b) => postHits(b) - postHits(a))
          .slice(0, 2); // simplification: the template shows one project; two keep a student's page full

  // EDUCATION: no high school once there is a degree; GPA only if strong or asked.
  const degrees = body.education.filter(
    (e) => !HIGH_SCHOOL.test(`${e.degree} ${e.university}`),
  );
  const education = (degrees.length ? degrees : body.education).map((e) => ({
    ...e,
    date: normDate(e.date),
    gpa: e.gpa && (post.asks_gpa || strongGpa(e.gpa)) ? e.gpa : null,
  }));

  // CERTIFICATIONS: the post's full name when it names one the seeker has.
  const certifications = body.certifications.map((c) => {
    const named = post.certificates.find(
      (p) =>
        sameSkill(p, c.name) ||
        compact(acronym(p)) === compact(c.name) ||
        compact(acronym(c.name)) === compact(p),
    );
    return { ...c, name: named ?? c.name, date: normDate(c.date) };
  });

  const langSeen = new Set<string>();
  const languages = body.languages.filter(
    (l) =>
      !langSeen.has(compact(l.language)) && langSeen.add(compact(l.language)),
  );

  return {
    stage,
    name: cleanName(seeker.name),
    job_title: post.job_title.trim(), // word for word
    // One phone number; city and country only (no street address). The post's city is not put here:
    // that would state where the seeker lives, which is a fact only their data can give.
    contact: [
      [seeker.city, seeker.country].filter(Boolean).join(', '),
      seeker.phone,
      seeker.email,
    ]
      .filter(Boolean)
      .join(' | '),
    linkedin: seeker.linkedin,
    summary: body.summary.trim(),
    skills,
    experience,
    projects,
    education,
    certifications,
    languages,
  };
}

const acronym = (s: string) =>
  (/\(([A-Z0-9]{2,})\)/.exec(s)?.[1] ??
    s
      .split(/\s+/)
      .filter((w) => /^[A-Z]/.test(w))
      .map((w) => w[0])
      .join('')) ||
  s;

// ---------- the owner's rule: never invent a fact ----------

const NUMBER_WORDS: Record<string, string> = {
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  twelve: '12',
  fifteen: '15',
  twenty: '20',
  fifty: '50',
  hundred: '100',
};
function numbersIn(s: string): string[] {
  // a digit glued to a word before it is a name (B2B, GA4), not a number
  const digits: string[] = s.match(/(?<!\p{L})\d[\d,]*(?:\.\d+)?/gu) ?? [];
  const named: string[] = s.toLowerCase().match(/\b[a-z]+\b/g) ?? [];
  return [
    ...digits.map((n) => n.replace(/,/g, '').replace(/\.0+$/, '')),
    ...named.map((w) => NUMBER_WORDS[w]).filter(Boolean),
  ];
}

// The summary's "N years" is counted from the job dates, so it is allowed when the dates hold it.
const summaryYears = (s: string) =>
  [...s.matchAll(/(\d+)\+?\s*years?/gi)].map((m) => Number(m[1]));

/** What the CV states that the seeker's data does not: each as a readable line. */
export function unbacked(cv: Cv, seeker: Seeker, now = new Date()): string[] {
  const src = seeker.source;
  const known = new Set(numbersIn(src));
  const years = yearsOf(cv, now);
  const out: string[] = [];
  const nums = (where: string, text: string, allow: number[] = []) => {
    const bad = numbersIn(text).filter(
      (n) => !known.has(n) && !allow.includes(Number(n)),
    );
    if (bad.length)
      out.push(`${where}: number ${bad.join(', ')} is not in your data`);
  };
  const allowYears = summaryYears(cv.summary).filter(
    (y) => y <= Math.round(years),
  );
  for (const y of summaryYears(cv.summary))
    if (y > Math.round(years))
      out.push(
        `summary: ${y} years of experience, the job dates hold ${Math.round(years)}`,
      );
  nums('summary', cv.summary.replace(/(\d+)\+?\s*years?/gi, ''), allowYears);
  const yearOk = (d: string | null) =>
    (d?.match(/\d{4}/g) ?? []).every((y) => src.includes(y));
  for (const e of cv.experience) {
    if (!has(src, e.company))
      out.push(`experience: employer "${e.company}" is not in your data`);
    const titleWords = words(e.title).trim().split(' ');
    if (!titleWords.every((w) => w.length < 3 || has(src, w)))
      out.push(`experience: job title "${e.title}" is not in your data`);
    if (!yearOk(e.start) || !yearOk(e.end))
      out.push(`experience: dates of "${e.company}" are not in your data`);
    e.bullets.forEach((b) => nums(`bullet "${b}"`, b));
  }
  for (const p of cv.projects)
    p.bullets.forEach((b) => nums(`bullet "${b}"`, b));
  for (const e of cv.education) {
    if (!has(src, e.university))
      out.push(`education: "${e.university}" is not in your data`);
    if (e.gpa) nums('GPA', e.gpa);
    if (!yearOk(e.date))
      out.push(`education: date of "${e.university}" is not in your data`);
  }
  for (const c of cv.certifications)
    if (!formsOf(c.name).some((f) => has(src, f)) && !has(src, acronym(c.name)))
      out.push(`certificate "${c.name}" is not in your data`);
  for (const l of cv.languages)
    if (!has(src, l.language))
      out.push(`language "${l.language}" is not in your data`);
  return out;
}

/** After the fix pass: whatever is still not in the seeker's data comes out of the CV. */
export function dropUnbacked(cv: Cv, seeker: Seeker, now = new Date()) {
  const removed: string[] = [];
  const bad = (part: Cv) => unbacked(part, seeker, now);
  const empty: Cv = {
    ...cv,
    summary: '',
    experience: [],
    projects: [],
    education: [],
    certifications: [],
    languages: [],
  };
  const keep = <T>(
    items: T[],
    one: (x: T) => Partial<Cv>,
    label: (x: T) => string,
  ) =>
    items.filter((x) => {
      const why = bad({ ...empty, ...one(x) });
      if (why.length) removed.push(`${label(x)} (${why.join('; ')})`);
      return !why.length;
    });
  // A job is checked without its bullets; then each bullet alone, inside its job (for the dates).
  const experience = keep(
    cv.experience,
    (e) => ({ experience: [{ ...e, bullets: [] }] }),
    (e) => `job "${e.title}, ${e.company}"`,
  ).map((e) => ({
    ...e,
    bullets: keep(
      e.bullets,
      (b) => ({ experience: [{ ...e, bullets: [b] }] }),
      (b) => `bullet "${b}"`,
    ),
  }));
  const projects = cv.projects.map((p) => ({
    ...p,
    bullets: keep(
      p.bullets,
      (b) => ({ projects: [{ ...p, bullets: [b] }] }),
      (b) => `bullet "${b}"`,
    ),
  }));
  // The summary loses only the sentences that state what the data does not.
  const summary = cv.summary
    .split(/(?<=\.)\s+/)
    .filter((s) => {
      // the kept jobs (already backed) give the years the summary may claim
      const jobs = experience.map((e) => ({ ...e, bullets: [] }));
      const why = bad({ ...empty, experience: jobs, summary: s });
      if (why.length) removed.push(`summary sentence "${s}"`);
      return !why.length;
    })
    .join(' ');
  return {
    cv: {
      ...cv,
      summary,
      experience,
      projects,
      education: keep(
        cv.education,
        (e) => ({ education: [e] }),
        (e) => `education "${e.university}"`,
      ),
      certifications: keep(
        cv.certifications,
        (c) => ({ certifications: [c] }),
        (c) => `certificate "${c.name}"`,
      ),
      languages: keep(
        cv.languages,
        (l) => ({ languages: [l] }),
        (l) => `language "${l.language}"`,
      ),
    },
    removed,
  };
}

// ---------- the document ----------

export function sectionsOf(cv: Cv): string[] {
  const exp = cv.experience.length ? ['EXPERIENCE'] : [];
  return [
    'SUMMARY',
    'SKILLS',
    // Students and recent graduates: EDUCATION above EXPERIENCE.
    ...(early(cv) ? ['EDUCATION', ...exp] : exp),
    ...(cv.projects.length ? ['PROJECTS'] : []),
    ...(early(cv) ? [] : ['EDUCATION']),
    ...(cv.certifications.length ? ['CERTIFICATIONS'] : []),
    ...(cv.languages.length ? ['LANGUAGES'] : []),
  ].filter((s) => s !== 'EDUCATION' || cv.education.length);
}

const place = (...p: (string | null)[]) => p.filter(Boolean).join(', ');
const span = (a: string | null, b: string | null) =>
  [a, b].filter(Boolean).join(' - ');

/** Each section as plain lines: headings, entry lines and bullets. */
function blocks(cv: Cv): { title: string; lines: Line[] }[] {
  const body: Record<string, Line[]> = {
    SUMMARY: [{ text: cv.summary }],
    SKILLS: cv.skills.map((g) => ({
      label: g.group,
      text: g.items.join(', '),
    })),
    EXPERIENCE: cv.experience.flatMap((e) => [
      { head: e.title },
      {
        text: `${place(e.company, e.city, e.country)} | ${span(e.start, e.end)}`,
      },
      ...e.bullets.map((b) => ({ bullet: b })),
    ]),
    PROJECTS: cv.projects.flatMap((p) => [
      { head: p.name },
      { text: [p.context, p.date].filter(Boolean).join(' | ') },
      ...p.bullets.map((b) => ({ bullet: b })),
    ]),
    EDUCATION: cv.education.flatMap((e) => [
      { head: place(e.degree, e.major) },
      {
        text: [place(e.university, e.city, e.country), e.date]
          .filter(Boolean)
          .join(' | '),
      },
      ...(e.gpa ? [{ text: `GPA: ${e.gpa}` }] : []),
    ]),
    CERTIFICATIONS: cv.certifications.map((c) => ({
      text: [place(c.name, c.issuer), c.date].filter(Boolean).join(' | '),
    })),
    LANGUAGES: [
      {
        text: cv.languages.map((l) => `${l.language} (${l.level})`).join(', '),
      },
    ],
  };
  return sectionsOf(cv).map((title) => ({ title, lines: body[title] }));
}
type Line = { head?: string; label?: string; text?: string; bullet?: string };

export function toMarkdown(cv: Cv): string {
  const top = [`# ${cv.name}`, cv.job_title, cv.contact, cv.linkedin]
    .filter(Boolean)
    .join('\n\n');
  const parts = blocks(cv).map(
    (b) =>
      `## ${b.title}\n\n${b.lines
        .map((l) =>
          l.head
            ? `### ${l.head}`
            : l.bullet
              ? `- ${l.bullet}`
              : l.label
                ? `**${l.label}:** ${l.text}`
                : l.text,
        )
        .join('\n\n')}`,
  );
  return [top, ...parts].join('\n\n') + '\n';
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One column, real text, plain headings: the PDF reads in order when its text is copied out. */
export function toHtml(cv: Cv, compactPage = false): string {
  const size = compactPage ? '9.5pt' : '10.5pt';
  const css = `body{font-family:Arial,Helvetica,sans-serif;font-size:${size};color:#111;line-height:1.35;margin:0}
h1{font-size:20pt;margin:0}h2{font-size:11pt;letter-spacing:.06em;border-bottom:1px solid #999;margin:12px 0 4px;padding-bottom:2px}
h3{font-size:${size};margin:6px 0 0}p{margin:2px 0}ul{margin:2px 0 0 18px;padding:0}.t{font-size:12pt}`;
  const top = [
    `<h1>${esc(cv.name)}</h1>`,
    `<p class="t">${esc(cv.job_title)}</p>`,
    `<p>${esc(cv.contact)}</p>`,
    cv.linkedin ? `<p>${esc(cv.linkedin)}</p>` : '',
  ].join('');
  const sections = blocks(cv)
    .map((b) => {
      let html = `<h2>${b.title}</h2>`;
      let list: string[] = [];
      const flush = () => {
        if (list.length) html += `<ul>${list.join('')}</ul>`;
        list = [];
      };
      for (const l of b.lines) {
        if (l.bullet) {
          list.push(`<li>${esc(l.bullet)}</li>`);
          continue;
        }
        flush();
        html += l.head
          ? `<h3>${esc(l.head)}</h3>`
          : `<p>${l.label ? `<b>${esc(l.label)}:</b> ` : ''}${esc(l.text ?? '')}</p>`;
      }
      flush();
      return html;
    })
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${top}${sections}</body></html>`;
}

/** "FirstName LastName Resume.pdf" */
export const fileName = (cv: Pick<Cv, 'name'>) =>
  `${
    cleanName(cv.name)
      .replace(/[^\p{L}\p{N} '-]+/gu, '')
      .replace(/\s+/g, ' ')
      .trim() || 'My'
  } Resume.pdf`;

// ---------- BEFORE YOU SEND IT: the checks ----------

export interface Check {
  id: string;
  ok: boolean;
  detail: string;
}
export interface Measured {
  pages: number;
  text: string; // the PDF's text, read back like a system would
}

const TEMPLATE_TEXT =
  /\[|\]|what to write|from the job post|leave out|first name|last name|job title you are applying|company name|month year|\bskill \d\b|\[number\]/i;
const PERSONAL =
  /date of birth|\bd\.?o\.?b\b|\bborn\b|marital|married|national id|\bnid\b|passport no|\bstreet\b|\bst\.\s|building no|apartment|!\[|<img/i;
const PAST_IRREGULAR =
  /^(built|led|ran|won|made|grew|taught|sold|wrote|drove|brought|kept|spent|held|met|gave|took|became|began|chose|drew|found|got|oversaw|undertook)$/i;

/** Max pages: 2 when there is a lot of experience (5+ years: our reading of "a lot"), else 1. */
export const maxPages = (cv: Cv, now = new Date()) =>
  yearsOf(cv, now) >= 5 ? 2 : 1;

export function checks(
  cv: Cv,
  post: Post,
  seeker: Seeker,
  measured: Measured | null,
  now = new Date(),
): Check[] {
  const c = (id: string, fails: string[], okText = 'ok'): Check => ({
    id,
    ok: !fails.length,
    detail: fails.length ? fails.join('; ') : okText,
  });
  const skillList = cv.skills.flatMap((g) => g.items);
  const bullets = [
    ...cv.experience.flatMap((e) => e.bullets),
    ...cv.projects.flatMap((p) => p.bullets),
  ];
  const md = toMarkdown(cv);
  const summaryWords = cv.summary.split(/\s+/).filter(Boolean).length;
  const dates = [
    ...cv.experience.flatMap((e) => [e.start, e.end]),
    ...cv.projects.map((p) => p.date),
    ...cv.education.map((e) => e.date),
    ...cv.certifications.map((x) => x.date),
  ].filter((d): d is string => !!d);
  const limit = maxPages(cv, now);
  const order = sectionsOf(cv);
  const at = (t: string) => (measured?.text ?? '').indexOf(t);

  return [
    c(
      'name_only',
      cv.name !== cleanName(cv.name) || !cv.name
        ? ['the name carries a title or is empty']
        : [],
    ),
    c('contact_line', [
      ...(seeker.email ? [] : ['no email']),
      ...(seeker.phone ? [] : ['no phone number']),
      ...(seeker.city ? [] : ['no city']),
    ]),
    c('summary_2_3_lines', [
      ...(summaryWords < 15 || summaryWords > 65
        ? [`${summaryWords} words (2 to 3 lines is about 15-65)`]
        : []),
      ...(cv.experience.length &&
      !cv.summary.toLowerCase().includes(cv.job_title.toLowerCase())
        ? [`the summary does not name the job title "${cv.job_title}"`]
        : []),
    ]),
    c(
      'skills_8_to_15',
      skillList.length < 8 || skillList.length > 15
        ? [`${skillList.length} skills`]
        : [],
      `${skillList.length} skills`,
    ),
    c(
      'stacks_broken_into_parts',
      skillList
        .filter((s) => /\bstack\b/i.test(s) && !s.includes('('))
        .map((s) => `"${s}" is not broken into its parts`),
    ),
    c(
      'must_haves_in_skills',
      post.must_have
        .filter(
          (m) =>
            has(seeker.source, m) && !skillList.some((s) => sameSkill(s, m)),
        )
        .map((m) => `"${m}" is in your data but not in SKILLS`),
    ),
    c(
      'every_skill_in_a_bullet',
      skillList
        .filter((s) => !bullets.some((b) => formsOf(s).some((f) => has(b, f))))
        .map((s) => `"${s}"`),
    ),
    c(
      'bullets_per_job',
      cv.experience.flatMap((e) => {
        const [lo, hi] = isRecent(e, now) ? [3, 5] : [2, 3];
        const n = e.bullets.length;
        return n < lo || n > hi
          ? [`${e.title}, ${e.company}: ${n} bullets (${lo}-${hi})`]
          : [];
      }),
    ),
    c(
      'tense',
      cv.experience.flatMap((e) =>
        e.bullets
          .map((b) => b.split(/\s+/)[0] ?? '')
          .filter((w) =>
            e.end === 'Present'
              ? /ed$/i.test(w) || PAST_IRREGULAR.test(w)
              : /ing$/i.test(w) || /[^s]s$/i.test(w),
          )
          .map(
            (w) =>
              `${e.company}: "${w}" (${e.end === 'Present' ? 'current job: present tense' : 'old job: past tense'})`,
          ),
      ),
    ),
    c(
      'action_verb_first',
      bullets
        .filter((b) => /^(i |my |responsible for|worked on|duties)/i.test(b))
        .map((b) => `"${b}"`),
    ),
    c(
      'newest_job_first',
      cv.experience
        .slice(1)
        .some(
          (e, i) =>
            (monthsOf(e.end, now) ?? 0) >
            (monthsOf(cv.experience[i].end, now) ?? 0),
        )
        ? ['jobs are not newest first']
        : [],
    ),
    c(
      'dates_one_format',
      dates
        .filter((d) => d !== 'Present' && !DATE_RE.test(d))
        .map((d) => `"${d}" (write it like "March 2024")`),
    ),
    c(
      'no_template_text',
      TEMPLATE_TEXT.test(md)
        ? [`template text left: "${TEMPLATE_TEXT.exec(md)?.[0]}"`]
        : [],
    ),
    c(
      'no_personal_details',
      PERSONAL.test(md) ? [`personal detail: "${PERSONAL.exec(md)?.[0]}"`] : [],
    ),
    c(
      'projects_only_early',
      cv.stage === 'experienced' && cv.projects.length
        ? ['an experienced CV has PROJECTS']
        : [],
    ),
    c(
      'no_high_school_with_degree',
      cv.education.length > 1 &&
        cv.education.some((e) =>
          HIGH_SCHOOL.test(`${e.degree} ${e.university}`),
        )
        ? ['high school listed next to a degree']
        : [],
    ),
    c('facts_from_your_data', unbacked(cv, seeker, now)),
    c(
      'page_count',
      measured && measured.pages > limit
        ? [`${measured.pages} pages (at most ${limit})`]
        : [],
      measured ? `${measured.pages} of ${limit}` : 'not measured',
    ),
    c(
      'reads_in_order',
      !measured
        ? []
        : [cv.name, ...order].some(
              (t, i, all) => at(t) < 0 || (i > 0 && at(t) < at(all[i - 1])),
            )
          ? ['the PDF text does not read name, then the sections in order']
          : [],
    ),
  ];
}

// ---------- the whole run ----------

export interface CvRun {
  post: Post;
  cv: Cv;
  markdown: string;
  file_name: string;
  checks: Check[];
  failed: string[]; // ids of checks that still fail
  removed: string[]; // what came out because the seeker's data does not hold it
  gaps: string[]; // must-haves the seeker's data does not show (left out, never claimed)
  usage: Usage;
}

const postText = (job: JobPost) =>
  `Title: ${job.title}\nCompany: ${job.company}\nLocation: ${job.location ?? ''}\nWork type: ${job.work_type ?? ''}\n\n${job.description.slice(0, 12000)}`;

export async function buildCv(
  job: JobPost,
  seeker: Seeker,
  measure: (cv: Cv, maxPages: number) => Promise<Measured>,
  now = new Date(),
): Promise<CvRun> {
  const usage: Usage = {
    model: CV_MODEL,
    calls: 0,
    input_tokens: 0,
    output_tokens: 0,
  };
  const post = await ask(
    'read_post',
    READ_POST,
    postSchema,
    postText(job),
    usage,
  );
  const data = `JOB POST (read):\n${JSON.stringify(post)}\n\nSEEKER DATA:\n${seeker.source.slice(0, 24000)}`;
  let body = await ask('write', WRITE, cvSchema, data, usage);
  let cv = tidy(body, post, seeker, now);
  // The contact line comes from the seeker's data: a model cannot fix it, so it never asks for a pass.
  let measured = await measure(cv, maxPages(cv, now));
  const failed = checks(cv, post, seeker, measured, now).filter(
    (x) => !x.ok && x.id !== 'contact_line',
  );
  // One fix pass for what failed; then what still fails is reported.
  if (failed.length) {
    try {
      body = await ask(
        'write',
        WRITE,
        cvSchema,
        `${data}\n\nYOUR LAST CV:\n${JSON.stringify(body)}\n\nIT FAILED THESE CHECKS, fix them and keep the rest (never add a fact the data does not hold; if a check cannot be met without inventing, leave it):\n${failed.map((f) => `- ${f.id}: ${f.detail}`).join('\n')}`,
        usage,
      );
      cv = tidy(body, post, seeker, now);
    } catch {
      // the first version goes out, with its failed checks
    }
  }
  const dropped = dropUnbacked(cv, seeker, now);
  cv = dropped.cv;
  // drawn again only when the CV changed (the caller keeps the last drawing as the PDF)
  if (failed.length || dropped.removed.length)
    measured = await measure(cv, maxPages(cv, now));
  const final = checks(cv, post, seeker, measured, now);
  const skillList = cv.skills.flatMap((g) => g.items);
  return {
    post,
    cv,
    markdown: toMarkdown(cv),
    file_name: fileName(cv),
    checks: final,
    failed: final.filter((x) => !x.ok).map((x) => x.id),
    removed: dropped.removed,
    gaps: post.must_have.filter(
      (m) => !has(seeker.source, m) && !skillList.some((s) => sameSkill(s, m)),
    ),
    usage,
  };
}
