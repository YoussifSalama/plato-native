import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import { metered } from '../usage/usage';

// The CV engine built from the manager's template, and nothing else: its sections in its order, its
// "Step 1/2/3" for matching a job post, its "BEFORE YOU SEND IT" list as code checks. It shares no
// rule with resume-v2 (that engine stays as it is). One more rule is the owner's: never invent a fact.
// So code decides what may be said (skills, years, months, gaps) and the model only phrases it.

// A whole CV in one call under ~25 rules: the mini model that follows long instructions best.
export const CV_MODEL = 'gpt-4.1-mini';

// ---------- Step 1: read the job post ----------

export const postSchema = z.object({
  job_title: z.string(),
  years: z.string().nullable(),
  must_have: z.array(z.string()),
  nice_to_have: z.array(z.string()),
  soft_skills: z.array(z.string()),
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
job_title: the job title word for word (no company, no place, nothing added). Leave out a team, department or code after a comma or dash ("Senior Full Stack Developer, GISACC" -> "Senior Full Stack Developer").
years: the years of experience asked, as written ("3+ years"); null if none.
must_have: every required hard skill, tool, software, method or area of knowledge as a SHORT NAME of 1-4 words, spelled the post's way (if it writes React.js, keep React.js), in the post's order. Drop "experience with", "knowledge of", "proficiency in", "good", "excellent". "Experience with any Cloud Platform (GCP/AWS/Azure)" -> "GCP / AWS / Azure" (alternatives joined by " / "). "Configuration management proficiency using Git" -> "Git".
nice_to_have: the same, for skills the post calls a plus, preferred or nice to have.
soft_skills: qualities the post asks for, short ("problem solving", "client management", "communication").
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
// Every bullet names the seeker's facts it restates: code checks they are the seeker's words.
const bullet = z.object({ text: str, facts: z.array(str) });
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
      bullets: z.array(bullet),
    }),
  ),
  projects: z.array(
    z.object({ name: str, context: str, date: opt, bullets: z.array(bullet) }),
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
  // Each duty of the post, with the seeker's facts that show it ([] = none: a gap, no bullet).
  duties: z.array(z.object({ duty: str, facts: z.array(str) })),
});
export type CvBody = z.infer<typeof cvSchema>;
type Exp = Omit<CvBody['experience'][number], 'bullets'> & {
  bullets: string[];
};
type Proj = Omit<CvBody['projects'][number], 'bullets'> & {
  bullets: string[];
};
// The header lines are written by code from the seeker's own data, never by the model.
export interface Cv extends Omit<CvBody, 'experience' | 'projects' | 'duties'> {
  name: string;
  job_title: string;
  contact: string; // City, Country | phone | email
  linkedin: string | null;
  experience: Exp[];
  projects: Proj[];
  facts: Record<string, string[]>; // bullet -> the seeker's facts it restates
  gaps: string[]; // what the post asks that the data does not show: never written in the CV
}

export interface Seeker {
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  linkedin: string | null;
  skills: string[]; // the seeker's own skills list
  jobs: {
    title: string;
    company: string;
    start: string | null;
    end: string | null;
  }[]; // ISO dates, end null = now
  source: string; // the CV text and the profile: the only facts the CV may state
}

