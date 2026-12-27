import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import { metered } from '../usage/usage';

// The CV engine built from the manager's template (revised 28 Dec), and nothing else: it EDITS the
// seeker's original resume for one job post, keeps everything in it, and presents it as strongly as
// the facts allow. Its sections in its order, its Steps 1-4 for matching a post, its "BEFORE YOU SEND
// IT" list as code checks. It shares no rule with resume-v2. One more rule is the owner's: never
// invent a fact. So code decides what may be said (skills, years, months, titles, gaps, stage) and
// the model only phrases it.

// A whole CV in one call under many rules: the mini model that follows long instructions best.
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

const str = z.string();
const opt = z.string().nullable();
// Every bullet names the seeker's facts it restates: code checks they are the seeker's words.
const bullet = z.object({ text: str, facts: z.array(str) });
export const cvSchema = z.object({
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
    z.object({
      name: str,
      context: str,
      date: opt,
      link: opt,
      bullets: z.array(bullet),
    }),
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
      details: z.array(str), // honors, graduation project, diploma notes
    }),
  ),
  certifications: z.array(z.object({ name: str, issuer: opt, date: opt })),
  languages: z.array(z.object({ language: str, level: str })),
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
export type Stage = 'student' | 'recent_graduate' | 'experienced';
// The header lines, the stage and the years are decided by code from the seeker's data, never by the model.
export interface Cv extends Omit<CvBody, 'experience' | 'projects' | 'duties'> {
  stage: Stage;
  name: string;
  job_title: string;
  contact: string; // City, Country | phone | email
  links: string[]; // every link of the original resume, full address
  experience: Exp[];
  projects: Proj[];
  facts: Record<string, string[]>; // bullet -> the seeker's facts it restates
  restored: string[]; // original bullets put back word for word by code (not the model's writing)
  gaps: string[]; // what the post asks that the data does not show: never written in the CV...
  connectable: string[]; // ...except these must-haves, joined to a real tool (Step 4), at most 2
  years: {
    years: number;
    since: number | null;
    use: 'years' | 'since' | 'none';
  };
}

export interface Seeker {
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  links: string[]; // every link in the original resume and profile, full address
  skills: string[]; // the seeker's own skills list
  jobs: {
    title: string;
    company: string;
    start: string | null; // ISO; end null = now
    end: string | null;
    description: string | null;
  }[];
  projects: {
    name: string;
    role: string | null;
    description: string;
    technologies: string[];
    url: string | null;
    result: string | null;
  }[];
  educations: {
    institution: string;
    degree: string;
    field: string | null;
    end: string | null;
  }[];
  certifications: { name: string; issuer: string | null }[];
  languages: { language: string; proficiency: string | null }[];
  original: string; // the original resume's text, for "compare with the original"
  source: string; // the CV text and the profile: the only facts the CV may state
}

