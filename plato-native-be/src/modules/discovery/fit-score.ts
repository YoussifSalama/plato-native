import { countryName } from './countries';
import { USD_PER } from './salary-sanity';
import { OCCUPATIONS, groupOf, nearWork } from '../occupation/occupations';
import { skillName, skillShows } from '../skills/skill-dictionary';
import { formKey, shownKeys, skillParts } from '../skills/skill-forms';

// The match %: an absolute 0-100 fit of one job to one seeker, from facts both sides already have.
// No AI, no relative scaling: 80 means the same for every seeker and every search.
//
// Parts (weights): skills 35, role 35, experience 15, place & work rights 10, salary 5, education & language 5,
// meaning 5 (only when the vector store gave a similarity). Role is the occupation first (ESCO codes, occupations.ts):
// the same work under any title or language is a full role, near work about half, other work very little.
// Skills are compared by the skills dictionary's names, and by the grammar of the phrase (skill-forms.ts: joined
// skills, word endings, "tools"). More years than asked, and a country the seeker chose, never cost points.
// Also: a skill typical of the seeker's occupation that the CV
// leaves out counts half; skills most kinds of work ask for weigh less; missing the posting's main skills costs more.
// Languages: one the posting requires (in its title, or "must"/"fluent"/"B2", or listed without a word) that the
// seeker does not speak caps the job at MISSING_LANGUAGE_CAP; one it only prefers ("is a plus") costs
// PREFERRED_LANGUAGE_COST. They speak English (the platform's base), Arabic where they live in an Arab country, and
// what their profile lists. Every cap and cost shows as a reason on the card ("Needs Portuguese", "French is a plus").
// A part with no data on either side is dropped and the rest share its weight: missing data never
// costs points. Relevance gate: skills, role and meaning say whether this is the seeker's kind of job;
// the context parts (level, place, pay, education) only count in full when that relevance is at
// least RELEVANT (0.75), so a wrong job in the right city stays low. Fewer than 2 parts with data: low confidence,
// capped at LOW_CONFIDENCE_CAP. No skills to compare (the posting lists none): low confidence, capped at NO_SKILLS_CAP
// (SAME_WORK_NO_SKILLS_CAP when it is the seeker's own occupation), so a job scored on title, level and place alone
// never ranks above one scored on skills.

export type FitPartKey =
  | 'skills'
  | 'title'
  | 'experience'
  | 'place'
  | 'salary'
  | 'education'
  | 'meaning';

export const FIT_WEIGHTS: Record<FitPartKey, number> = {
  skills: 35,
  title: 35,
  experience: 15,
  place: 10,
  salary: 5,
  education: 5,
  meaning: 5,
};
const CORE: FitPartKey[] = ['skills', 'title', 'meaning'];
export const LOW_CONFIDENCE_CAP = 60;
export const NO_SKILLS_CAP = 75;
export const SAME_WORK_NO_SKILLS_CAP = 85;
// Near work never reads as a strong fit (a maths teacher for an English teacher).
export const NEAR_WORK_CAP = 70;
// A language the posting requires that the seeker does not speak: the job is at most a near fit.
export const MISSING_LANGUAGE_CAP = 55;
// A language the posting only prefers ("French is a plus"): a few points off.
export const PREFERRED_LANGUAGE_COST = 5;
// Bump on any change to the parts or weights: stored rows below it are re-scored on boot.
export const FIT_VERSION = 7;
// Relevance (skills, role, meaning) at which the context parts count in full; below it they count less.
const RELEVANT = 0.75;

export interface SeekerFacts {
  // CV skills and the technologies of each job held.
  skills: string[];
  // Titles held (work history) and titles searched for (preferences + this search).
  pastRoles: string[];
  searchedTitles: string[];
  // Years of experience (a point estimate) and how to say it ("3-5").
  years: number | null;
  yearsLabel?: string | null;
  // ISO-2: where they live, and every country they may work in (residence included).
  residence: string | null;
  workCountries: string[];
  // ISO-2: the countries they picked for their job search. Picking one says they can go and work there.
  chosenCountries?: string[];
  needsVisa: boolean;
  willingToRelocate: boolean;
  // Expected pay.
  salary: {
    amount: number;
    currency: string;
    period: 'MONTHLY' | 'YEARLY';
  } | null;
  // Highest degree as a rank (degreeRank), and languages they speak (any case).
  degree: number | null;
  languages: string[];
  // Occupation codes (occupations.ts) of the titles searched for and of the jobs held. None: titles by words.
  occupations?: { searched: string[]; past: string[] };
  // skillCanon() names: skills typical of their occupation (skill-stats.ts), and skills most kinds of work ask for.
  typicalSkills?: Set<string>;
  commonSkills?: Set<string>;
}

export interface JobFacts {
  title: string;
  // Its occupation code; '' when the title names no job; null/undefined when not read yet.
  occupation?: string | null;
  keySkills: string[];
  // Fantastic: 0-2 | 2-5 | 5-10 | 10+
  experienceLevel: string | null;
  // LinkedIn's level text, in the posting's language.
  seniority: string | null;
  remoteType: string | null;
  // ISO-2 of each place the job is in; `location` when there are none.
  countryCodes: string[];
  location?: string | null;
  remoteLocations: string[];
  visaSponsorship: boolean | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  // HOUR | DAY | WEEK | MONTH | YEAR
  salaryUnit: string | null;
  education: string[];
  language: string | null;
  // Plain-text posting, to tell a required language from a preferred one.
  description?: string | null;
  // jobEligibility's verdict for this seeker (stated regions vs where they may work), when known.
  eligibility?: 'open' | 'restricted' | 'relocation' | 'unknown' | null;
}

export interface FitResult {
  score: number;
  // Each part with data, 0-100.
  parts: Partial<Record<FitPartKey, number>>;
  reasons: string[];
  lowConfidence: boolean;
  // The proof behind each part ("Why this match" on the Jobs page); not stored.
  details: Partial<Record<FitPartKey, FitDetail>>;
  // What held the score below its parts (near work, a language the job needs, too little to compare).
  limits: string[];
}

/** One part's proof: plain lines, and for skills the job's skills split by what the seeker has. */
export interface FitDetail {
  lines: string[];
  have?: string[];
  likely?: string[];
  missing?: string[];
}

type Reason = { text: string; good: boolean; weight: number };
// `core` (skills only): the share of the posting's specific skills (not basics) the seeker has; null when it lists none.
type Part = {
  value: number;
  reasons: Reason[];
  core?: number | null;
  proof?: Omit<FitDetail, 'lines'> & { lines?: string[] };
} | null;

const clamp = (n: number) => Math.max(0, Math.min(1, n));