const WRITE = `You write a CV for one job post, following the template below section by section. Reply with the JSON only.

FACTS (most important): use only facts in SEEKER DATA. Every number, employer, job title, date, degree, university, certificate, language and skill must be there. If the data gives no number for a result, write the bullet without a number; never make one up. Never write anything listed under GAPS: not in the summary, the skills or a bullet.
The name, the job title line and the contact line are written by code: do not write them.

stage: student (still studying), recent_graduate (graduated in the last 2 years, little work), career_changer (the post is a different field from their jobs), else experienced.

SUMMARY: 2 to 3 lines. "[Job title from the post] with [YEARS] years of experience in [skill 1], [skill 2] and [skill 3] for [type of company or industry]. [Best result, with a number]. [One more strength the post asks for]." YEARS is given below, counted by code: use exactly that number, never the post's. Skills and strengths only from SKILLS THE SEEKER HAS or the seeker's data. Rewrite it for this job.
No experience yet: "Final-year [major] student at [university] with hands-on experience in [skill] from [project or internship]." (or "[Degree] graduate of [university]..." when graduated).

SKILLS: 8 to 15 SHORT skill names (1-4 words: tools, software, methods, areas of knowledge; never a duty or a sentence like "track KPIs") in 2-4 groups named for the field (e.g. "Main skills", "Tools or software", "Methods"; or "Languages", "Frameworks", "Tools"). First every skill under SKILLS THE SEEKER HAS, spelled that way (if the post writes React.js, do not write ReactJS); then the seeker's own skills list that fit the job; then other skills from the data. A skill may appear only if the seeker's data has it, or it is a Step 2 skill of something the data names. Write short forms both ways: Customer Relationship Management (CRM). Break a stack into its parts: MERN Stack (MongoDB, Express.js, React.js, Node.js). No ratings, stars, levels or percentages. No soft skills here.

EXPERIENCE: newest job first; jobs, internships and volunteer roles of the last 10 years. title = their full job title from the data; company, city and country only as the data gives them (null if not). start/end as "Month Year" with the full month name ("March 2024") ONLY when the data writes that month; when the data has only a year, write only the year ("2022"); end "Present" for a current job.
Tense: JOBS AND TENSE below says which: present tense only for a job that runs to now ("Lead", "Manage"), past tense for every job that ended ("Led", "Managed").
Bullets: up to 5 for recent jobs and up to 3 for older ones (the template asks 3 to 5 and 2 to 3), but only as many as the data has facts for: a job with one fact gets one bullet, a job with none gets none. Never fill.
Each bullet: {"text": the bullet, "facts": 1-3 quotes copied word for word (3-30 words each) from SEEKER DATA that the bullet restates}. The bullet says only what its facts say. A quote that is only the job title, company or dates does not count. The post's duty words may be used only to phrase a fact that already shows that duty.
Bullet shape: [Action verb] + [what you did] + [tool or method used] + [result with a number, if the data has one]. Strongest bullet first: a number with before and after ("58 to 89", "from about 2 hours to under 10 minutes") is the template's "biggest achievement": always keep it.
Every skill in SKILLS should appear in a bullet whose facts show it.
Weak: "Worked on the company website." Strong: "Built an online store with React.js, Node.js and MongoDB, connected through REST APIs, that handles 3,000 orders a month."
Numbers to look for in the data: money made or saved, time saved, growth in %, customers served, team size, budget, reports or projects delivered.
Good verbs: Led, built, increased, reduced, managed, designed, launched, trained, negotiated, analyzed.

duties: each duty of the post, copied exactly, with the quotes from SEEKER DATA that show the seeker did it; [] when none.

PROJECTS: only for a student, a recent graduate or a career changer; else an empty list. Choose the project that uses the most skills from the post. context = university, company or personal project. date as for jobs. Bullets as above: [What was built or solved], using [tools], which led to [result].

EDUCATION: the full degree name ("Bachelor of Science", not "BSc"), the major, university, city, country, graduation date as for jobs ("Expected June 2027" while studying). gpa: copy it as the data writes it ("3.2/4.0"), null if none; code decides whether it shows. Leave out high school once there is a degree.

CERTIFICATIONS: only certificates in the data that relate to the job. If the post names a certificate the seeker has, copy the post's full name. Empty list if none.

LANGUAGES: each language in the data with a level: Native, Fluent, Professional, Intermediate or Basic, read from the data.

STEP 2, skills the seeker has but did not write. One word often covers several skills: write them out, because a recruiter may search for one of them. Only for a stack or job the seeker's data names:
Always included: MERN Stack means MongoDB, Express.js, React.js and Node.js. React.js means JavaScript.
Usually included: a full stack developer has usually used Git, SQL and REST APIs.
Depends on the stack: full stack can mean MERN, Laravel, Django or .NET: use the one named in the data, never another.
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

STEP 3, put the post's words in (only where a fact shows it):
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

// ---------- words and the seeker's data ----------

// Words, for "does this text contain that phrase": letters/digits only, any script.
const words = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim()} `;
const compact = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]/gu, '');
const has = (text: string, term: string) =>
  words(term).trim() !== '' && words(text).includes(words(term));

// One source is read many times per run: its words and its phrase set are made once.
let memoSrc = '';
let memoWords = '';
let memoGrams = new Set<string>();
const plural = (k: string) => (k.length > 4 ? k.replace(/s$/, '') : k);
function source(src: string) {
  if (src !== memoSrc) {
    memoSrc = src;
    memoWords = words(src);
    const toks = memoWords.trim().split(' ');
    memoGrams = new Set();
    for (let i = 0; i < toks.length; i++)
      for (let n = 1, k = ''; n <= 5 && i + n <= toks.length; n++) {
        k += toks[i + n - 1];
        memoGrams.add(k);
        memoGrams.add(plural(k));
      }
  }
  return { words: memoWords, grams: memoGrams };
}
// Generic words a requirement wraps around the skill itself ("Excellent problem-solving skills").
const GENERIC = new Set(
  'excellent good strong solid proven deep basic advanced working hands on knowledge experience experienced skills skill abilities ability proficiency proficient understanding concepts concept grasp foundations fundamentals familiarity related any of in with using the a an'.split(
    ' ',
  ),
);
/** The phrase is in the seeker's data: as words in a row, spacing and punctuation aside ("NodeJS" = "Node.js"). */
export function inSource(src: string, term: string): boolean {
  const toks = words(term)
    .trim()
    .split(' ')
    .filter((w) => w && !GENERIC.has(w));
  if (!toks.length) return false;
  const k = toks.join('');
  const g = source(src).grams;
  return g.has(k) || g.has(plural(k));
}

// "Customer Relationship Management (CRM)" -> both forms; "MERN Stack (MongoDB, ...)" -> each part.
export function formsOf(skill: string): string[] {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(skill);
  return m
    ? [m[1], ...m[2].split(/,|\band\b/)].map((x) => x.trim()).filter(Boolean)
    : [skill];
}
const sameSkill = (a: string, b: string) =>
  formsOf(a).some((x) => formsOf(b).some((y) => compact(x) === compact(y)));