const WRITE = `You EDIT the seeker's original resume for one job post, following the template below section by section. Do not write a new, shorter one: keep everything in it. The goal is to get the candidate to the next step, a recruiter call or an interview, so present their background as strongly as the facts allow. Reply with the JSON only.

FACTS (most important): use only facts in SEEKER DATA. Every number, employer, job title, date, degree, university, certificate, language and skill must be there. If the data gives no number for a result, write the bullet without a number; never make one up. Never write anything listed under GAPS, except the Step 4 connection below.
The name, the job title line, the contact line and the links are written by code: do not write them.

SUMMARY: 2 to 4 lines. "[TITLE] [YEARS PHRASE] in [skill 1], [skill 2] and [skill 3]. [Best result, with a number]. [Second best result, or a strength the post asks for]." Use TITLE and YEARS PHRASE exactly as given below. The skills: the 2 or 3 the post lists first that the seeker has. Each result you put here must also appear as a bullet under its job, and must say what that line of the data says: the number with the same thing it measures (if the data says throughput rose 35%, never write latency fell 35%). Never mention on-site, hybrid or remote.
No experience yet: "Final-year [major] student at [university] with hands-on experience in [skill] from [project or internship]."

SKILLS: every technical skill from the original resume (ALL THEIR SKILLS below), in clear groups ("Languages", "Frameworks", "Tools"; or "Main skills", "Tools or software", "Methods"), with the post's skills first, each skill once. Never use a skill as a group name. Short names only (1-4 words), never a duty. Every must-have under SKILLS THE SEEKER HAS, spelled that way (if the post writes React.js, do not write ReactJS). Write short forms both ways: Customer Relationship Management (CRM). Break a stack into its parts: MERN Stack (MongoDB, Express.js, React.js, Node.js). No ratings, stars or percentages. No soft skills here: show them in bullets.

EXPERIENCE: every job, internship, freelance, teaching and volunteer role of the original, newest first; if two jobs are current, the one closest to the post first. title = their job title exactly as the original writes it, keeping labels such as Part-time, Remote, Internship. company, city and country as the data gives them (null if not). start/end as "Month Year" with the full month name ("March 2024") ONLY when the data writes that month; when the data has only a year, write only the year; end "Present" for a current job.
Keep every number and at least 80% of the original bullets, the ones closest to the post at the top. A job with no details in the original: no bullets (it stays one line).
Use the past tense for finished work, even in a current job ("Built", "Led"); present tense only for what is still going on in a current job.
Each bullet: {"text": the bullet, "facts": 1-3 quotes copied word for word (3-30 words each) from SEEKER DATA that the bullet restates}. The bullet says only what its facts say. The post's duty words may be used to phrase a fact that already shows that duty: take each main duty in the post and, where a fact shows it, write that bullet in the post's words.
Bullet shape: [Action verb] + [what you did] + [tool or method used] + [result with a number]. Also: the biggest achievement with the number before and after; a task from the post they already did, and how often or how much; who they worked with or led and what they delivered.
A skill in SKILLS should also appear in a bullet, so people see where it was used.
Weak: "Worked on the company website." Strong: "Built an online store with React.js, Node.js and MongoDB, connected through REST APIs, that handles 3,000 orders a month."
Numbers to look for: money made or saved, time saved, growth in %, customers served, team size, budget, reports or projects delivered.
Good verbs: Led, built, increased, reduced, managed, designed, launched, trained, negotiated, analyzed.

duties: each duty of the post, copied exactly, with the quotes from SEEKER DATA that show the seeker did it; [] when none.

PROJECTS: every project of the original, with its tools, link and results; the one using the most post skills first. context = university, company or personal project. Bullets as above: [What was built or solved], using [tools], which led to [result].

EDUCATION: every degree and diploma of the original. The full degree name ("Bachelor of Science", not "BSc"), the major, university, city, country, graduation date as for jobs ("Expected June 2027" while studying). gpa: copy it as the data writes it, null if none. details: honors such as Distinction, the graduation project, any other line the original has for it.

CERTIFICATIONS: every certificate of the original, the ones closest to the job first. If the post names a certificate the seeker has, copy the post's full name.

LANGUAGES: each language of the original, its level copied exactly as the original says it.

STEP 2, skills the seeker has but did not write (only for something the data names):
Always included: MERN Stack means MongoDB, Express.js, React.js and Node.js. React.js means JavaScript.
Clearly shown, so add it too: GitHub Actions means Git. NestJS means TypeScript and Object-Oriented Programming (OOP).
Depends on the stack: full stack can mean MERN, Laravel, Django or .NET: use the one named in the data.
(resume says -> always included -> clearly shown, add it too)
Full Stack Developer (MERN) -> MongoDB, Express.js, React.js, Node.js, JavaScript -> HTML5, CSS3, REST APIs, NoSQL
Laravel Developer -> PHP, Laravel -> MVC, SQL, back-end development
Flutter Developer -> Flutter, Dart -> Mobile app development, API integration
Data Analyst using Power BI -> Power BI, data visualization -> Reporting, dashboards, data analysis
Accountant using SAP -> SAP, accounting -> Financial reporting, journal entries
Media Buyer on Meta -> Meta Ads Manager, paid social -> Audience targeting, campaign reporting, budget management
Graphic Designer using Photoshop -> Adobe Photoshop, graphic design -> Photo editing, visual design
Sales using Salesforce -> Salesforce, Customer Relationship Management (CRM) -> Pipeline management, client follow-up
HR Specialist in recruitment -> Recruitment, candidate screening -> Interviewing, job posting, sourcing
Customer Service in a call center -> Customer service, phone support -> Complaint handling, working to targets

STEP 3, put the post's words in (only where a fact shows it):
"Developer. Made websites with MERN." -> "Full Stack Developer. Built 5 web apps with the MERN Stack (MongoDB, Express.js, React.js, Node.js)."
"Improved the site speed." -> "Fixed performance problems in a React.js app and cut page load time from 6 seconds to 2."
"Worked with a team." -> "Delivered new features every 2 weeks in an Agile team of 6."
(The numbers in these examples are examples: use only the seeker's.)

STEP 4, connect the gaps: for up to 2 of the must-haves under CONNECTABLE, connect the closest thing the seeker really used, in the summary or a bullet, naming that real tool and ending with "transferable to [missing one]" or "similar to [missing one]". Keep the missing one out of SKILLS.
(post wants -> resume has -> write this)
GCP -> AWS -> "Cloud experience with AWS (EC2, S3), transferable to Google Cloud Platform (GCP)."
Spring -> NestJS -> "Builds modular backends in NestJS, using dependency injection similar to Spring."
Salesforce -> HubSpot -> "Managed the sales pipeline in HubSpot CRM, with a workflow similar to Salesforce."

Never write: a photo, date of birth, marital status, national ID, a street address, the work type, [brackets] or any template text.`;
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
const STEP2: { when: string[][]; always: string[]; shown: string[] }[] = [
  {
    when: [['MERN']],
    always: ['MongoDB', 'Express.js', 'React.js', 'Node.js', 'JavaScript'],
    shown: ['HTML5', 'CSS3', 'REST APIs', 'NoSQL'],
  },
  {
    when: [['React.js', 'React', 'ReactJS']],
    always: ['JavaScript'],
    shown: [],
  },
  { when: [['GitHub Actions']], always: [], shown: ['Git'] },
  {
    when: [['NestJS']],
    always: [],
    shown: ['TypeScript', 'Object-Oriented Programming (OOP)'],
  },
  {
    when: [['Laravel']],
    always: ['PHP', 'Laravel'],
    shown: ['MVC', 'SQL', 'back-end development'],
  },
  {
    when: [['Flutter']],
    always: ['Flutter', 'Dart'],
    shown: ['Mobile app development', 'API integration'],
  },
  {
    when: [['Power BI'], ['Data Analyst', 'Data Analysis', 'Analyst']],
    always: ['Power BI', 'data visualization'],
    shown: ['Reporting', 'dashboards', 'data analysis'],
  },
  {
    when: [['SAP'], ['Accountant', 'Accounting']],
    always: ['SAP', 'accounting'],
    shown: ['Financial reporting', 'journal entries'],
  },
  {
    when: [
      ['Meta Ads', 'Facebook Ads', 'Meta Ads Manager'],
      ['Media Buyer', 'Media Buying'],
    ],
    always: ['Meta Ads Manager', 'paid social'],
    shown: ['Audience targeting', 'campaign reporting', 'budget management'],
  },
  {
    when: [['Photoshop'], ['Graphic Designer', 'Graphic Design']],
    always: ['Adobe Photoshop', 'graphic design'],
    shown: ['Photo editing', 'visual design'],
  },
  {
    when: [['Salesforce'], ['Sales']],
    always: ['Salesforce', 'Customer Relationship Management (CRM)'],
    shown: ['Pipeline management', 'client follow-up'],
  },
  {
    when: [
      ['Recruitment', 'Recruiting', 'Recruiter'],
      ['HR', 'Human Resources'],
    ],
    always: ['Recruitment', 'candidate screening'],
    shown: ['Interviewing', 'job posting', 'sourcing'],
  },
  {
    when: [['Call Center', 'Call Centre'], ['Customer Service']],
    always: ['Customer service', 'phone support'],
    shown: ['Complaint handling', 'working to targets'],
  },
];
/** Skills Step 2 allows for this seeker (their data names the stack or job). */
export function step2Skills(src: string): string[] {
  return STEP2.filter((r) =>
    r.when.every((g) => g.some((w) => inSource(src, w))),
  ).flatMap((r) => [...r.always, ...r.shown]);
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

// Step 4 of the template: "transferable to X" / "similar to X" connects a gap to a tool the seeker used.
export const CONNECT =
  /\b(?:transferable|similar|comparable|equivalent)\s+to\b/i;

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
  // A Step 4 clause ("..., transferable to GCP") is the template's own connection, not a claim: not counted.
  const said = content(
    words(text.split(CONNECT)[0]).trim().split(' ').slice(1).join(' '),
  );
  const backed = said.filter(
    (w) => factStems.has(stem(w)) || head.has(stem(w)),
  );
  return said.length && backed.length / said.length < 0.5
    ? 'it says more than its facts'
    : '';
}

// A summary result is a claim like a bullet: "latency by 35%" is not backed by "throughput about 35%".
const noYears = (s: string) =>
  s.replace(YEARS_RE, '').replace(/\bsince\s+\d{4}\b/gi, '');
const afterVerb = (s: string) =>
  content(words(s).trim().split(' ').slice(1).join(' '));
/** The clause of a text that holds the number ('' = none). */
const clauseWith = (text: string, n: string) =>
  text.split(/[,;]|(?<=\.)\s+/).find((c) => numbersIn(c).includes(n)) ?? '';