// ---------- skills ----------

// One spelling per word ("NodeJS", "Node.js", "node" → nodejs; "APIs" → api).
const TOKEN_ALIASES: Record<string, string> = {
  js: 'javascript',
  ecmascript: 'javascript',
  es6: 'javascript',
  ts: 'typescript',
  k8s: 'kubernetes',
  postgres: 'postgresql',
  psql: 'postgresql',
  mongo: 'mongodb',
  golang: 'go',
  node: 'nodejs',
  nest: 'nestjs',
  next: 'nextjs',
  express: 'expressjs',
  reactjs: 'react',
  vuejs: 'vue',
  angularjs: 'angular',
  html5: 'html',
  css3: 'css',
  tailwindcss: 'tailwind',
  oauth2: 'oauth',
  restful: 'rest',
  springboot: 'spring boot',
  websockets: 'websocket',
  apis: 'api',
  microservices: 'microservice',
  services: 'service',
  systems: 'system',
  databases: 'database',
  tools: 'tool',
  frameworks: 'framework',
  languages: 'language',
  platforms: 'platform',
  actions: 'action',
  tests: 'test',
  applications: 'application',
  containers: 'container',
  pipelines: 'pipeline',
  llms: 'llm',
  models: 'model',
  sockets: 'socket',
  technologies: 'technology',
  concepts: 'concept',
  principles: 'principle',
  structures: 'structure',
  algorithms: 'algorithm',
  skills: 'skill',
  developers: 'developer',
  engineers: 'engineer',
};

// One spelling per skill phrase, after the words are folded.
const ALIASES: Record<string, string> = {
  'ms excel': 'excel',
  'microsoft excel': 'excel',
  'ms office': 'office',
  'microsoft office': 'office',
  'ms word': 'word',
  'microsoft word': 'word',
  'amazon web service': 'aws',
  'google cloud': 'gcp',
  'google cloud platform': 'gcp',
  'microsoft azure': 'azure',
  rest: 'rest api',
  'rest web service': 'rest api',
  'restful web service': 'rest api',
  'web api': 'rest api',
  'ci cd': 'cicd',
  'ci cd pipeline': 'cicd',
  'continuous integration': 'cicd',
  'spring framework': 'spring',
  'tailwind css': 'tailwind',
  'machine learning': 'ml',
  'artificial intelligence': 'ai',
  'large language model': 'llm',
  'openai api': 'openai',
  'oauth 2 0': 'oauth',
  'oauth 2': 'oauth',
  'socket io': 'websocket',
  'web socket': 'websocket',
  'agile scrum': 'agile',
  'agile methodology': 'agile',
  'scrum methodology': 'scrum',
  'micro service': 'microservice',
  'aws s3': 's3',
  'amazon s3': 's3',
  'version control': 'git',
};

// A skill on the CV that shows another (NestJS means Node and TypeScript).
const IMPLIES: Record<string, string[]> = {
  typescript: ['javascript'],
  nestjs: ['nodejs', 'typescript', 'javascript', 'backend'],
  expressjs: ['nodejs', 'javascript', 'backend'],
  nodejs: ['javascript', 'backend'],
  nextjs: ['react', 'javascript', 'frontend'],
  react: ['javascript', 'html', 'css', 'frontend'],
  vue: ['javascript', 'html', 'css', 'frontend'],
  angular: ['typescript', 'javascript', 'html', 'css', 'frontend'],
  tailwind: ['css', 'html'],
  postgresql: ['sql', 'database'],
  mysql: ['sql', 'database'],
  'sql server': ['sql', 'database'],
  oracle: ['sql', 'database'],
  sql: ['database'],
  mongodb: ['nosql', 'database'],
  redis: ['nosql', 'caching'],
  dynamodb: ['nosql', 'database'],
  'github action': ['cicd', 'git'],
  'gitlab ci': ['cicd', 'git'],
  jenkins: ['cicd'],
  github: ['git'],
  gitlab: ['git'],
  docker: ['container'],
  kubernetes: ['container'],
  aws: ['cloud'],
  gcp: ['cloud'],
  azure: ['cloud'],
  s3: ['aws', 'cloud'],
  graphql: ['api'],
  'rest api': ['api'],
  websocket: ['api'],
  openai: ['llm', 'ai'],
  llm: ['ai'],
  ml: ['ai'],
  scrum: ['agile'],
  agile: ['scrum'],
  prisma: ['orm'],
  jwt: ['authentication'],
  oauth: ['authentication'],
};

// Skills almost every posting in a field lists: count half, so they cannot carry a job on their own.
const COMMODITY = new Set([
  'git',
  'sql',
  'html',
  'css',
  'rest api',
  'api',
  'agile',
  'scrum',
  'jira',
  'cicd',
  'json',
  'xml',
  'linux',
  'office',
  'excel',
  'word',
  'communication',
  'teamwork',
  'problem solving',
  'unit testing',
  'testing',
  'debugging',
  'database',
  'cloud',
  // Generic words a posting lists as skills ("Software Engineering", "Application Development").
  'software',
  'software engineer',
  'application',
  'web',
  'coding',
  'oop',
  'object oriented',
  'data structure',
  'algorithm',
  'design pattern',
  'system design',
  'english',
  'documentation',
  'collaboration',
  'troubleshooting',
  'performance optimization',
  'code review',
]);
const commodity = (c: string, common?: { has(c: string): boolean }) =>
  COMMODITY.has(c) ||
  COMMODITY.has(c.replace(SKILL_FILLER, '')) ||
  !!common?.has(c);

// Words a skill phrase may end with that add nothing ("Backend Development" is "backend").
const SKILL_FILLER =
  /\s+(development|technologies|technology|programming|engineering|skills|frameworks|framework|languages|language|concepts|principles|tools|platforms|platform|services|service|systems|system)$/;

// Work fields a role title shows ("Full Stack Developer" knows full-stack work).
const DISCIPLINES = new Set([
  'fullstack',
  'backend',
  'frontend',
  'devops',
  'mobile',
  'android',
  'ios',
  'qa',
  'data',
  'cloud',
  'security',
  'ml',
  'ai',
  'embedded',
  'web',
]);