// "GCP / AWS / Azure", "SQL or NoSQL": any one is enough.
const alternatives = (term: string) =>
  term
    .split(/\s+\/\s+|\s+or\s+|\s*,\s*/i)
    .flatMap(formsOf)
    .filter(Boolean);

// Step 2 of the template, as data: what the seeker's data names -> skills that come with it.
// `when`: every group must match one of its words in the seeker's data.
const STEP2: { when: string[][]; always: string[]; usually: string[] }[] = [
  {
    when: [['MERN']],
    always: ['MongoDB', 'Express.js', 'React.js', 'Node.js', 'JavaScript'],
    usually: ['TypeScript', 'Docker', 'AWS', 'Git'],
  },
  {
    when: [['React.js', 'React', 'ReactJS']],
    always: ['JavaScript'],
    usually: [],
  },
  {
    when: [['Full Stack', 'Fullstack']],
    always: [],
    usually: ['Git', 'SQL', 'REST APIs'],
  },
  {
    when: [['Laravel']],
    always: ['PHP', 'Laravel'],
    usually: ['MySQL', 'Vue.js', 'REST APIs'],
  },
  {
    when: [['Flutter']],
    always: ['Flutter', 'Dart'],
    usually: ['Firebase', 'iOS and Android release'],
  },
  {
    when: [['Power BI'], ['Data Analyst', 'Data Analysis', 'Analyst']],
    always: ['Power BI', 'data visualization'],
    usually: ['DAX', 'SQL', 'Python', 'Excel'],
  },
  {
    when: [['SAP'], ['Accountant', 'Accounting']],
    always: ['SAP', 'accounting'],
    usually: ['IFRS', 'VAT returns', 'payroll', 'Excel'],
  },
  {
    when: [
      ['Meta Ads', 'Facebook Ads', 'Meta Ads Manager'],
      ['Media Buyer', 'Media Buying'],
    ],
    always: ['Meta Ads Manager', 'paid social'],
    usually: ['TikTok Ads', 'Google Ads', 'Google Analytics 4 (GA4)'],
  },
  {
    when: [['Photoshop'], ['Graphic Designer', 'Graphic Design']],
    always: ['Adobe Photoshop', 'graphic design'],
    usually: ['Illustrator', 'Figma', 'After Effects'],
  },
  {
    when: [['Salesforce'], ['Sales']],
    always: ['Salesforce', 'Customer Relationship Management (CRM)'],
    usually: ['Cold calling', 'B2B sales', 'negotiation'],
  },
  {
    when: [
      ['Recruitment', 'Recruiting', 'Recruiter'],
      ['HR', 'Human Resources'],
    ],
    always: ['Recruitment', 'candidate screening'],
    usually: ['Payroll', 'onboarding', 'Egyptian labor law'],
  },
  {
    when: [['Call Center', 'Call Centre'], ['Customer Service']],
    always: ['Customer service', 'phone support'],
    usually: ['Zendesk', 'live chat', 'complaint handling'],
  },
];
/** Skills Step 2 allows for this seeker (their data names the stack or job). */
export function step2Skills(src: string): string[] {
  return STEP2.filter((r) =>
    r.when.every((g) => g.some((w) => inSource(src, w))),
  ).flatMap((r) => [...r.always, ...r.usually]);
}

/** The seeker's data shows this skill: in their words, or by Step 2. */
export function holds(src: string, term: string): boolean {
  const step2 = step2Skills(src);
  return alternatives(term).some(
    (a) => inSource(src, a) || step2.some((s) => sameSkill(s, a)),
  );
}
// A stack written out ("MERN Stack (MongoDB, ...)") is backed by its name, or by every part.
const backedSkill = (src: string, skill: string) => {
  const f = formsOf(skill);
  return f.length > 2
    ? holds(src, f[0]) || f.slice(1).every((x) => holds(src, x))
    : f.some((x) => holds(src, x));
};

// A skill is a short name, not a duty: at most 4 words, and not opening with a task verb.
const DUTY_VERB =
  /^(support|supporting|track|tracking|prepare|preparing|manage|managing|monitor|monitoring|coordinate|coordinating|develop|developing|analy[sz]e|analysis of|ensure|gather|gathering|implement|implementing|collaborate|conduct|maintain|provide|assist|work|working|handle|create|drive|identify|review|help|deliver|perform|participate|contribute|follow|build|lead)\b/i;
export const isSkillName = (s: string) =>
  s
    .replace(/\(.*\)/, '')
    .trim()
    .split(/\s+/).length <= 4 && !DUTY_VERB.test(s);

/** What the post asks that the seeker's data shows, and what it does not (gaps: never claimed). */
export function fit(post: Post, src: string) {
  const asked = [...post.must_have, ...post.nice_to_have];
  return {
    // "GCP / AWS / Azure" -> the one the seeker has
    held: post.must_have
      .flatMap((s) => {
        const alts = alternatives(s);
        return alts.length > 1 && !formsOf(s)[1]
          ? alts.filter((a) => holds(src, a))
          : holds(src, s)
            ? [s]
            : [];
      })
      .filter(isSkillName),
    lacking: [
      ...asked.filter((s) => !holds(src, s)),
      ...post.soft_skills.filter((s) => !inSource(src, s)),
    ],
  };
}