/** What a number measures: the 2 content words each side of it in its clause (stems). */
export function claimOf(text: string, n: string, skipVerb = false): string[] {
  const toks = words(clauseWith(text, n)).trim().split(' ');
  const i = toks.indexOf(n);
  const is = (w: string) => content(w).length > 0;
  const near =
    i < 0
      ? toks.filter(is) // "1,200" is two words here: the whole clause
      : [
          ...toks
            .slice(skipVerb ? 1 : 0, i)
            .filter(is)
            .slice(-2),
          ...toks
            .slice(i + 1)
            .filter(is)
            .slice(0, 2),
        ];
  return near.map(stem);
}
/** Why a summary sentence with a number is not the line that holds that number ('' = it is). */
export function summaryIssue(sentence: string, title: string, src: string) {
  const s = noYears(sentence);
  const nums = numbersIn(s);
  if (!nums.length) return '';
  // the seeker's data cut into lines and sentences (a field of the profile JSON is its own piece)
  const lines = src
    .split(/\n|(?<=[.;])\s+|"/)
    .filter((l) => numbersIn(l).some((n) => nums.includes(n)));
  const backing = new Set([...lines, title].flatMap(content).map(stem));
  const said = afterVerb(s.split(CONNECT)[0]);
  const backed = said.filter((w) => backing.has(stem(w)));
  return said.length && backed.length / said.length < 0.5
    ? `"${sentence}" says more than the line that holds its number`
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
/** The summary's years: jobs, internships, freelance work and teaching counted together (the
 * template's rule), overlaps once, in whole years; and the year the first of them started. */
export function experienceYears(
  seeker: Pick<Seeker, 'jobs'>,
  cv: { experience: { start: string; end: string }[] },
  now = new Date(),
): { years: number; since: number | null } {
  const jobs = seeker.jobs.length
    ? seeker.jobs.map((j) => ({ start: j.start, end: j.end }))
    : cv.experience;
  const spans = jobs
    .filter((j) => j.start)
    .map((j) => [monthsOf(j.start, now), monthsOf(j.end, now)])
    .filter((s): s is [number, number] => s[0] !== null && s[1] !== null);
  return {
    years: Math.floor(spanYears(spans)),
    since: spans.length
      ? Math.floor(Math.min(...spans.map((s) => s[0])) / 12)
      : null,
  };
}
const YEARS_RE =
  /\b(?:(?:over|more than|almost|nearly|about|around|approximately|roughly)\s+)?(\d+)\+?\s*years?(?=\s+(?:of|in)\b|['’]|\s+experience)/gi;
const summaryYears = (s: string) =>
  [...s.matchAll(YEARS_RE)].map((m) => Number(m[1]));

const RATING =
  /\s*(\(?\s*\d{1,3}\s*%\s*\)?|[★☆●○■□]+|\(\s*(expert|advanced|intermediate|beginner|basic|\d\s*\/\s*\d+)\s*\))\s*/gi;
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

// "GPA: 3.2/4.0" in the seeker's data, written the template's way ("3.2 out of 4.0").
const gpaInSource = (src: string) => {
  const m =
    /\bGPA\b[^\d\n]{0,12}(\d(?:\.\d+)?)\s*(?:\/|out of)\s*(\d(?:\.\d+)?)/i.exec(
      src,
    );
  return m ? `${m[1]} out of ${m[2]}` : null;
};

// Senior, Lead or Manager stays in the post's title only when one of the seeker's own job titles shows
// that level. Only a level word before the role is dropped ("Senior Full Stack Developer" -> "Full
// Stack Developer"): as the last word it is the role itself ("Sales Manager") and stays.
const LEVEL = /^(senior|sr\.?|lead|manager)$/i;
export function titleAtTheirLevel(
  title: string,
  theirTitles: string[],
): string {
  const shown = (w: string) =>
    theirTitles.some(
      (t) =>
        words(t).includes(
          ` ${w.toLowerCase().replace(/^sr\.?$/, 'senior')} `,
        ) ||
        (/^sr/i.test(w) && /\bsr\b/i.test(t)),
    );
  const ws = title.split(/\s+/);
  return ws
    .filter((w, i) => i === ws.length - 1 || !LEVEL.test(w) || shown(w))
    .join(' ');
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
  // a digit glued to a word before it is a name (B2B, GA4), not a number; "Aug2022" is never "022"
  const digits: string[] =
    s.match(/(?<![\p{L}\p{N}])\d[\d,]*(?:\.\d+)?/gu) ?? [];
  const named: string[] = s.toLowerCase().match(/\b[a-z]+\b/g) ?? [];
  return [
    ...digits.map((n) => n.replace(/,/g, '').replace(/\.0+$/, '')),
    ...named.map((w) => NUMBER_WORDS[w]).filter(Boolean),
  ];
}

/** Where the CV writes a gap (something the post asks that the seeker's data does not show). */

// ---------- code: what the template says, applied after each answer ----------

const early = (cv: { stage: Stage }) =>
  cv.stage === 'student' || cv.stage === 'recent_graduate';
const SOFT =
  /^(communication|communication skills|teamwork|team work|team player|leadership|problem solving|problem-solving|time management|adaptability|creativity|critical thinking|attention to detail|interpersonal skills|work ethic|self-motivated|fast learner|flexibility|collaboration)$/i;
// Labels the template keeps on a job title.
const LABEL_WORDS =
  'part[- ]time|full[- ]time|remote|hybrid|internship|intern|freelance|contract|volunteer|temporary';
// The labels at the end of a title: "Engineer (Part-time, Remote)", "Developer - Intern".
const LABEL = new RegExp(
  `\\s*(?:\\(\\s*|[-–—,]\\s*)((?:${LABEL_WORDS})(?:\\s*,\\s*(?:${LABEL_WORDS}))*)\\s*\\)?\\s*$`,
  'i',
);
/** The job title with every label its original header lines show (title, company or date line). */
function withLabels(title: string, lines: string[]): string {
  const base = title.replace(LABEL, '').trim();
  const out: string[] = [];
  for (const m of lines
    .join(' ')
    .matchAll(new RegExp(`\\b(${LABEL_WORDS})\\b`, 'gi'))) {
    const key = compact(m[1]).slice(0, 6); // "intern" = "internship"
    if (
      compact(base).includes(key) ||
      out.some((o) => compact(o).startsWith(key))
    )
      continue;
    out.push(m[1][0].toUpperCase() + m[1].slice(1));
  }
  return out.length ? `${base} (${out.join(', ')})` : base;
}
// Group headings, never skills: the usual ones, and the headings the original's own skills section uses
// ("AI & Payments: Stripe, OpenAI" or "AI & Payments" alone on its line). A label the original also
// writes elsewhere ("Python: Django, Flask" and Python in a bullet) is a skill used as a heading: kept.
const HEADING =
  /^(programming |technical |soft |main |other |core )?(languages?|frameworks?|libraries|tools?|technologies|databases?|security|validation|methodolog(y|ies)|methods|platforms|others?|skills|concepts|cloud & devops|devops & cloud)$/i;
export function headingsOf(original: string): Set<string> {
  const out = new Set<string>();
  const all = words(original);
  const once = (t: string) => all.split(words(t)).length === 2;
  for (const l of original.split('\n')) {
    const label = /^\s*(?![•●▪◦*–-])([^:,.\n]{2,40}?)\s*:\s*\S[^\n]*,/.exec(
      l,
    )?.[1];
    if (label && once(label)) out.add(compact(label));
    if (/^\s*[^,.:\n]{1,30}\s&\s[^,.:\n]{1,30}$/.test(l)) out.add(compact(l));
  }
  return out;
}
// One skill written two ways ("OOP" / "Object-Oriented Programming (OOP)", "React" / "React.js",
// "Agile Scrum" / "Agile/Scrum"): the same keys.
const skillKeys = (s: string) => {
  const m = /^(.*?)\s*\(([^,]*)\)\s*$/.exec(s);
  return (m ? [m[1], m[2]] : [s])
    .map((x) => plural(compact(x).replace(/js$/, '')))
    .filter(Boolean);
};
const sameName = (a: string, b: string) => {
  const x = compact(a);
  const y = compact(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
};
/** An ISO date of the profile in the template's format, with no month the data does not write. */
const fromIso = (iso: string | null, src: string) =>
  iso ? noNewMonth(normDate(iso.slice(0, 7)), src) : null;
const sentences = (s: string | null) =>
  (s ?? '')
    .split(/\n|(?<=[.;])\s+/)
    .map((x) => x.trim().replace(/^[-•*●▪◦]\s*/, ''))
    .filter((x) => x.split(/\s+/).length >= 3);

/**
 * Students and recent graduates get EDUCATION above EXPERIENCE. Decided here in code, not by the
 * model (it gave different answers for the same seeker): student = a degree still in progress (an
 * end date ahead, or "Expected" in the resume); recent graduate = graduated in the last 2 years and
 * under 2 years of work counted the template's way; anyone else is experienced.
 */
export function stageOf(seeker: Seeker, now = new Date()): Stage {
  const today = monthsOf('Present', now)!;
  const ends = seeker.educations
    .map((e) => monthsOf(e.end, now))
    .filter((m): m is number => m !== null && !!m);
  if (
    seeker.educations.some((e) => e.end && monthsOf(e.end, now)! > today) ||
    /\bexpected\b[^\n]{0,30}\b20\d\d\b/i.test(seeker.original)
  )
    return 'student';
  const work = experienceYears(seeker, { experience: [] }, now).years;
  return ends.length && today - Math.max(...ends) <= 24 && work < 2
    ? 'recent_graduate'
    : 'experienced';
}

/** The years phrase the summary must use: "N+ years", or the start year when N is below what the post asks. */
export function yearsFor(
  post: Post,
  seeker: Seeker,
  cv: { experience: { start: string; end: string }[] },
  now = new Date(),
): Cv['years'] {
  const { years, since } = experienceYears(seeker, cv, now);
  const asked = Number(/(\d+)/.exec(post.years ?? '')?.[1] ?? 0);
  if (years >= 1 && years >= asked) return { years, since, use: 'years' };
  return { years, since, use: since ? 'since' : 'none' };
}
const yearsPhrase = (y: Cv['years']) =>
  y.use === 'years'
    ? `with ${y.years}+ years of hands-on experience`
    : y.use === 'since'
      ? `with hands-on experience since ${y.since}`
      : 'with hands-on experience';
const WITH_YEARS =
  /\bwith\s+(?:(?:over|more than|almost|nearly|about|around|approximately|roughly)\s+)?\d+\+?\s*years?\s+of\s+(?:hands-on\s+|professional\s+|relevant\s+)?experience/gi;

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
  const postTerms = postSkills.flatMap(alternatives);
  const ofPost = (s: string) => postTerms.some((a) => sameSkill(a, s));
  const hits = (text: string) => postTerms.filter((t) => has(text, t)).length;
  const mine = (s: string) => seeker.skills.some((p) => sameSkill(p, s));
  const facts: Record<string, string[]> = {};
  const texts = (bs: { text: string; facts: string[] }[]) =>
    bs
      .map((b) => {
        const t = b.text.trim().replace(/^[-•*]\s*/, '');
        facts[t] = b.facts;
        return t;
      })
      .filter(Boolean);
  // The bullets closest to the post on top (the order among equals stays the model's).
  const closestFirst = (bs: string[]) =>
    [...bs].sort((a, b) => hits(b) - hits(a));

  // EXPERIENCE: every job of the original, its title and dates as the original has them (a label
  // such as Part-time kept), no month the data does not write; a job the model left out comes back
  // as one line. Newest first; of two current jobs, the one closest to the post first.
  const used = new Set<number>();
  const blocks = jobBlocks(seeker);
  const jobOf = new Map<Exp, number>();
  const experience: Exp[] = body.experience.map((e) => {
    let start = noNewMonth(e.start, src) ?? '';
    let end = noNewMonth(e.end, src) ?? 'Present';
    let title = e.title.trim();
    const i = seeker.jobs.findIndex(
      (j, k) =>
        !used.has(k) &&
        sameName(j.company, e.company) &&
        sameName(j.title, title.replace(LABEL, '')),
    );
    const k =
      i >= 0
        ? i
        : seeker.jobs.findIndex(
            (j, n) => !used.has(n) && sameName(j.company, e.company),
          );
    if (k >= 0) {
      used.add(k);
      const j = seeker.jobs[k];
      // the original title with the labels of its header (the model's own label only with no header)
      title = withLabels(
        j.title,
        blocks[k].header.length
          ? blocks[k].header
          : [title].filter((t) => has(src, LABEL.exec(t)?.[1] ?? '')),
      );
      // the original's dates, always (a month only where the data writes it)
      start = fromIso(j.start, src) ?? start;
      end = j.end ? (fromIso(j.end, src) ?? end) : 'Present';
    }
    const out = {
      ...e,
      title,
      start,
      end,
      bullets: closestFirst(texts(e.bullets)),
    };
    if (k >= 0) jobOf.set(out, k);
    return out;
  });
  seeker.jobs.forEach((j, k) => {
    if (used.has(k)) return;
    const e: Exp = {
      title: withLabels(j.title, blocks[k].header),
      company: j.company,
      city: null,
      country: null,
      start: fromIso(j.start, src) ?? '',
      end: j.end ? (fromIso(j.end, src) ?? '') : 'Present',
      bullets: [],
    };
    jobOf.set(e, k);
    experience.push(e);
  });
  // Every original bullet or detail of a job that no bullet of the CV keeps comes back word for word
  // at the end of its job (the seeker's own words: grounded as they are). A one-line job with a detail
  // after ":" keeps that detail.
  const restored: string[] = [];
  for (const [e, k] of jobOf)
    for (const d of blocks[k].details) {
      if (
        covers(
          d.line,
          experience.flatMap((x) => x.bullets),
          facts,
        )
      )
        continue;
      const t = d.text[0].toUpperCase() + d.text.slice(1);
      e.bullets.push(t);
      facts[t] = d.facts;
      restored.push(t);
    }
  const jobHits = (e: Exp) => hits(`${e.title} ${e.bullets.join(' ')}`);
  experience.sort(
    (a, b) =>
      (a.end === 'Present' && b.end === 'Present'
        ? jobHits(b) - jobHits(a)
        : (monthsOf(b.end, now) ?? 0) - (monthsOf(a.end, now) ?? 0)) ||
      (monthsOf(b.start, now) ?? 0) - (monthsOf(a.start, now) ?? 0),
  );

  // SUMMARY: the years phrase is decided here from the job dates (jobs, internships, freelance and
  // teaching together), never taken from the model or the post.
  const years = yearsFor(post, seeker, { experience }, now);
  let summary = body.summary.replace(WITH_YEARS, yearsPhrase(years));
  if (years.use === 'years')
    summary = summary.replace(YEARS_RE, `${years.years}+ years`);

  // SKILLS: short names the seeker's data backs (or Step 2 adds), no ratings, the post's spelling;
  // every technical skill of the original; the post's first; each once; no cap (the template keeps all).
  const { held } = fit(post, src);
  const seen = new Set<string>();
  const headings = headingsOf(seeker.original);
  const isHeading = (s: string) =>
    !ofPost(s) && (HEADING.test(s.trim()) || headings.has(compact(s)));
  const keepSkill = (s: string) => {
    if (!s || seen.has(compact(s))) return false;
    if (isHeading(s))
      return void removed.push(`skill "${s}" (a group heading, not a skill)`);
    if (!isSkillName(s))
      return void removed.push(`skill "${s}" (a duty, not a skill name)`);
    if (SOFT.test(s))
      return void removed.push(`skill "${s}" (a soft skill: shown in bullets)`);
    if (!backedSkill(src, s))
      return void removed.push(`skill "${s}" (not in your data)`);
    return seen.add(compact(s));
  };
  const spell = (s: string) =>
    postTerms.find((p) => compact(p) === compact(s)) ?? s;
  const groups = new Map<string, string[]>();
  const into = (group: string, items: string[]) =>
    groups.set(group, [...(groups.get(group) ?? []), ...items]);
  // A skill is never a group name: such a group is renamed and its name, if backed, joins its items.
  const generic = (i: number) => (i === 0 ? 'Main skills' : 'Other skills');
  body.skills.forEach((g, i) => {
    const name = g.group.trim();
    const isSkill =
      !isHeading(name) &&
      (ofPost(name) ||
        mine(name) ||
        backedSkill(src, name) ||
        seeker.skills.some((s) => compact(s) === compact(name)));
    const items = [...(isSkill ? [name] : []), ...g.items]
      .map((s) => spell(s.replace(RATING, ' ').trim()))
      .filter((s) => keepSkill(s));
    into(isSkill ? generic(i) : name, items);
  });
  const first = [...groups.keys()][0] ?? 'Main skills';
  groups.set(first, [
    ...held.filter((s) => keepSkill(s)),
    ...(groups.get(first) ?? []),
  ]);
  const rest = [...seeker.skills.map(spell), ...step2Skills(src)].filter((s) =>
    keepSkill(s),
  );
  if (rest.length) into('Other skills', rest);
  // Each skill once: of two spellings, the post's, else the longer one (the long form with its
  // abbreviation), kept where it first came.
  const better = (s: string) =>
    (postTerms.some((p) => compact(p) === compact(s)) ? 1000 : 0) + s.length;
  const best = new Map<string, string>();
  for (const s of [...groups.values()].flat())
    for (const k of skillKeys(s)) {
      const was = best.get(k);
      best.set(k, was && better(was) >= better(s) ? was : s);
    }
  const placed = new Set<string>();
  for (const [group, items] of groups)
    groups.set(
      group,
      items.flatMap((s) => {
        const keys = skillKeys(s);
        if (keys.some((k) => placed.has(k))) return [];
        const pick = keys
          .map((k) => best.get(k) ?? s)
          .reduce((a, b) => (better(b) > better(a) ? b : a), s);
        for (const k of [...keys, ...skillKeys(pick)]) placed.add(k);
        return [pick];
      }),
    );
  const rank = (s: string) => (ofPost(s) ? 2 : mine(s) ? 1 : 0);
  const skills = [...groups]
    .map(([group, items]) => ({
      group,
      items: [...items].sort((a, b) => rank(b) - rank(a)),
    }))
    .filter((g) => g.items.length)
    .sort(
      (a, b) =>
        Math.max(...b.items.map(rank)) - Math.max(...a.items.map(rank)) ||
        b.items.filter(ofPost).length - a.items.filter(ofPost).length,
    );

  // PROJECTS: every project of the original (one the model left out comes back from the profile,
  // its own sentences as bullets), its link kept; the most post skills first. For everyone.
  const projects: Proj[] = body.projects.map((p) => {
    const o = seeker.projects.find((x) => sameName(x.name, p.name));
    return {
      ...p,
      date: noNewMonth(p.date, src),
      link: p.link || o?.url || null,
      bullets: closestFirst(texts(p.bullets)),
    };
  });
  for (const o of seeker.projects)
    if (!projects.some((p) => sameName(p.name, o.name)))
      projects.push({
        name: o.name,
        context: o.role || 'Personal project',
        date: null,
        link: o.url,
        bullets: texts([
          ...sentences(o.description).map((s) => ({ text: s, facts: [s] })),
          ...(o.result ? [{ text: o.result, facts: [o.result] }] : []),
          ...(o.technologies.length
            ? [
                {
                  text: `Used ${o.technologies.join(', ')}.`,
                  facts: [o.technologies.join(', ')],
                },
              ]
            : []),
        ]),
      });
  const projectHits = (p: Proj) => hits(`${p.name} ${p.bullets.join(' ')}`);
  projects.sort((a, b) => projectHits(b) - projectHits(a));

  // EDUCATION: every degree and diploma, the GPA (read from the data when the model left it out),
  // honors and the graduation project kept.
  const gpa = gpaInSource(src);
  const education = body.education.map((e, i) => ({
    ...e,
    date: noNewMonth(e.date, src),
    gpa: e.gpa || (i === 0 ? gpa : null),
    details: e.details.map((d) => d.trim()).filter(Boolean),
  }));
  for (const o of seeker.educations)
    if (!education.some((e) => sameName(e.university, o.institution)))
      education.push({
        degree: o.degree,
        major: o.field,
        university: o.institution,
        city: null,
        country: null,
        date: fromIso(o.end, src),
        gpa: education.length ? null : gpa,
        details: [],
      });

  // CERTIFICATIONS: every certificate, the post's full name when it names one the seeker has, the
  // ones closest to the job first.
  const certifications = body.certifications.map((c) => {
    const named = post.certificates.find(
      (p) =>
        sameSkill(p, c.name) ||
        compact(acronym(p)) === compact(c.name) ||
        compact(acronym(c.name)) === compact(p),
    );
    return { ...c, name: named ?? c.name, date: noNewMonth(c.date, src) };
  });
  for (const o of seeker.certifications)
    if (
      !certifications.some(
        (c) =>
          sameName(c.name, o.name) ||
          sameSkill(c.name, o.name) ||
          compact(acronym(c.name)) === compact(o.name),
      )
    )
      certifications.push({ name: o.name, issuer: o.issuer, date: null });
  const certHits = (c: { name: string }) =>
    hits(c.name) +
    (post.certificates.some((p) => sameSkill(p, c.name)) ? 5 : 0);
  certifications.sort((a, b) => certHits(b) - certHits(a));

  // LANGUAGES: every language, its level exactly as the original says it.
  const langSeen = new Set<string>();
  const languages = [
    ...body.languages,
    ...seeker.languages.map((l) => ({
      language: l.language,
      level: l.proficiency ?? '',
    })),
  ]
    .filter(
      (l) =>
        !langSeen.has(compact(l.language)) && langSeen.add(compact(l.language)),
    )
    .map((l) => {
      const o = seeker.languages.find(
        (x) => compact(x.language) === compact(l.language),
      );
      return { ...l, level: o?.proficiency || l.level.trim() };
    });

  // GAPS: what the post asks that the data does not show, and each duty no fact of the seeker's shows.
  const shownDuty = (d: string) =>
    body.duties.some(
      (x) =>
        compact(x.duty) === compact(d) && x.facts.some((f) => quoted(src, f)),
    );
  const gaps = [
    ...fit(post, src).lacking,
    ...post.duties.filter((d) => !shownDuty(d)),
  ];
  const theirTitles = seeker.jobs.length
    ? seeker.jobs.map((j) => j.title)
    : body.experience.map((e) => e.title);

  return {
    stage: stageOf(seeker, now),
    name: cleanName(seeker.name),
    job_title: titleAtTheirLevel(cleanTitle(post.job_title), theirTitles),
    // One phone number; city and country only (no street address). The post's city is not put here:
    // that would state where the seeker lives, which is a fact only their data can give.
    contact: [
      [seeker.city, seeker.country].filter(Boolean).join(', '),
      seeker.phone,
      seeker.email,
    ]
      .filter(Boolean)
      .join(' | '),
    links: seeker.links,
    summary: summary.trim(),
    skills,
    experience,
    projects,
    education,
    certifications,
    languages,
    facts,
    restored,
    gaps,
    connectable: post.must_have.filter((s) => !holds(src, s)),
    years,
  };
}

// ---------- the owner's rule: never invent a fact ----------

/**
 * Where the CV writes a gap. Allowed only as the template's Step 4: in the summary or a bullet (never
 * SKILLS), for at most 2 must-haves, after a real tool of the seeker's, as "transferable/similar to X".
 */
export function gapHits(cv: Cv, seeker: Seeker): string[] {
  const parts: [string, string][] = [
    ['summary', cv.summary],
    ...cv.skills.flatMap((g) =>
      g.items.map((s): [string, string] => ['skills', s]),
    ),
    ...[...cv.experience, ...cv.projects].flatMap((e) =>
      e.bullets.map((b): [string, string] => [`bullet "${b}"`, b]),
    ),
  ];
  const tools = [...cv.skills.flatMap((g) => g.items), ...seeker.skills];
  const connects = (text: string, alt: string) => {
    const m = CONNECT.exec(text);
    if (!m) return false;
    const before = text.slice(0, m.index);
    return (
      has(text.slice(m.index), alt) &&
      !has(before, alt) &&
      tools.some((t) => formsOf(t).some((f) => has(before, f)))
    );
  };
  const joined = new Set<string>();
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
      if (!hit) continue;
      if (
        where !== 'skills' &&
        cv.connectable.includes(gap) &&
        connects(text, hit) &&
        (joined.has(gap) || joined.size < 2)
      ) {
        joined.add(gap);
        continue;
      }
      out.push(`${where}: "${hit}" is not in your data (gap)`);
    }
  return out;
}

const WORK_TYPE = /\b(on[- ]?site|hybrid|remote)\b/i;

/** What the CV states that the seeker's data does not (or the template forbids): each as a readable line. */
export function unbacked(cv: Cv, seeker: Seeker): string[] {
  const src = seeker.source;
  const known = new Set(numbersIn(src));
  const out: string[] = [];
  const nums = (where: string, text: string, allow: number[] = []) => {
    const bad = numbersIn(text).filter(
      (n) => !known.has(n) && !allow.includes(Number(n)),
    );
    if (bad.length)
      out.push(`${where}: number ${bad.join(', ')} is not in your data`);
  };
  const y = cv.years;
  for (const n of summaryYears(cv.summary))
    if (y.use !== 'years' || n !== y.years)
      out.push(
        `summary: ${n} years of experience; the job dates give ${yearsPhrase(y).replace(/^with /, '')}`,
      );
  for (const m of cv.summary.matchAll(/\bsince\s+(\d{4})\b/gi))
    if (y.since === null || Number(m[1]) < y.since)
      out.push(
        `summary: "since ${m[1]}" is before the first job (${y.since ?? 'none'})`,
      );
  if (WORK_TYPE.test(cv.summary))
    out.push(
      `summary: mentions the work type ("${WORK_TYPE.exec(cv.summary)?.[0]}")`,
    );
  nums('summary', cv.summary.replace(YEARS_RE, ''));
  for (const sentence of cv.summary.split(/(?<=\.)\s+/)) {
    const why = summaryIssue(sentence, cv.job_title, src);
    if (why) out.push(`summary: ${why}`);
  }
  const yearOk = (d: string | null) =>
    (d?.match(/\d{4}/g) ?? []).every((x) => src.includes(x));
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
  return [...out, ...gapHits(cv, seeker)];
}

/** After the fix pass: whatever is still not in the seeker's data comes out of the CV. */
/** A bullet removed at the end (an unbacked rewrite) leaves its original line uncovered: that line comes back, word for word. */
export function restoreDropped(cv: Cv, seeker: Seeker): Cv {
  const blocks = jobBlocks(seeker);
  const facts = { ...cv.facts };
  const restored = [...cv.restored];
  const experience = cv.experience.map((e) => ({
    ...e,
    bullets: [...e.bullets],
  }));
  seeker.jobs.forEach((j, k) => {
    const e = experience.find((x) => sameName(j.company, x.company));
    if (!e || !blocks[k]) return;
    for (const d of blocks[k].details) {
      if (
        covers(
          d.line,
          experience.flatMap((x) => x.bullets),
          facts,
        )
      )
        continue;
      const t = d.text[0].toUpperCase() + d.text.slice(1);
      e.bullets.push(t);
      facts[t] = d.facts;
      restored.push(t);
    }
  });
  return { ...cv, experience, facts, restored };
}

export function dropUnbacked(cv: Cv, seeker: Seeker) {
  const removed: string[] = [];
  const bad = (part: Cv) => unbacked(part, seeker);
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
      const why = bad({ ...empty, summary: s });
      if (why.length)
        removed.push(`summary sentence "${s}" (${why.join('; ')})`);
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

// ---------- compare with the original resume ----------

// Lines that hold no result: the contact line (email or phone) and a skills line ("Tools: Git, Docker").
const CONTACT_LINE = /\S+@\S+|\+?\d[\d\s-]{7,}\d/;
// a label, then a comma list with no sentence in it ("Node.js" has a dot, a sentence ends with ". ")
const listLine = (l: string) =>
  /^\s*(?![•●▪◦*–-])[^:\n]{2,40}:[^\n]*,/.test(l) && !/\.(\s|$)/.test(l);
/** Numbers of the original resume that must still be there (not dates, phones, links or skill lists). */
export function originalNumbers(original: string): string[] {
  const t = original
    .split('\n')
    .filter((l) => !CONTACT_LINE.test(l) && !listLine(l))
    .join('\n')
    .replace(YEARS_RE, ' ') // "6 years of experience": the template writes the years from the dates
    .replace(
      /https?:\/\/\S+|www\.\S+|\S+\.(com|net|io|dev|me|org|app|ai|co)\b\S*/gi,
      ' ',
    )
    .replace(/\+?\d[\d\s-]{7,}\d/g, ' ')
    .replace(/\b\d{1,2}[/.-](?:19|20)\d{2}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}\s*[-–/]\s*\d{2,4}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ');
  return [...new Set(numbersIn(t))];
}
/** The original's bullets: lines marked as bullets in the resume, and every detail line of its jobs. */
export function originalBullets(seeker: Seeker): string[] {
  const marked = seeker.original
    .split('\n')
    .map((l) => /^\s*[•●▪◦\-*–]\s+(.*\S)/.exec(l)?.[1] ?? '')
    .filter((l) => l.split(/\s+/).length >= 3);
  const details = jobBlocks(seeker).flatMap((b) =>
    b.details.map((d) => d.line),
  );
  return [
    ...new Set([
      ...marked,
      ...details.filter((d) => !marked.some((m) => compact(m) === compact(d))),
    ]),
  ];
}
/** A bullet keeps an original line: it quotes a piece of it, or has half its words. */
function covers(line: string, bullets: string[], facts: Cv['facts']) {
  const want = content(line).map(stem);
  return bullets.some(
    (b) =>
      (facts[b] ?? []).some(
        (f) => words(f).trim() && words(line).includes(words(f)),
      ) ||
      (want.length > 0 &&
        want.filter((w) => content(b).map(stem).includes(w)).length /
          want.length >=
          0.5),
  );
}
/** The original bullets no bullet of the CV keeps. */
export function lostBullets(cv: Cv, seeker: Seeker): string[] {
  const mine = [
    ...cv.experience.flatMap((e) => e.bullets),
    ...cv.projects.flatMap((p) => p.bullets),
  ];
  return originalBullets(seeker).filter((l) => !covers(l, mine, cv.facts));
}

// Where each job sits in the original resume: its header lines (title, company, dates: where labels
// such as Part-time or Remote are written) and its detail lines, up to the next job or section.
const GLYPH = /^\s*[•●▪◦*–-]\s+/;
const SECTION_LINE =
  /^\s*(education|projects?|skills|technical skills|certifications?|courses|languages|summary|profile|about me|awards|volunteering|references|interests)\b\s*(:|$)/i;
const capsLine = (l: string) =>
  /[A-Z]{3}/.test(l) && !/\p{Ll}/u.test(l) && l.trim().split(/\s+/).length <= 5;
const LABEL_TOKENS = new Set(
  'part time full remote hybrid intern internship freelance contract volunteer temporary present now current to till until'.split(
    ' ',
  ),
);
export function jobBlocks(seeker: Seeker) {
  const lines = seeker.original.split('\n');
  const place = words(`${seeker.city ?? ''} ${seeker.country ?? ''}`);
  // nothing but dates, places and labels: "Dec 2025 – Present", "Cairo, Egypt · Remote (Part-time)"
  const whenWhere = (l: string) =>
    words(l)
      .trim()
      .split(' ')
      .filter(
        (w) =>
          w &&
          !/^\d+$/.test(w) &&
          !LABEL_TOKENS.has(w) &&
          !place.includes(` ${w} `) &&
          !(w.length >= 3 && MONTHS.some((m) => m.toLowerCase().startsWith(w))),
      ).length < 2;
  // another part of the resume: a school, a project or a certificate of the profile
  const elsewhere = (l: string) =>
    [
      ...seeker.educations.map((e) => e.institution),
      ...seeker.projects.map((p) => p.name),
      ...seeker.certifications.map((c) => c.name),
    ].some((n) => n && has(l, n));
  const taken = new Set<number>();
  const at = seeker.jobs.map((j) => {
    const find = (ok: (l: string) => boolean) =>
      lines.findIndex((l, i) => !taken.has(i) && has(l, j.company) && ok(l));
    let i = find((l) => has(l, j.title));
    if (i < 0) i = find((l) => l.split(/\s+/).length <= 12);
    if (i >= 0) taken.add(i);
    return i;
  });
  // the job starts at its title line when the title sits above the company (dates may be between)
  const starts = at.map((i, k) => {
    if (i < 0 || has(lines[i], seeker.jobs[k].title)) return i;
    for (let n = i - 1; n >= Math.max(0, i - 3); n--) {
      if (has(lines[n], seeker.jobs[k].title)) return n;
      if (!whenWhere(lines[n])) break;
    }
    return i;
  });
  return seeker.jobs.map((j, k) => {
    const i = at[k];
    if (i < 0)
      return {
        header: [] as string[],
        details: sentences(j.description).map((t) => ({
          line: t,
          text: t,
          facts: [t],
        })),
      };
    const header = lines.slice(starts[k], i + 1);
    const items: { raw: string; glyph: boolean; sub: string }[] = [];
    const colon = lines[i].indexOf(':');
    if (colon > 0 && has(lines[i].slice(0, colon), j.company))
      items.push({
        raw: lines[i].slice(colon + 1).trim(),
        glyph: false,
        sub: '',
      });
    let sub = '';
    const end = Math.min(lines.length, ...starts.filter((s) => s > i));
    for (let n = i + 1; n < end; n++) {
      const l = lines[n];
      if (!l.trim()) continue;
      if (SECTION_LINE.test(l) || capsLine(l) || elsewhere(l)) break;
      if (whenWhere(l)) {
        if (!items.length && !sub) header.push(l);
        continue;
      }
      const glyph = GLYPH.test(l);
      const t = l.replace(GLYPH, '').trim();
      if (/:$/.test(t)) {
        sub = t; // "Client projects (Next.js, Express.js, MongoDB):" heads the lines under it
        continue;
      }
      // a line the PDF broke in two continues the one before it
      const prev = items[items.length - 1];
      if (
        prev &&
        !glyph &&
        !/[.!?:]$/.test(prev.raw) &&
        (prev.glyph || /^\p{Ll}/u.test(t))
      ) {
        prev.raw += ` ${t}`;
        continue;
      }
      items.push({ raw: t, glyph, sub });
    }
    return {
      header,
      details: items
        .map((x) => ({
          ...x,
          raw: x.raw.replace(/\s*\([^)]*\d{4}[^)]*\)/g, '').trim(), // "(2018-2019)"
        }))
        .filter((x) => x.raw.split(/\s+/).length >= 3)
        .map((x) => ({
          line: x.raw,
          text: x.sub ? `${x.sub} ${x.raw}` : x.raw,
          facts: x.sub ? [x.sub, x.raw] : [x.raw],
        })),
    };
  });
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
    // A job with no details stays one line.
    EXPERIENCE: cv.experience.flatMap((e) => {
      const where = `${place(e.company, e.city, e.country)} | ${span(e.start, e.end)}`;
      return e.bullets.length
        ? [
            { head: e.title },
            { text: where },
            ...e.bullets.map((b) => ({ bullet: b })),
          ]
        : [{ text: `${e.title}, ${where}` }];
    }),
    PROJECTS: cv.projects.flatMap((p) => [
      { head: p.name },
      { text: [p.context, p.date, p.link].filter(Boolean).join(' | ') },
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
      ...e.details.map((d) => ({ text: d })),
    ]),
    CERTIFICATIONS: cv.certifications.map((c) => ({
      text: [place(c.name, c.issuer), c.date].filter(Boolean).join(' | '),
    })),
    LANGUAGES: [
      {
        text: cv.languages
          .map((l) => (l.level ? `${l.language} (${l.level})` : l.language))
          .join(', '),
      },
    ],
  };
  return sectionsOf(cv).map((title) => ({ title, lines: body[title] }));
}
type Line = { head?: string; label?: string; text?: string; bullet?: string };

export function toMarkdown(cv: Cv): string {
  const top = [`# ${cv.name}`, cv.job_title, cv.contact, cv.links.join(' | ')]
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
    cv.links.length ? `<p>${esc(cv.links.join(' | '))}</p>` : '',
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

/** Pages: as many as the original needs, up to 2 (the template: never cut good work to fit 1 page). */
export const MAX_PAGES = 2;

// Checks the model cannot fix (the data or code decides them), so they never ask for a fix pass.
// "Every skill in a bullet" is reported only: pushing on it makes models write bullets facts do not hold.
const NO_PASS = new Set([
  'contact_line',
  'name_only',
  'every_skill_in_a_bullet',
  'newest_job_first',
  'dates_one_format',
  'must_haves_in_skills',
  'all_your_skills_listed',
  'skills_are_short_names',
  'group_names_not_skills',
  'original_jobs_kept',
  'original_projects_kept',
  'original_links_kept',
  'titles_match',
  'language_levels_match',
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
  const order = sectionsOf(cv);
  const at = (t: string) => (measured?.text ?? '').indexOf(t);
  // A summary result is under a job when a bullet holds the same number about the same thing.
  const results = numbersIn(noYears(cv.summary)).filter((n) => {
    const want = claimOf(noYears(cv.summary), n, true);
    return !bullets.some(
      (b) =>
        numbersIn(b).includes(n) &&
        (!want.length || claimOf(b, n).some((w) => want.includes(w))),
    );
  });
  const mdNumbers = new Set(numbersIn(md));
  const inABullet = (s: string) =>
    bullets.some((b) => formsOf(s).some((f) => has(b, f)));
  const { held } = fit(post, seeker.source);
  const notInBullets = skillList.filter(
    (s) => !inABullet(s) && !held.some((h) => sameSkill(h, s)),
  );
  const lost = lostBullets(cv, seeker);
  const originals = originalBullets(seeker).length;
  const headings = headingsOf(seeker.original);
  const technical = seeker.skills.filter(
    (s) =>
      isSkillName(s) &&
      !SOFT.test(s) &&
      !HEADING.test(s.trim()) &&
      !headings.has(compact(s)),
  );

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
    c('summary_2_4_lines', [
      ...(summaryWords < 15 || summaryWords > 90
        ? [`${summaryWords} words (2 to 4 lines is about 15-90)`]
        : []),
      ...(cv.experience.length &&
      !cv.summary.toLowerCase().includes(cv.job_title.toLowerCase())
        ? [`the summary does not name the job title "${cv.job_title}"`]
        : []),
    ]),
    c(
      'summary_results_in_jobs',
      results.map((n) => `the summary's ${n} is under no job`),
    ),
    c(
      'summary_no_work_type',
      WORK_TYPE.test(cv.summary)
        ? [`"${WORK_TYPE.exec(cv.summary)?.[0]}"`]
        : [],
    ),
    c(
      'skills_are_short_names',
      skillList.filter((s) => !isSkillName(s)).map((s) => `"${s}"`),
    ),
    c(
      'group_names_not_skills',
      cv.skills
        .filter((g) => skillList.some((s) => compact(s) === compact(g.group)))
        .map((g) => `"${g.group}"`),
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
      'all_your_skills_listed',
      technical
        .filter(
          (m) =>
            !skillList.some(
              (s) =>
                sameSkill(s, m) ||
                skillKeys(s).some((k) => skillKeys(m).includes(k)),
            ),
        )
        .map((m) => `"${m}"`),
    ),
    // The template keeps every skill of the original, so only the post's must-haves (its spelling)
    // must show where they were used; the other skills not in a bullet are listed as information.
    c(
      'every_skill_in_a_bullet',
      held.filter((s) => !inABullet(s)).map((s) => `"${s}"`),
      notInBullets.length
        ? `ok; other skills not in a bullet (information): ${notInBullets.map((s) => `"${s}"`).join('; ')}`
        : 'ok',
    ),
    // Past tense for finished work; a current job may say what is still going on in the present.
    c(
      'tense',
      cv.experience.flatMap((e) =>
        e.end === 'Present'
          ? []
          : e.bullets
              .filter((b) => !cv.restored.includes(b)) // the seeker's own words, as they are
              .map((b) => b.split(/\s+/)[0] ?? '')
              .filter((w) => !pastTense(w))
              .map(
                (w) =>
                  `${e.title}, ${e.company}: "${w}" (finished work: past tense)`,
              ),
      ),
    ),
    c(
      'action_verb_first',
      bullets
        .filter((b) => !cv.restored.includes(b))
        .filter((b) => /^(i |my |responsible for|worked on|duties)/i.test(b))
        .map((b) => `"${b}"`),
    ),
    c(
      'newest_job_first',
      cv.experience.slice(1).some((e, i) => {
        const prev = cv.experience[i];
        if (prev.end !== 'Present' && e.end === 'Present') return true;
        return (
          prev.end !== 'Present' &&
          (monthsOf(e.end, now) ?? 0) > (monthsOf(prev.end, now) ?? 0)
        );
      })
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
    c('no_gap_in_cv', gapHits(cv, seeker)),
    c('facts_from_your_data', unbacked(cv, seeker)),
    // BEFORE YOU SEND IT: compare with the original resume.
    c(
      'original_jobs_kept',
      seeker.jobs
        .filter(
          (j) => !cv.experience.some((e) => sameName(e.company, j.company)),
        )
        .map((j) => `${j.title}, ${j.company}`),
    ),
    c(
      'original_projects_kept',
      seeker.projects
        .filter((p) => !cv.projects.some((x) => sameName(x.name, p.name)))
        .map((p) => `"${p.name}"`),
    ),
    c(
      'original_numbers_kept',
      originalNumbers(seeker.original)
        .filter((n) => !mdNumbers.has(n))
        .map((n) => n),
    ),
    c(
      'original_links_kept',
      seeker.links.filter((l) => !cv.links.includes(l)),
    ),
    c(
      'original_bullets_80',
      originals && (originals - lost.length) / originals < 0.8
        ? [
            `${originals - lost.length} of ${originals} kept; lost: ${lost.map((l) => `"${l}"`).join('; ')}`,
          ]
        : [],
      originals ? `${originals - lost.length} of ${originals} kept` : 'ok',
    ),
    c(
      'titles_match',
      seeker.jobs.length
        ? cv.experience
            .filter(
              (e) =>
                !seeker.jobs.some(
                  (j) =>
                    compact(j.title) === compact(e.title.replace(LABEL, '')),
                ),
            )
            .map((e) => `"${e.title}"`)
        : [],
    ),
    c(
      'language_levels_match',
      seeker.languages
        .filter((l) => l.proficiency)
        .filter(
          (l) =>
            !cv.languages.some(
              (x) =>
                compact(x.language) === compact(l.language) &&
                x.level === l.proficiency,
            ),
        )
        .map((l) => `${l.language} (${l.proficiency})`),
    ),
    c(
      'page_count',
      measured && measured.pages > MAX_PAGES
        ? [`${measured.pages} pages (at most ${MAX_PAGES})`]
        : [],
      measured ? `${measured.pages} of ${MAX_PAGES}` : 'not measured',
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
  const theirTitles = seeker.jobs.map((j) => j.title);
  const title = titleAtTheirLevel(cleanTitle(post.job_title), theirTitles);
  const years = yearsFor(post, seeker, { experience: [] }, now);
  const { held, lacking } = fit(post, seeker.source);
  const connectable = post.must_have.filter((s) => !holds(seeker.source, s));
  return [
    `TITLE: ${title}`,
    `YEARS PHRASE: "${yearsPhrase(years)}" (counted by code: jobs, internships, freelance and teaching together)`,
    `STAGE: ${stageOf(seeker, now)}`,
    `JOBS IN THE ORIGINAL (keep every one, these titles and dates):\n${
      seeker.jobs
        .map(
          (j) =>
            `- ${j.title}, ${j.company} (${shown(j.start)} to ${shown(j.end)})`,
        )
        .join('\n') || '- as in the CV text'
    }`,
    `SKILLS THE SEEKER HAS that the post asks (put in SKILLS, spelled this way): ${held.join(', ') || 'none'}`,
    `ALL THEIR SKILLS (every technical one goes in SKILLS): ${seeker.skills.join(', ') || 'as in the CV text'}`,
    `GAPS, the post asks and the seeker's data does not show (never write these, except Step 4): ${lacking.join(', ') || 'none'}`,
    `CONNECTABLE (Step 4, at most 2): ${connectable.join(', ') || 'none'}`,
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
  const data = `JOB POST (read):\n${JSON.stringify(post)}\n\n${decided(post, seeker, now)}\n\nSEEKER DATA:\n${seeker.source.slice(0, 30000)}`;
  let body = await ask('write', WRITE, cvSchema, data, usage);
  let removed: string[] = [];
  let cv = tidy(body, post, seeker, now, removed);
  let measured = await measure(cv, MAX_PAGES);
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
  const dropped = dropUnbacked(cv, seeker);
  cv = restoreDropped(dropped.cv, seeker);
  // drawn again only when the CV changed (the caller keeps the last drawing as the PDF)
  if (failed.length || dropped.removed.length)
    measured = await measure(cv, MAX_PAGES);
  const final = checks(cv, post, seeker, measured, now);
  return {
    post: { ...post, job_title: cv.job_title },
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