/** One spelling for a skill or title fragment: case, punctuation, ".js", "Node.js"/"NodeJS", plurals. */
export function canonSkill(raw: string): string {
  const s = ` ${raw.toLowerCase().trim()} `
    .replace(/c\+\+/g, ' cpp ')
    .replace(/c#/g, ' csharp ')
    .replace(/f#/g, ' fsharp ')
    .replace(/\.net\b/g, ' dotnet ')
    .replace(/full[\s-]?stack/g, 'fullstack')
    .replace(/front[\s-]?end/g, 'frontend')
    .replace(/back[\s-]?end/g, 'backend')
    .replace(/\b(node|react|vue|next|nest|express|angular)\.?js\b/g, '$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => TOKEN_ALIASES[w] ?? w)
    .join(' ');
  return ALIASES[s] ?? s;
}

/** A skill as fitScore compares it: the dictionary's name ("AP" → accounts payable), then one spelling (canonSkill). */
export const skillCanon = (raw: string) => canonSkill(skillName(raw));

const words = (s: string) => s.split(' ').filter(Boolean);
const containsAll = (big: string[], small: string[]) =>
  small.length > 0 && small.every((w) => big.includes(w));

/** The seeker's skills as canonical names, with what each implies and the fields their roles show. */
export function seekerSkillSet(skills: string[], roles: string[] = []) {
  const set = new Set<string>();
  const add = (s: string) => {
    if (!s || set.has(s)) return;
    set.add(s);
    for (const t of IMPLIES[s] ?? []) add(t);
  };
  for (const raw of skills) {
    const c = skillCanon(raw);
    add(c);
    // Its own spelling too: the dictionary's name can hide a part match ("Labor Law" in "Egyptian Labor Law").
    add(canonSkill(raw));
    for (const t of skillShows(skillName(raw))) add(canonSkill(t));
    const bare = c.replace(SKILL_FILLER, '');
    if (bare !== c) add(bare);
  }
  for (const r of roles)
    for (const w of words(canonTitle(r))) if (DISCIPLINES.has(w)) add(w);
  return set;
}

/** How much of one job skill the seeker has: 1 the skill, 0.5 a near one ("AWS" for "AWS Lambda"), else 0. */
function skillCredit(jobSkill: string, have: Set<string>): number {
  const c = jobSkill;
  const bare = c.replace(SKILL_FILLER, '');
  if (have.has(c) || have.has(bare)) return 1;
  const jw = words(bare);
  for (const s of have) {
    const sw = words(s);
    if (containsAll(jw, sw) || containsAll(sw, jw)) return 0.5;
  }
  return 0;
}

// One list of skills is scored against thousands of jobs: read once per list.
const formsOf = new WeakMap<string[], Set<string>>();

/** What the CV shows, by the grammar of its phrases (skill-forms.ts), and what each of those skills implies. */
function shownForms(skills: string[]): Set<string> {
  const known = formsOf.get(skills);
  if (known) return known;
  const out = new Set<string>();
  for (const raw of skills)
    for (const name of [raw, ...skillParts(raw).flat()]) {
      for (const k of shownKeys(name)) out.add(k);
      for (const n of seekerSkillSet([name])) out.add(formKey(n));
    }
  formsOf.set(skills, out);
  return out;
}

/**
 * How much of what the posting's phrase names the CV shows. "Data Governance and Quality" is two skills: having one
 * is half of it. Any reading of a skill, or its dictionary name, is enough.
 */
function formCredit(label: string, shown: Set<string>): number {
  const has = (n: string) =>
    shown.has(formKey(n)) ||
    shown.has(formKey(skillName(n))) ||
    shown.has(formKey(skillCanon(n)));
  if (has(label)) return 1;
  const parts = skillParts(label);
  if (!parts.length) return 0;
  return parts.filter((p) => p.some(has)).length / parts.length;
}

function skillsPart(seeker: SeekerFacts, job: JobFacts, kin: Kin | null): Part {
  const list = [
    ...new Map(
      job.keySkills
        .map((k) => [skillCanon(k), k.trim()] as const)
        .filter(([c]) => c),
    ),
  ];
  if (!list.length || !seeker.skills.length) return null;
  // Typical of their work counts only in their work (same or near): it says nothing about other work.
  // Or other work by its code whose title still names their work ("Senior Sales Specialist" for a sales rep).
  const own = (kin && kin.kin !== 'far') || sharesTitleWord(seeker, job);
  const typical = own ? seeker.typicalSkills : undefined;
  // A skill most work asks for is still the core of theirs ("Customer service" for a customer service agent).
  // A language skill ("Arabic fluency", "English communication") of a language they speak is theirs.
  const spoken = spokenLanguages(seeker);
  const speaksIt = (label: string) =>
    isLanguageSkill(label) &&
    Object.keys(LANGUAGES)
      .filter((l) => langIn(label, l))
      .every((l) => spoken.has(l));
  const common = seeker.commonSkills && {
    has: (c: string) => !!seeker.commonSkills?.has(c) && !typical?.has(c),
  };
  const have = seekerSkillSet(seeker.skills, [
    ...seeker.pastRoles,
    ...seeker.searchedTitles,
  ]);
  const shown = shownForms(seeker.skills);
  let total = 0;
  let got = 0;
  let count = 0;
  // The posting's main stack: its first three skills that are not commodity ones.
  let main = 0;
  let coreTotal = 0;
  let coreGot = 0;
  const missedMain: string[] = [];
  const proof = {
    have: [] as string[],
    likely: [] as string[],
    missing: [] as string[],
  };
  list.forEach(([c, label], i) => {
    // Postings list their main skills first.
    // A language is a basic, like the skills most work asks for: it weighs little either way.
    const basic = commodity(c, common) || isLanguageSkill(label);
    const w = (1 / (1 + i * 0.15)) * (basic ? 0.35 : 1);
    const own =
      Math.max(
        skillCredit(c, have),
        skillCredit(canonSkill(label), have),
        formCredit(label, shown),
      ) || (speaksIt(label) ? 1 : 0);
    // Typical of their occupation, left out of the CV: most likely theirs, not proven.
    const credit = own || (typical?.has(c) ? 0.5 : 0);
    total += w;
    got += w * credit;
    if (!basic) {
      coreTotal += w;
      coreGot += w * credit;
    }
    if (own > 0) count++;
    (own > 0 ? proof.have : credit > 0 ? proof.likely : proof.missing).push(
      label,
    );
    if (!basic && main < 3) {
      main++;
      if (credit === 0) missedMain.push(label);
    }
  });
  const share = got / total;
  // Missing the main stack (a Java job for a Node developer) weighs more than the shared basics.
  const stack = [1, 0.85, 0.65, 0.5][missedMain.length];
  // A posting of basics only ("English", "Communication", "Customer service" for a driver) says little: half at most.
  const value = Math.min(clamp((share / 0.75) * stack), coreTotal ? 1 : 0.5);
  const reasons: Reason[] = [
    {
      text: `${count} of ${list.length} skills`,
      good: value >= 0.6,
      weight: 0,
    },
  ];
  if (missedMain.length && value < 0.6)
    reasons.push({
      text: `Needs ${missedMain.slice(0, 2).join(', ')}`,
      good: false,
      weight: 14,
    });
  const lines = [
    `The job lists ${list.length} skills; your CV shows ${count}.`,
    ...(proof.likely.length
      ? [
          `${proof.likely.length} more are usual in your work, so they count half: add them to your CV if you have them.`,
        ]
      : []),
    ...(missedMain.length
      ? [
          `Missing from its main skills (listed first): ${missedMain.join(', ')}.`,
        ]
      : []),
  ];
  return {
    value,
    reasons,
    core: coreTotal ? coreGot / coreTotal : null,
    proof: { ...proof, lines },
  };
}

// ---------- title / role ----------

const LEVEL_WORDS = new Set([
  'senior',
  'sr',
  'junior',
  'jr',
  'lead',
  'staff',
  'principal',
  'intern',
  'internship',
  'trainee',
  'mid',
  'level',
  'intermediate',
  'entry',
  'graduate',
  'associate',
  'i',
  'ii',
  'iii',
  'iv',
  'l1',
  'l2',
  'l3',
]);
const STOP = new Set([
  'and',
  'or',
  'of',
  'the',
  'a',
  'an',
  'for',
  'with',
  'in',
  'at',
  'to',
  'on',
  'remote',
  'onsite',
  'site',
  'hybrid',
  'based',
  'egypt',
  'cairo',
  'ksa',
  'riyadh',
  'uae',
  'dubai',
  'saudi',
  'arabia',
  'project',
  'contract',
  'full',
  'time',
  'part',
]);
// Role nouns every title in a field shares: they say little about which job it is.
const GENERIC: Record<string, number> = {
  engineer: 0.35,
  software: 0.35,
  specialist: 0.35,
  consultant: 0.35,
  analyst: 0.5,
  officer: 0.35,
  executive: 0.35,
  technical: 0.35,
  technology: 0.35,
};
const MANAGES = new Set([
  'manager',
  'director',
  'head',
  'vp',
  'chief',
  'supervisor',
]);
// Specialties a title can name: a QA or security job is another job for a full-stack developer.
const SPECIALTIES = new Set([
  ...DISCIPLINES,
  'security',
  'design',
  'sales',
  'support',
  'network',
  'mechanical',
  'electrical',
  'civil',
  'game',
  'sap',
  'salesforce',
  'marketing',
  'accounting',
  'finance',
  'hr',
  'mlops',
  'blockchain',
]);
const TITLE_SYNONYMS: Record<string, string> = {
  developer: 'engineer',
  dev: 'engineer',
  programmer: 'engineer',
  engineering: 'engineer',
  mern: 'fullstack',
  mean: 'fullstack',
  tester: 'qa',
  quality: 'qa',
  test: 'qa',
  testing: 'qa',
  sre: 'devops',
  ux: 'design',
  ui: 'design',
  designer: 'design',
};

/** A title's words that say what the job is: no level words, places or filler; developer = engineer. */
export function titleWords(title: string): string[] {
  return [
    ...new Set(
      words(canonTitle(title))
        .map((w) => TITLE_SYNONYMS[w] ?? w)
        .filter(
          (w) =>
            w.length > 1 &&
            !LEVEL_WORDS.has(w) &&
            !STOP.has(w) &&
            !/^\d+$/.test(w),
        ),
    ),
  ];
}
// Short forms titles use for the same words ("HR Specialist", "Human Resources Business Partner").
const TITLE_SHORT: [RegExp, string][] = [
  [/\bhuman resources?\b/gi, 'hr'],
  [/\bquality assurance\b/gi, 'qa'],
  [/\binformation technology\b/gi, 'it'],
  [/\buser experience\b/gi, 'ux'],
  [/\buser interface\b/gi, 'ui'],
];
function canonTitle(title: string) {
  let t = title.replace(/\b(sr|jr)\./gi, '$1 ');
  for (const [re, short] of TITLE_SHORT) t = t.replace(re, short);
  return canonSkill(t);
}
const wordWeight = (w: string) => GENERIC[w] ?? 1;
const sumW = (ws: string[]) => ws.reduce((n, w) => n + wordWeight(w), 0);

type Kin = { kin: 'same' | 'near' | 'far'; searched: boolean };

/** The job's occupation against the seeker's: the same work, near work, or other work. Null: not known on a side. */
export function workKin(seeker: SeekerFacts, job: JobFacts): Kin | null {
  const code = job.occupation;
  const { searched = [], past = [] } = seeker.occupations ?? {};
  if (!code || !OCCUPATIONS.has(code) || (!searched.length && !past.length))
    return null;
  // The same work is the same code; one only of the same group (a group code on either side) is near work, as in
  // search ("English teacher" read as language teachers: an Arabic teacher is near, not the same job).
  const same = (codes: string[]) => codes.includes(code);
  if (same(searched)) return { kin: 'same', searched: true };
  if (same(past)) return { kin: 'same', searched: false };
  const all = [...searched, ...past];
  const near = nearWork(all);
  const isNear =
    near.codes.includes(code) ||
    near.groups.includes(groupOf(code)) ||
    (OCCUPATIONS.get(code)?.near ?? []).some((c) => all.includes(c));
  return { kin: isNear ? 'near' : 'far', searched: false };
}

/** A word of the job's title that is in one of the seeker's titles, beyond generic ones ("engineer", "specialist"). */
function sharesTitleWord(seeker: SeekerFacts, job: JobFacts) {
  const jw = titleWords(job.title).filter(
    (w) => !GENERIC[w] && !MANAGES.has(w),
  );
  return [...seeker.searchedTitles, ...seeker.pastRoles].some((t) =>
    titleWords(t).some((w) => jw.includes(w)),
  );
}

function titlePart(
  seeker: SeekerFacts,
  job: JobFacts,
  kin: Kin | null,
  skills: number | null,
  core: number | null,
): Part {
  const byWords = wordsTitlePart(seeker, job);
  if (!kin) return byWords;
  const w = byWords?.value ?? 0;
  // ponytail: fixed levels for same / near / other work; tune against the owner's judged jobs.
  // The same work with none of the posting's skills is likely another speciality (or a title read wrong): it counts
  // in full from a skills part of 0.3 up, 0.7 at none.
  const evidence = skills === null ? 1 : 0.7 + 0.3 * Math.min(1, skills / 0.3);
  const value =
    kin.kin === 'same'
      ? (kin.searched ? 1 : 0.95) * evidence
      : kin.kin === 'near'
        ? Math.min(0.75, Math.max(0.55, w))
        : // Other work, but the title says nearly their own, or most of the posting's skills are theirs: the codes
          // may miss a neighbour (telesales for a sales rep, AP assistant for an accountant).
          // Basics alone ("Communication", "English") never make other work close.
          w >= 0.75 || ((skills ?? 0) >= 0.5 && (core ?? 0) >= 0.4)
          ? 0.45
          : Math.min(0.2, w);
  const reasons: Reason[] =
    kin.kin === 'same'
      ? [
          {
            text: kin.searched ? 'Role you searched for' : "Role you've done",
            good: true,
            weight: 8,
          },
        ]
      : kin.kin === 'near' || value >= 0.45
        ? [{ text: 'Close to your work', good: true, weight: 4 }]
        : [{ text: 'Different role', good: false, weight: 17 }];
  const line =
    kin.kin === 'same'
      ? kin.searched
        ? `"${job.title}" is the same work as the role you searched for.`
        : `"${job.title}" is the same work as a role you have done.`
      : kin.kin === 'near'
        ? `"${job.title}" is close to your work, not the same role: it counts up to 75% here.`
        : `"${job.title}" is other work than yours${value >= 0.45 ? ', but its title or skills are close to yours' : ''}.`;
  const thin =
    kin.kin === 'same' && evidence < 1
      ? ['Few of its skills are on your CV, so this counts a little less.']
      : [];
  return { value, reasons, proof: { lines: [line, ...thin] } };
}

// The title by its words, when an occupation is not known on a side.
function wordsTitlePart(seeker: SeekerFacts, job: JobFacts): Part {
  const jw = titleWords(job.title);
  const candidates = [
    ...seeker.searchedTitles.map((t) => ({ t, searched: true })),
    ...seeker.pastRoles.map((t) => ({ t, searched: false })),
  ].filter((c) => titleWords(c.t).length);
  if (!jw.length || !candidates.length) return null;
  const have = seekerSkillSet(seeker.skills, [
    ...seeker.pastRoles,
    ...seeker.searchedTitles,
  ]);
  const skillWords = new Set([...have].flatMap((s) => words(s)));
  const knows = (w: string) => have.has(w) || skillWords.has(w);
  // Words of the job's own skills: a title word among them is the job's stack ("Python" in "Python Backend").
  const jobSkillWords = new Set(
    job.keySkills.flatMap((k) =>
      words(skillCanon(k).replace(SKILL_FILLER, '')),
    ),
  );
  let best = 0;
  let bestSearched = false;
  for (const { t, searched } of candidates) {
    const sw = titleWords(t);
    const shared = sw.filter((w) => jw.includes(w));
    const seekerCov = sumW(shared) / sumW(sw);
    // The job's own words the seeker covers, by role or by skill ("Backend Developer - Node.js").
    const jobCov =
      sumW(jw.filter((w) => sw.includes(w) || knows(w))) / sumW(jw);
    let v = 0.75 * seekerCov + 0.25 * jobCov;
    // A title they searched for, whole, in the job's title.
    if (searched && seekerCov === 1) v = Math.max(v, 0.9);
    // The title names a specialty they don't have ("Full-Stack QA Engineer"), or mostly a stack they
    // don't know ("Backend Developer (Python Django)" for a Node developer).
    const extra = jw.filter((w) => !sw.includes(w) && !knows(w) && !GENERIC[w]);
    const tech = jw.filter(
      (w) => jobSkillWords.has(w) && !GENERIC[w] && !SPECIALTIES.has(w),
    );
    const foreign = tech.filter((w) => !sw.includes(w) && !knows(w));
    if (extra.some((w) => SPECIALTIES.has(w))) v *= 0.6;
    else if (foreign.length && foreign.length * 2 >= tech.length) v *= 0.75;
    // Managing people is another job than doing the work.
    if (jw.some((w) => MANAGES.has(w)) && !sw.some((w) => MANAGES.has(w)))
      v *= 0.6;
    if (!searched) v *= 0.95;
    if (v > best) {
      best = v;
      bestSearched = searched;
    }
  }
  const value = clamp(best);
  const reasons: Reason[] = [];
  if (value >= 0.85)
    reasons.push({
      text: bestSearched ? 'Role you searched for' : "Role you've done",
      good: true,
      weight: 8,
    });
  else if (value < 0.35)
    reasons.push({
      text: 'Different role',
      good: false,
      weight: 17,
    });
  return { value, reasons };
}

// ---------- experience ----------

type Band = [number, number];
const LEVEL_BANDS: Record<string, Band> = {
  '0-2': [0, 2],
  '2-5': [2, 5],
  '5-10': [5, 10],
  '10+': [10, 40],
};
// LinkedIn's level text, in the languages it reaches us in.
const SENIORITY_BANDS: [RegExp, Band][] = [
  [/intern|ausbildung|praktikum|stagiair|فترة تدريب|tahap permulaan/i, [0, 1]],
  [
    /entry|junior|berufseinstieg|premier emploi|sin experiencia|instapniveau|المبتدئين/i,
    [0, 2],
  ],
  [/^associate$|assistente|^medewerker$|βοηθός|مساعد/i, [1, 3]],
  [
    /mid-senior|متوسط الأقدمية|berufserfahren|confirmé|intermedio|medio-alto|senior medewerker|seniornivå|menengah|中高|กึ่งอาวุโส/i,
    [3, 10],
  ],
  [
    /director|directeur|direktor|مدير إداري|^management$|cadre|kadra/i,
    [10, 40],
  ],
  [
    /executive|ejecutivo|geschäftsleitung|مدير تنفيذي|高管|algemeen directeur/i,
    [12, 40],
  ],
];
const TITLE_BANDS: [RegExp, Band][] = [
  [/\b(intern|internship|trainee)\b/i, [0, 1]],
  [/\b(junior|jr|entry[\s-]level|graduate)\b/i, [0, 2]],
  [/\b(principal|director|head of|vp)\b/i, [10, 40]],
  [/\b(staff|lead)\b/i, [6, 15]],
  [/\b(senior|sr)\b/i, [5, 10]],
];

/** The years a job asks for: its experience level, else LinkedIn's level, else its title's level words. */
export function jobBand(job: JobFacts): Band | null {
  const lvl = job.experienceLevel?.trim();
  if (lvl && LEVEL_BANDS[lvl]) return LEVEL_BANDS[lvl];
  const sen = job.seniority?.trim();
  if (sen) for (const [rx, b] of SENIORITY_BANDS) if (rx.test(sen)) return b;
  for (const [rx, b] of TITLE_BANDS) if (rx.test(job.title)) return b;
  return null;
}

function experiencePart(seeker: SeekerFacts, job: JobFacts): Part {
  const band = jobBand(job);
  const y = seeker.years;
  if (!band || y === null) return null;
  const [lo, hi] = band;
  const have = seeker.yearsLabel ?? String(Math.round(y));
  const from =
    job.experienceLevel?.trim() && LEVEL_BANDS[job.experienceLevel.trim()]
      ? 'its experience level'
      : job.seniority?.trim()
        ? `its level "${job.seniority.trim()}"`
        : 'its title';
  const proof = {
    lines: [
      `The job asks for ${hi >= 40 ? `${lo}+` : `${lo}–${hi}`} years (from ${from}).`,
      `Your CV shows ${have} years.`,
    ],
  };
  if (y >= lo && y <= hi + 0.5)
    return {
      value: 1,
      reasons: [{ text: 'Your level', good: true, weight: 10 }],
      proof,
    };
  if (y < lo) {
    const short = lo - y;
    const value =
      short <= 1 ? 0.7 : short <= 2.5 ? 0.45 : short <= 4 ? 0.25 : 0.1;
    return {
      value,
      reasons: [
        {
          text: `Needs ${lo}+ years, you have ${have}`,
          good: false,
          weight: value < 0.5 ? 15 : 9,
        },
      ],
      proof: {
        lines: [
          ...proof.lines,
          `${Math.round(short * 10) / 10} years short: each missing year costs more.`,
        ],
      },
    };
  }
  // More years than it asks for: they meet what the posting asks (owner, 27 Dec 2026). Never points off.
  return {
    value: 1,
    reasons: [{ text: 'More experience than asked', good: true, weight: 6 }],
    proof,
  };
}

// ---------- place & work rights ----------

function placePart(seeker: SeekerFacts, job: JobFacts): Part {
  const home = seeker.residence;
  const mine = new Set([...(home ? [home] : []), ...seeker.workCountries]);
  // `weight`: how much the line is worth showing (remote and work rights say more than "in your country").
  const say = (
    text: string,
    value: number,
    good: boolean,
    weight: number,
  ): Part => ({
    value,
    reasons: [{ text, good, weight }],
  });
  if (job.eligibility === 'restricted') {
    const where = job.remoteLocations[0];
    return say(
      where ? `Hires only in ${where}` : 'Not open to your country',
      0.05,
      false,
      18,
    );
  }
  if (job.remoteType === 'REMOTE') {
    if (!mine.size) return null;
    if (job.eligibility === 'open' || job.remoteLocations.length === 0)
      return home
        ? say(
            `Remote from ${countryName(home)}`,
            job.eligibility === 'open' ? 1 : 0.85,
            true,
            9,
          )
        : say('Remote', 0.85, true, 9);
    return say('Remote', 0.85, true, 9);
  }
  const countries = job.countryCodes.filter(Boolean);
  if (!countries.length || !mine.size) return null;
  const mode = job.remoteType === 'HYBRID' ? 'Hybrid' : 'On-site';
  if (home && countries.includes(home))
    return say(`${mode} in ${countryName(home)}`, 1, true, 7);
  // A country they picked counts in full, moving there or not (owner, 27 Dec 2026). Only someone who said they need a
  // visa, for a job that offers none, is still told so.
  const chosen = countries.find((c) => seeker.chosenCountries?.includes(c));
  if (chosen && (mine.has(chosen) || !seeker.needsVisa || job.visaSponsorship))
    return say(
      `${mode} in ${countryName(chosen)}, which you chose`,
      1,
      true,
      9,
    );
  const ok = countries.find((c) => mine.has(c));
  if (ok)
    return say(
      `You can work in ${countryName(ok)}`,
      seeker.willingToRelocate ? 0.85 : 0.6,
      true,
      9,
    );
  const where = countryName(countries[0]);
  if (!seeker.needsVisa)
    return say(
      `Move to ${where}`,
      seeker.willingToRelocate ? 0.6 : 0.3,
      false,
      8,
    );
  if (job.visaSponsorship)
    return say(
      'Sponsors visas',
      seeker.willingToRelocate ? 0.6 : 0.35,
      true,
      10,
    );
  return say(
    `Needs work rights in ${where}`,
    seeker.willingToRelocate ? 0.2 : 0.1,
    false,
    16,
  );
}

// ---------- salary ----------

const PER_MONTH: Record<string, number> = {
  HOUR: 168,
  DAY: 21.7,
  WEEK: 4.33,
  MONTH: 1,
  YEAR: 1 / 12,
};

/** Pay as US dollars a month; null when the currency is not in the table. */
export function monthlyUsd(
  amount: number,
  currency: string,
  unit: string | null,
): number | null {
  const fx = USD_PER[currency.toUpperCase()];
  if (!fx || !(amount > 0)) return null;
  const usd = amount * fx;
  // No unit stated: a big number is a year's pay.
  const per = unit ? PER_MONTH[unit.toUpperCase()] : usd >= 15000 ? 1 / 12 : 1;
  return per ? usd * per : null;
}

function salaryPart(seeker: SeekerFacts, job: JobFacts): Part {
  const s = seeker.salary;
  const top = job.salaryMax ?? job.salaryMin;
  if (!s || !top || !job.salaryCurrency) return null;
  const ask = monthlyUsd(
    s.amount,
    s.currency,
    s.period === 'YEARLY' ? 'YEAR' : 'MONTH',
  );
  const pays = monthlyUsd(top, job.salaryCurrency, job.salaryUnit);
  if (!ask || !pays) return null;
  const r = pays / ask;
  const value =
    r >= 1 ? 1 : r >= 0.9 ? 0.8 : r >= 0.75 ? 0.5 : r >= 0.6 ? 0.25 : 0.05;
  const pct = Math.round(Math.abs(r - 1) * 100);
  const text =
    r >= 2
      ? `Pays ${Math.floor(r * 10) / 10}x your ask`
      : r >= 1.05
        ? `Pays ${pct}% above your ask`
        : r >= 0.95
          ? 'Pays your ask'
          : `Pays ${pct}% below your ask`;
  const good = r >= 0.95;
  return {
    value,
    reasons: [{ text, good, weight: good ? 11 : value <= 0.5 ? 12 : 6 }],
  };
}

// ---------- education & language ----------

/** Degree text → rank: 1 high school, 2 diploma/associate/certificate, 3 bachelor, 4 master, 5 doctorate. */
export function degreeRank(text: string | null | undefined): number | null {
  const t = (text ?? '').toLowerCase();
  if (!t.trim()) return null;
  if (/ph\.?\s?d|doctor|doctorate/.test(t)) return 5;
  if (
    /master|m\.?\s?sc\b|\bmba\b|m\.?\s?eng|\bm\.?a\.?\b|\bms\b|postgraduate|post-graduate/.test(
      t,
    )
  )
    return 4;
  if (
    /bachelor|b\.?\s?sc\b|\bbs\b|b\.?\s?eng|\bb\.?a\.?\b|\bbe\b|licen[cs]e|undergraduate/.test(
      t,
    )
  )
    return 3;
  if (/diploma|associate|certificate|certification/.test(t)) return 2;
  if (/high school|secondary|ged\b/.test(t)) return 1;
  return null;
}
const DEGREE_NAME: Record<number, string> = {
  1: 'high school diploma',
  2: 'diploma',
  3: "bachelor's degree",
  4: "master's degree",
  5: 'doctorate',
};

function educationPart(seeker: SeekerFacts, job: JobFacts): Part {
  const subs: number[] = [];
  const reasons: Reason[] = [];
  const lines: string[] = [];
  const asked = job.education
    .map((e) => degreeRank(e))
    .filter((r): r is number => r !== null);
  if (asked.length && seeker.degree !== null) {
    const need = Math.min(...asked);
    const v =
      seeker.degree >= need ? 1 : seeker.degree === need - 1 ? 0.5 : 0.2;
    subs.push(v);
    lines.push(
      `The job asks for a ${DEGREE_NAME[need]}; yours is a ${DEGREE_NAME[seeker.degree] ?? 'degree'}.`,
    );
    if (v < 1)
      reasons.push({
        text: `Asks for a ${DEGREE_NAME[need]}`,
        good: false,
        weight: 6,
      });
  }
  const lang = job.language?.trim();
  if (lang && seeker.languages.length) {
    const speaks = seeker.languages.some((l) =>
      l.toLowerCase().includes(lang.toLowerCase()),
    );
    subs.push(speaks ? 1 : 0.1);
    lines.push(
      speaks
        ? `The posting is in ${lang}, which you speak.`
        : `The posting is in ${lang}, which your CV doesn't list.`,
    );
    if (!speaks)
      reasons.push({ text: `Needs ${lang}`, good: false, weight: 20 });
  }
  if (!subs.length) return null;
  return {
    value: subs.reduce((a, b) => a + b, 0) / subs.length,
    reasons,
    proof: { lines },
  };
}

// ---------- languages the posting asks for ----------

const LANGUAGES: Record<string, string[]> = {
  arabic: ['arabic', 'عربي', 'العربية', 'عربية'],
  english: ['english', 'انجليزي', 'إنجليزي', 'الإنجليزية', 'الانجليزية'],
  french: ['french', 'فرنسي', 'الفرنسية'],
  german: ['german', 'ألماني', 'الماني', 'الألمانية'],
  spanish: ['spanish', 'إسباني', 'الإسبانية'],
  italian: ['italian', 'إيطالي', 'الإيطالية'],
  portuguese: ['portuguese', 'برتغالي', 'البرتغالية'],
  turkish: ['turkish', 'تركي', 'التركية'],
  russian: ['russian', 'روسي', 'الروسية'],
  chinese: ['chinese', 'mandarin', 'صيني', 'الصينية'],
  japanese: ['japanese', 'ياباني', 'اليابانية'],
  korean: ['korean', 'كوري', 'الكورية'],
  dutch: ['dutch', 'هولندي', 'الهولندية'],
  hebrew: ['hebrew', 'عبري', 'العبرية'],
  hindi: ['hindi', 'هندي', 'الهندية'],
  urdu: ['urdu', 'أردو', 'الأردية'],
  polish: ['polish'],
  greek: ['greek', 'يوناني', 'اليونانية'],
  swedish: ['swedish'],
  danish: ['danish'],
  norwegian: ['norwegian'],
  finnish: ['finnish'],
};
// One pattern per language: its English name as a word, its Arabic names anywhere.
const LANG_RE = Object.fromEntries(
  Object.entries(LANGUAGES).map(([l, names]) => [
    l,
    new RegExp(
      names.map((n) => (/[a-z]/.test(n) ? `\\b${n}\\b` : n)).join('|'),
      'i',
    ),
  ]),
);
const langIn = (text: string, lang: string) => LANG_RE[lang].test(text);
/** A skill that is only a language ("Arabic fluency", "English proficiency (B2)"), not "English literature". */
function isLanguageSkill(label: string) {
  const langs = Object.keys(LANGUAGES).filter((l) => langIn(label, l));
  if (!langs.length) return false;
  let rest = label.toLowerCase();
  for (const l of langs) rest = rest.replace(LANG_RE_ALL[l], ' ');
  return rest.split(/[^a-z0-9]+/).every((w) => !w || LANGUAGE_WORDS.has(w));
}
const LANG_RE_ALL = Object.fromEntries(
  Object.entries(LANG_RE).map(([l, re]) => [l, new RegExp(re.source, 'gi')]),
);
// Words around a language name that keep it a language skill ("Fluent Arabic", "English proficiency (B2)"), unlike
// "English literature" or "Arabic typography".
const LANGUAGE_WORDS = new Set(
  'language languages fluency fluent proficiency proficient communication communications speaking speaker spoken written writing verbal native business professional excellent good strong skills skill and level b1 b2 c1 c2'.split(
    ' ',
  ),
);
const PREFERRED =
  /\b(a plus|plus\b|preferred|preferable|advantage|advantageous|nice to have|bonus|desirable|an asset|is a benefit|would be great)|ميزة|يفضل|يُفضل|أفضلية/i;
const REQUIRED =
  /\b(required|must|mandatory|essential|fluen\w*|native|proficien\w*|speak\w*|minimum|at least|[bc][12])\b|مطلوب|إجادة|اجادة|يجب|لازم/i;
// Arab countries (ISO-2): someone living there speaks Arabic, whether or not the CV says it.
const ARAB = new Set(
  'EG SA AE KW QA BH OM JO LB SY IQ YE PS LY TN DZ MA SD MR'.split(' '),
);

/**
 * The languages a posting asks for (named in its skills or its title), each required or only preferred.
 * Required: named in the title ("Portuguese Speaker"), or the posting's text says so ("fluent German", "must"), or
 * the text never qualifies it (a listed key skill). Preferred: the text only calls it a plus.
 */
export function languageNeeds(job: JobFacts) {
  const named = Object.keys(LANGUAGES).filter(
    (l) => langIn(job.title, l) || job.keySkills.some((k) => langIn(k, l)),
  );
  // Clauses: a bracket is its own ("English (Arabic is a plus)").
  const sentences = (job.description ?? '').split(/[.\n•;!?()]+/);
  return named.map((lang) => {
    if (langIn(job.title, lang)) return { lang, required: true };
    const said = sentences.filter((x) => langIn(x, lang));
    const preferred =
      said.some((x) => PREFERRED.test(x)) &&
      !said.some((x) => REQUIRED.test(x));
    return { lang, required: !preferred };
  });
}

/** The languages the seeker speaks: their own list, English (the platform's base), Arabic where they live in an Arab country. */
export function spokenLanguages(seeker: SeekerFacts) {
  const said = seeker.languages.join(' ');
  const spoken = new Set(Object.keys(LANGUAGES).filter((l) => langIn(said, l)));
  spoken.add('english');
  if (seeker.residence && ARAB.has(seeker.residence)) spoken.add('arabic');
  return spoken;
}

const title = (l: string) => l[0].toUpperCase() + l.slice(1);

// ---------- meaning ----------

/** Cosine similarity → 0..1 (0.15 → 0, 0.60 → 1), the same scale the ranking uses. */
const meaningPart = (sim: number | null | undefined): Part =>
  sim === null || sim === undefined
    ? null
    : { value: clamp((sim - 0.15) / 0.45), reasons: [] };

// ---------- the score ----------

export function fitScore(
  seeker: SeekerFacts,
  job: JobFacts,
  similarity?: number | null,
): FitResult {
  const kin = workKin(seeker, job);
  const skills = skillsPart(seeker, job, kin);
  const all: Record<FitPartKey, Part> = {
    skills,
    title: titlePart(
      seeker,
      job,
      kin,
      skills?.value ?? null,
      skills?.core ?? null,
    ),
    experience: experiencePart(seeker, job),
    place: placePart(seeker, job),
    salary: salaryPart(seeker, job),
    education: educationPart(seeker, job),
    meaning: meaningPart(similarity),
  };
  const keys = (Object.keys(all) as FitPartKey[]).filter((k) => all[k]);
  const parts: Partial<Record<FitPartKey, number>> = {};
  for (const k of keys) parts[k] = Math.round(all[k]!.value * 100);

  const avg = (ks: FitPartKey[]) => {
    const w = ks.reduce((n, k) => n + FIT_WEIGHTS[k], 0);
    return {
      w,
      v: w ? ks.reduce((n, k) => n + FIT_WEIGHTS[k] * all[k]!.value, 0) / w : 0,
    };
  };
  // Languages the posting asks for that the seeker does not speak.
  const spoken = spokenLanguages(seeker);
  const missing = languageNeeds(job).filter((n) => !spoken.has(n.lang));
  const languageReasons: Reason[] = missing.map((m) =>
    m.required
      ? { text: `Needs ${title(m.lang)}`, good: false, weight: 25 }
      : { text: `${title(m.lang)} is a plus`, good: false, weight: 5 },
  );
  // No skills part: the posting lists none, or the seeker has none to compare.
  const noSkills = !all.skills;
  const lowConfidence = keys.length < 2 || noSkills;
  const limits: string[] = [];
  let score: number;
  if (!keys.length) score = 0;
  else {
    const core = avg(keys.filter((k) => CORE.includes(k)));
    const context = avg(keys.filter((k) => !CORE.includes(k)));
    const gate = core.w ? Math.min(1, core.v / RELEVANT) : 1;
    score =
      (core.w * core.v + context.w * context.v * gate) / (core.w + context.w);
    score = Math.round(score * 100);
    if (gate < 1 && context.w)
      limits.push(
        'Skills and role are under 75%, so place, level, pay and education count less.',
      );
    const cap = (max: number, why: string) => {
      if (score > max) limits.push(why);
      score = Math.min(score, max);
    };
    if (kin?.kin === 'near')
      cap(
        NEAR_WORK_CAP,
        `Close work, not the same role: at most ${NEAR_WORK_CAP}%.`,
      );
    const need = missing.filter((m) => m.required);
    if (need.length)
      cap(
        MISSING_LANGUAGE_CAP,
        `The job needs ${need.map((m) => title(m.lang)).join(', ')}, which your CV doesn't show: at most ${MISSING_LANGUAGE_CAP}%.`,
      );
    else if (missing.length) {
      score = Math.max(0, score - PREFERRED_LANGUAGE_COST);
      limits.push(
        `${missing.map((m) => title(m.lang)).join(', ')} is a plus for this job and not on your CV: ${PREFERRED_LANGUAGE_COST} points off.`,
      );
    }
    if (keys.length < 2)
      cap(
        LOW_CONFIDENCE_CAP,
        `Too little to compare: at most ${LOW_CONFIDENCE_CAP}%.`,
      );
    else if (noSkills)
      cap(
        kin?.kin === 'same' ? SAME_WORK_NO_SKILLS_CAP : NO_SKILLS_CAP,
        `${job.keySkills.length ? 'Your CV has no skills to compare' : 'The job lists no skills'}: at most ${kin?.kin === 'same' ? SAME_WORK_NO_SKILLS_CAP : NO_SKILLS_CAP}%.`,
      );
  }
  const details: Partial<Record<FitPartKey, FitDetail>> = {};
  for (const k of keys) {
    const { proof, reasons } = all[k]!;
    const lines = [
      ...(proof?.lines ?? []),
      ...(proof?.lines?.length ? [] : reasons.map((r) => r.text)),
    ];
    details[k] = { ...proof, lines };
  }
  const why = !noSkills
    ? null
    : job.keySkills.some((k) => canonSkill(k))
      ? 'No CV skills to compare'
      : 'Posting lists no skills';

  return {
    score,
    parts,
    reasons: pickReasons(all, why, languageReasons),
    lowConfidence,
    details,
    limits,
  };
}

// 1-3 reasons: the skills count (or why there is none) first, then the biggest problem, then the strongest pluses.
// `noSkills`: why there is no skills count; it takes the count's place.
function pickReasons(
  all: Record<FitPartKey, Part>,
  noSkills: string | null = null,
  extra: Reason[] = [],
): string[] {
  const list = [
    ...Object.values(all).flatMap((p) => p?.reasons ?? []),
    ...extra,
  ];
  const out: string[] = [];
  const skills = all.skills?.reasons[0];
  if (skills) out.push(skills.text);
  if (noSkills) out.push(noSkills);
  const bad = list
    .filter((r) => !r.good && r !== skills)
    .sort((a, b) => b.weight - a.weight);
  const good = list
    .filter((r) => r.good && r !== skills)
    .sort((a, b) => b.weight - a.weight);
  if (bad[0]) out.push(bad[0].text);
  for (const r of [...good, ...bad.slice(1)]) {
    if (out.length >= 3) break;
    if (!out.includes(r.text)) out.push(r.text);
  }
  return out.slice(0, 3);
}