/** A quote is the seeker's own words, in a row. */
const quoted = (src: string, q: string) =>
  words(q).trim() !== '' && source(src).words.includes(words(q));

const STOP = new Set(
  'and the for with from into over under about across including via per each every all new more than its their our using used use through while within also both such that this these those who which was were are been has have had them they its out'.split(
    ' ',
  ),
);
const content = (s: string) =>
  words(s)
    .trim()
    .split(' ')
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d/.test(w));
const stem = (w: string) => w.replace(/(ing|ed|es|e|s)$/, '').slice(0, 5); // hire/hired/hires

/** Why a bullet is not a restated fact of the seeker's ('' = it is). */
export function groundIssue(
  text: string,
  facts: string[],
  header: string,
  src: string,
): string {
  if (!facts.length) return 'no fact from your data behind it';
  const bad = facts.find((f) => !quoted(src, f));
  if (bad !== undefined) return `"${bad}" is not in your data`;
  const head = new Set(content(header).map(stem));
  const factStems = new Set(facts.flatMap(content).map(stem));
  if (![...factStems].some((s) => !head.has(s)))
    return 'its fact is only the job title';
  // The model often quotes a short piece of a CV line and restates the whole line: the rest of the
  // line that holds the quote is the same fact, so its words count too (never words from other lines).
  const lines = src
    .split(/\n|(?<=[.;])\s+/)
    .filter((l) => facts.some((f) => words(l).includes(words(f))));
  for (const w of lines.flatMap(content)) factStems.add(stem(w));
  // The first word is the action verb the template adds; at least half of the rest must be the facts' words.
  const said = content(words(text).trim().split(' ').slice(1).join(' '));
  const backed = said.filter(
    (w) => factStems.has(stem(w)) || head.has(stem(w)),
  );
  return said.length && backed.length / said.length < 0.5
    ? 'it says more than its facts'
    : '';
}

// ---------- dates and years ----------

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
const DATE_RE = new RegExp(`^(Expected )?((${MONTHS.join('|')}) )?\\d{4}$`);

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

/** The seeker's data writes this month of this year ("March 2024", "Mar 2024", "03/2024", "2024-03"). */
export function monthKnown(src: string, month: number, year: string) {
  const name = MONTHS[month];
  const mm = String(month + 1).padStart(2, '0');
  if (
    new RegExp(
      `\\b(${name}|${name.slice(0, 3)})\\.?,?\\s+${year}\\b`,
      'i',
    ).test(src) ||
    new RegExp(`(^|[^\\d])(${month + 1}|${mm})[/.-]${year}\\b`).test(src)
  )
    return true;
  // An ISO date counts, except YYYY-01-01: the profile's way of storing a year with no month.
  for (const m of src.matchAll(
    new RegExp(`\\b${year}[-/.]${mm}(?:[-/.](\\d{2}))?\\b`, 'g'),
  ))
    if (!(mm === '01' && m[1] === '01')) return true;
  return false;
}
/** A month the seeker's data does not write comes off: "January 2022" -> "2022". */
export function noNewMonth(d: string | null, src: string): string | null {
  const n = normDate(d);
  const m = new RegExp(`^(Expected )?(${MONTHS.join('|')}) (\\d{4})$`).exec(
    n ?? '',
  );
  if (!m || monthKnown(src, MONTHS.indexOf(m[2]), m[3])) return n;
  return `${m[1] ?? ''}${m[3]}`;
}

// Months since year 0, for sorting and counting; null when the date has no year.
function monthsOf(d: string | null, now: Date): number | null {
  if (d === 'Present' || d === null)
    return now.getFullYear() * 12 + now.getMonth();
  const iso = /^(\d{4})-(\d{2})/.exec(d);
  if (iso) return Number(iso[1]) * 12 + Number(iso[2]) - 1;
  const y = /(\d{4})/.exec(d);
  if (!y) return null;
  const m = MONTHS.findIndex((x) => d.includes(x));
  return Number(y[1]) * 12 + Math.max(m, 0);
}
const spanYears = (spans: [number, number][]) => {
  let months = 0;
  let upTo = -Infinity;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    const from = Math.max(a, upTo);
    if (b > from) months += b - from;
    upTo = Math.max(upTo, b);
  }
  return months / 12;
};
/** Years of work in the CV's jobs, overlaps counted once (for the page limit). */
export function yearsOf(
  cv: { experience: { start: string; end: string }[] },
  now = new Date(),
) {
  return spanYears(
    cv.experience
      .map((e) => [monthsOf(e.start, now), monthsOf(e.end, now)])
      .filter((s): s is [number, number] => s[0] !== null && s[1] !== null),
  );
}
// Internships, traineeships and volunteer roles are not counted as years of experience:
// a post's "3+ years" means paid work, and counting them would overstate the seeker.
const NOT_FULL_TIME =
  /\b(intern|internship|trainee|volunteer|student|apprentice)\b/i;
/** The summary's years: whole years of full-time work in the seeker's job dates. */
export function experienceYears(
  seeker: Pick<Seeker, 'jobs'>,
  cv: { experience: { title: string; start: string; end: string }[] },
  now = new Date(),
): number {
  const jobs = seeker.jobs.length
    ? seeker.jobs.map((j) => ({ title: j.title, start: j.start, end: j.end }))
    : cv.experience;
  return Math.floor(
    spanYears(
      jobs
        .filter((j) => !NOT_FULL_TIME.test(j.title) && j.start)
        .map((j) => [monthsOf(j.start, now), monthsOf(j.end, now)])
        .filter((s): s is [number, number] => s[0] !== null && s[1] !== null),
    ),
  );
}
const YEARS_RE =
  /\b(?:(?:over|more than|almost|nearly|about|around|approximately|roughly)\s+)?(\d+)\+?\s*years?(?=\s+(?:of|in)\b|['’]|\s+experience)/gi;
const summaryYears = (s: string) =>
  [...s.matchAll(YEARS_RE)].map((m) => Number(m[1]));

// ---------- code: what the template says, applied after each answer ----------

const RECENT_YEARS = 3; // "recent job" = current, or ended in the last 3 years (the template gives no number)
const isRecent = (e: { end: string }, now: Date) =>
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

/** The post's job title word for word, without a trailing team, department or code ("…, GISACC"). */
export function cleanTitle(title: string): string {
  const teamOrCode = (s: string) =>
    (/^[A-Z0-9&./ ]{2,}$/.test(s.trim()) && /[A-Z]/.test(s)) ||
    /\b(team|department|dept|division|unit|group|squad|tribe|office|cent(er|re)|hub|practice)\b/i.test(
      s,
    );
  let t = title
    .replace(
      /\s*\((remote|hybrid|on[- ]?site|full[- ]time|part[- ]time|contract|temporary)\)\s*/gi,
      ' ',
    )
    .trim();
  for (let i = 0; i < 2; i++)
    t = t.replace(/\s*(?:,|\s[-–—|]\s)\s*([^,–—|]+)$/, (m, rest: string) =>
      teamOrCode(rest) ? '' : m,
    );
  return t.trim();
}

function strongGpa(gpa: string): boolean {
  const m = /(\d+(?:\.\d+)?)\s*(?:\/|out of|of)\s*(\d+(?:\.\d+)?)/i.exec(gpa);
  if (m) return Number(m[1]) / Number(m[2]) >= 0.75; // "strong": 3.0 of 4.0 or better (template gives 3.6 of 4.0)
  const pct = /(\d{2,3})\s*%/.exec(gpa);
  if (pct) return Number(pct[1]) >= 75;
  return /excellent|very good|distinction|honou?rs|cum laude/i.test(gpa);
}
// "GPA: 3.2/4.0" in the seeker's data, written the template's way ("3.2 out of 4.0").
const gpaInSource = (src: string) => {
  const m =
    /\bGPA\b[^\d\n]{0,12}(\d(?:\.\d+)?)\s*(?:\/|out of)\s*(\d(?:\.\d+)?)/i.exec(
      src,
    );
  return m ? `${m[1]} out of ${m[2]}` : null;
};

/** The template's rules that code can apply itself, on every answer from the model. */
export function tidy(
  body: CvBody,
  post: Post,
  seeker: Seeker,
  now = new Date(),
  removed: string[] = [],
): Cv {
  const src = seeker.source;
  const postSkills = [...post.must_have, ...post.nice_to_have];
  const ofPost = (s: string) =>
    postSkills.some((p) => alternatives(p).some((a) => sameSkill(a, s)));
  const mine = (s: string) => seeker.skills.some((p) => sameSkill(p, s));
  const facts: Record<string, string[]> = {};
  const texts = (bs: CvBody['experience'][number]['bullets']) =>
    bs
      .map((b) => {
        const t = b.text.trim().replace(/^[-•*]\s*/, '');
        facts[t] = b.facts;
        return t;
      })
      .filter(Boolean);

  // EXPERIENCE: one date format (no month the data does not write), newest first. ("The last 10
  // years" is left to the prompt: it is "usually enough", and cutting older jobs would lose facts.)
  const experience = body.experience
    .map((e) => ({
      ...e,
      start: noNewMonth(e.start, src) ?? '',
      end: noNewMonth(e.end, src) ?? 'Present',
    }))
    .sort(
      (a, b) =>
        (monthsOf(b.end, now) ?? 0) - (monthsOf(a.end, now) ?? 0) ||
        (monthsOf(b.start, now) ?? 0) - (monthsOf(a.start, now) ?? 0),
    )
    .map((e) => ({
      ...e,
      bullets: texts(e.bullets).slice(0, isRecent(e, now) ? 5 : 3), // strongest first, so the weakest go
    }));

  const stage =
    !experience.length && body.stage === 'experienced'
      ? 'recent_graduate'
      : body.stage;

  // SUMMARY: the years are counted here from the job dates, never taken from the model or the post.
  const years = experienceYears(seeker, { experience }, now);
  const summary =
    years >= 1
      ? body.summary.replace(YEARS_RE, `${years} year${years === 1 ? '' : 's'}`)
      : body.summary.replace(
          /\s*with\s+(?:(?:over|more than|almost|nearly|about|around)\s+)?\d+\+?\s*years?\s+of\s+(?:\w+\s+)?experience/gi,
          '',
        );

  // SKILLS: short names the seeker's data backs (or Step 2 allows), no ratings, the post's spelling;
  // the post's skills the seeker has always in; then the seeker's own list; at most 15.
  const { held } = fit(post, src);
  const seen = new Set<string>();
  const keepSkill = (s: string) => {
    if (!s || seen.has(compact(s))) return false;
    if (!isSkillName(s))
      return void removed.push(`skill "${s}" (a duty, not a skill name)`);
    if (!backedSkill(src, s))
      return void removed.push(`skill "${s}" (not in your data)`);
    return seen.add(compact(s));
  };
  const spell = (s: string) =>
    postSkills.find((p) => compact(p) === compact(s)) ?? s;
  let skills = body.skills.map((g) => ({
    group: g.group.trim(),
    items: g.items
      .map((s) => spell(s.replace(RATING, ' ').trim()))
      .filter((s) => keepSkill(s)),
  }));
  if (!skills.length) skills.push({ group: 'Main skills', items: [] });
  skills[0].items.unshift(...held.filter((s) => keepSkill(s)));
  const total = () => skills.reduce((k, g) => k + g.items.length, 0);
  const postWords = [...postSkills, ...post.duties, ...post.soft_skills].join(
    ' ',
  );
  const own = seeker.skills.filter(isSkillName);
  // the seeker's own skills the post mentions always come in; the rest only to reach the template's 8
  const extra: string[] = [];
  for (const s of [
    ...own.filter((x) => has(postWords, x)),
    ...own.filter((x) => !has(postWords, x)),
  ])
    if ((has(postWords, s) || total() + extra.length < 8) && keepSkill(s))
      extra.push(s);
  if (extra.length) skills.push({ group: 'Other skills', items: extra });
  const rank = (s: string) => (ofPost(s) ? 2 : mine(s) ? 1 : 0);
  skills = skills
    .map((g) => ({
      ...g,
      items: [...g.items].sort((a, b) => rank(b) - rank(a)),
    }))
    .filter((g) => g.items.length)
    .sort(
      (a, b) =>
        b.items.reduce((k, s) => k + rank(s), 0) -
        a.items.reduce((k, s) => k + rank(s), 0),
    );
  while (total() > 15) {
    // drop the lowest-ranked skill, from the end
    let gi = 0;
    let ii = 0;
    let low = Infinity;
    skills.forEach((g, i) =>
      g.items.forEach((s, j) => {
        if (rank(s) <= low) [low, gi, ii] = [rank(s), i, j];
      }),
    );
    skills[gi].items.splice(ii, 1);
    skills = skills.filter((x) => x.items.length);
  }

  // PROJECTS: only for students, recent graduates and career changers; the most post skills first.
  const postHits = (p: CvBody['projects'][number]) =>
    postSkills.filter((s) =>
      has(`${p.name} ${p.bullets.map((b) => b.text).join(' ')}`, s),
    ).length;
  const projects =
    stage === 'experienced'
      ? []
      : [...body.projects]
          .sort((a, b) => postHits(b) - postHits(a))
          .slice(0, 2) // simplification: the template shows one project; two keep a student's page full
          .map((p) => ({
            ...p,
            date: noNewMonth(p.date, src),
            bullets: texts(p.bullets),
          }));

  // EDUCATION: no high school once there is a degree; the GPA from the data, shown only if strong or asked.
  const degrees = body.education.filter(
    (e) => !HIGH_SCHOOL.test(`${e.degree} ${e.university}`),
  );
  const gpa = gpaInSource(src);
  const education = (degrees.length ? degrees : body.education).map((e, i) => {
    const g = e.gpa || (i === 0 ? gpa : null);
    return {
      ...e,
      date: noNewMonth(e.date, src),
      gpa: g && (post.asks_gpa || strongGpa(g)) ? g : null,
    };
  });

  // CERTIFICATIONS: the post's full name when it names one the seeker has.
  const certifications = body.certifications.map((c) => {
    const named = post.certificates.find(
      (p) =>
        sameSkill(p, c.name) ||
        compact(acronym(p)) === compact(c.name) ||
        compact(acronym(c.name)) === compact(p),
    );
    return { ...c, name: named ?? c.name, date: noNewMonth(c.date, src) };
  });

  const langSeen = new Set<string>();
  const languages = body.languages.filter(
    (l) =>
      !langSeen.has(compact(l.language)) && langSeen.add(compact(l.language)),
  );

  // GAPS: what the post asks that the data does not show, and each duty no fact of the seeker's shows.
  const shown = (d: string) =>
    body.duties.some(
      (x) =>
        compact(x.duty) === compact(d) && x.facts.some((f) => quoted(src, f)),
    );
  const gaps = [
    ...fit(post, src).lacking,
    ...post.duties.filter((d) => !shown(d)),
  ];

  return {
    stage,
    name: cleanName(seeker.name),
    job_title: cleanTitle(post.job_title),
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
    summary: summary.trim(),
    skills,
    experience,
    projects,
    education,
    certifications,
    languages,
    facts,
    gaps,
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

/** Where the CV writes a gap (something the post asks that the seeker's data does not show). */
export function gapHits(cv: Cv): string[] {
  const parts: [string, string][] = [
    ['summary', cv.summary],
    ...cv.skills.flatMap((g) =>
      g.items.map((s): [string, string] => ['skills', s]),
    ),
    ...[...cv.experience, ...cv.projects].flatMap((e) =>
      e.bullets.map((b): [string, string] => [`bullet "${b}"`, b]),
    ),
  ];
  const out: string[] = [];
  for (const gap of cv.gaps)
    for (const [where, text] of parts) {
      const hit = alternatives(gap).find((a) => {
        const w = words(a)
          .trim()
          .split(' ')
          .filter((x) => !GENERIC.has(x))
          .join(' ');
        return w !== '' && has(text, w);
      });
      if (hit) out.push(`${where}: "${hit}" is not in your data (gap)`);
    }
  return out;
}

/** What the CV states that the seeker's data does not: each as a readable line. */
export function unbacked(cv: Cv, seeker: Seeker, now = new Date()): string[] {
  const src = seeker.source;
  const known = new Set(numbersIn(src));
  const years = experienceYears(seeker, cv, now);
  const out: string[] = [];
  const nums = (where: string, text: string, allow: number[] = []) => {
    const bad = numbersIn(text).filter(
      (n) => !known.has(n) && !allow.includes(Number(n)),
    );
    if (bad.length)
      out.push(`${where}: number ${bad.join(', ')} is not in your data`);
  };
  for (const y of summaryYears(cv.summary))
    if (y !== years)
      out.push(
        `summary: ${y} years of experience, the full-time job dates hold ${years}`,
      );
  nums('summary', cv.summary.replace(YEARS_RE, ''));
  const yearOk = (d: string | null) =>
    (d?.match(/\d{4}/g) ?? []).every((y) => src.includes(y));
  const grounded = (b: string, header: string) => {
    const why = groundIssue(b, cv.facts[b] ?? [], header, src);
    if (why) out.push(`bullet "${b}": ${why}`);
  };
  for (const e of cv.experience) {
    if (!has(src, e.company))
      out.push(`experience: employer "${e.company}" is not in your data`);
    const titleWords = words(e.title).trim().split(' ');
    if (!titleWords.every((w) => w.length < 3 || has(src, w)))
      out.push(`experience: job title "${e.title}" is not in your data`);
    if (!yearOk(e.start) || !yearOk(e.end))
      out.push(`experience: dates of "${e.company}" are not in your data`);
    for (const b of e.bullets) {
      nums(`bullet "${b}"`, b);
      grounded(b, `${e.title} ${e.company} ${e.city ?? ''} ${e.country ?? ''}`);
    }
  }
  for (const p of cv.projects)
    for (const b of p.bullets) {
      nums(`bullet "${b}"`, b);
      grounded(b, `${p.name} ${p.context}`);
    }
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
  return [...out, ...gapHits(cv)];
}

/** After the fix pass: whatever is still not in the seeker's data comes out of the CV. */
export function dropUnbacked(cv: Cv, seeker: Seeker, now = new Date()) {
  const removed: string[] = [];
  const bad = (part: Cv) => unbacked(part, seeker, now);
  const empty: Cv = {
    ...cv,
    summary: '',
    skills: [],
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
  const skills = cv.skills
    .map((g) => ({
      ...g,
      items: keep(
        g.items,
        (s) => ({ skills: [{ group: g.group, items: [s] }] }),
        (s) => `skill "${s}"`,
      ),
    }))
    .filter((g) => g.items.length);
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
      skills,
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
// Past-only forms: wrong for a current job. Past-or-present forms (cut, set...) are fine for both.
const PAST_ONLY =
  /^(built|led|ran|won|made|grew|taught|sold|wrote|drove|brought|kept|spent|held|met|gave|took|became|began|chose|drew|found|got|oversaw|undertook|sent|dealt|left|lost|paid|sought|stood|thought|told|understood|went|rebuilt|overcame|fought|rose|spoke|threw|upheld|withdrew|flew|bought|caught|did|knew|lent|meant|saw|shook|struck|wore)$/i;
const PAST_OR_PRESENT =
  /^(cut|set|put|spread|split|forecast|broadcast|shut|read|hit|cast|let|quit)$/i;
const PRESENT_ED =
  /^(need|exceed|feed|speed|proceed|succeed|seed|breed|embed)s?$/i;
const pastTense = (w: string) =>
  (/ed$/i.test(w) && !PRESENT_ED.test(w)) ||
  PAST_ONLY.test(w) ||
  PAST_OR_PRESENT.test(w);

/** Max pages: 2 when there is a lot of experience (5+ years: our reading of "a lot"), else 1. */
export const maxPages = (cv: Cv, now = new Date()) =>
  yearsOf(cv, now) >= 5 ? 2 : 1;

// Checks the model cannot fix (the data decides them), so they never ask for a fix pass; and the
// ones code already enforces. "Every skill in a bullet" is reported only: pushing on it makes models
// write bullets the facts do not hold.
const NO_PASS = new Set([
  'contact_line',
  'name_only',
  'every_skill_in_a_bullet',
  'bullets_per_job',
  'newest_job_first',
  'dates_one_format',
  'must_haves_in_skills',
  'reads_in_order',
]);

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
  const short = cv.experience.flatMap((e) => {
    const lo = isRecent(e, now) ? 3 : 2;
    return e.bullets.length < lo
      ? [`${e.title}, ${e.company}: ${e.bullets.length} (template ${lo}+)`]
      : [];
  });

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
      'skills_are_short_names',
      skillList.filter((s) => !isSkillName(s)).map((s) => `"${s}"`),
    ),
    c(
      'stacks_broken_into_parts',
      skillList
        .filter((s) => /\bstack\b/i.test(s) && !s.includes('('))
        .map((s) => `"${s}" is not broken into its parts`),
    ),
    c(
      'must_haves_in_skills',
      fit(post, seeker.source)
        .held.filter((m) => !skillList.some((s) => sameSkill(s, m)))
        .map((m) => `"${m}" is in your data but not in SKILLS`),
    ),
    c(
      'every_skill_in_a_bullet',
      skillList
        .filter((s) => !bullets.some((b) => formsOf(s).some((f) => has(b, f))))
        .map((s) => `"${s}"`),
    ),
    // Fewer bullets than the template asks is accepted: a job gets only as many as its facts.
    c(
      'bullets_per_job',
      [],
      short.length
        ? `fewer bullets, only what your data holds: ${short.join('; ')}`
        : 'ok',
    ),
    c(
      'tense',
      cv.experience.flatMap((e) =>
        e.bullets
          .map((b) => b.split(/\s+/)[0] ?? '')
          .filter((w) =>
            e.end === 'Present'
              ? (/ed$/i.test(w) && !PRESENT_ED.test(w)) || PAST_ONLY.test(w)
              : !pastTense(w),
          )
          .map(
            (w) =>
              `${e.title}, ${e.company}: "${w}" (${e.end === 'Present' ? 'current job: present tense' : 'ended job: past tense'})`,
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
    // "March 2024", or the year alone when the data has no month for it (never a made-up month).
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
    c('no_gap_in_cv', gapHits(cv)),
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
  gaps: string[]; // what the post asks that the seeker's data does not show (never written in the CV)
  usage: Usage;
}

const postText = (job: JobPost) =>
  `Title: ${job.title}\nCompany: ${job.company}\nLocation: ${job.location ?? ''}\nWork type: ${job.work_type ?? ''}\n\n${job.description.slice(0, 12000)}`;

// "2024-08-01" -> "2024-08"; "2022-01-01" (a year stored with no month) -> "2022".
const shown = (d: string | null) =>
  !d ? 'now' : d.endsWith('-01-01') ? d.slice(0, 4) : d.slice(0, 7);

/** What code decided, handed to the model so it only phrases it. */
function decided(post: Post, seeker: Seeker, now: Date) {
  const years = experienceYears(seeker, { experience: [] }, now);
  const { held, lacking } = fit(post, seeker.source);
  return [
    `YEARS: ${years >= 1 ? `${years} (counted by code from the full-time job dates; internships and volunteer roles not counted). Use exactly ${years}.` : 'under 1 year of full-time work: write no number of years.'}`,
    `JOBS AND TENSE:\n${
      seeker.jobs
        .map(
          (j) =>
            `- ${j.title}, ${j.company} (${shown(j.start)} to ${shown(j.end)}): ${j.end ? 'past' : 'present'} tense`,
        )
        .join('\n') ||
      '- a job that runs to now: present tense; every other job: past tense'
    }`,
    `SKILLS THE SEEKER HAS that the post asks (put in SKILLS, spelled this way): ${held.join(', ') || 'none'}`,
    `GAPS, the post asks and the seeker's data does not show (never write these anywhere): ${lacking.join(', ') || 'none'}`,
    `SEEKER'S OWN SKILLS LIST: ${seeker.skills.join(', ') || 'none'}`,
  ].join('\n\n');
}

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
  const read = await ask(
    'read_post',
    READ_POST,
    postSchema,
    postText(job),
    usage,
  );
  const post = { ...read, job_title: cleanTitle(read.job_title) };
  const data = `JOB POST (read):\n${JSON.stringify(post)}\n\n${decided(post, seeker, now)}\n\nSEEKER DATA:\n${seeker.source.slice(0, 24000)}`;
  let body = await ask('write', WRITE, cvSchema, data, usage);
  let removed: string[] = [];
  let cv = tidy(body, post, seeker, now, removed);
  let measured = await measure(cv, maxPages(cv, now));
  const failed = checks(cv, post, seeker, measured, now).filter(
    (x) => !x.ok && !NO_PASS.has(x.id),
  );
  // One fix pass for what failed; then what still fails is reported.
  if (failed.length) {
    try {
      body = await ask(
        'write',
        WRITE,
        cvSchema,
        `${data}\n\nYOUR LAST CV:\n${JSON.stringify(body)}\n\nIT FAILED THESE CHECKS, fix them and keep the rest (never add a fact the data does not hold; a bullet with no fact behind it goes, it is not rewritten into another claim):\n${failed.map((f) => `- ${f.id}: ${f.detail}`).join('\n')}`,
        usage,
      );
      removed = [];
      cv = tidy(body, post, seeker, now, removed);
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
  return {
    post,
    cv,
    markdown: toMarkdown(cv),
    file_name: fileName(cv),
    checks: final,
    failed: final.filter((x) => !x.ok).map((x) => x.id),
    removed: [...removed, ...dropped.removed],
    gaps: cv.gaps,
    usage,
  };
}
