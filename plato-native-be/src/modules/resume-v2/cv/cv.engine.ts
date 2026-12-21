// natural's sub-modules: its index pulls an ESM-only sentiment list that jest cannot load.
import {
  BrillPOSTagger,
  Lexicon,
  RuleSet,
} from 'natural/lib/natural/brill_pos_tagger';
import { PorterStemmer } from 'natural/lib/natural/stemmers';
import { stopwords } from 'natural/lib/natural/util';
import { JdAnalysis } from '../jd-analyzer';
import { MatchResult } from '../match';
import dataset from '../skills-dataset.json';
import { groupOf, proven, skillsIn } from '../terms';
import { Fact, Job } from '../truth-extractor';

// AGENT A: CV Tailoring Engine, the code part (0 AI). Facts + JD analysis -> a plan of the CV (headline,
// summary, skills, the bullets picked for the JD), the Markdown, QA that blocks anything not in Facts,
// and a deterministic score. The only AI step (cv.rephrase.ts) rewrites the bullets this code picked;
// each rewrite passes qaBullet() or the bullet stays as the fact says it.

export const MAX_WORDS = 25;
export const MAX_BULLETS_PER_JOB = 4;
export const MAX_PROJECTS = 3;
export const MAX_BULLETS_PER_PROJECT = 2;
export const MAX_SKILLS = 20;
// A CV that shares fewer skills than this with the posting would show a near-empty Skills section: the candidate's
// own skills fill it.
export const FEW_SKILLS = 5;
export const FILL_SKILLS_TO = 8;

export const BANNED = [
  'results-driven',
  'team player',
  'fast learner',
  'passionate',
  'detail-oriented',
  'dynamic',
  'proven track record',
  'responsible for',
  'worked on',
  'helped with',
  'improved performance',
  'i am writing to express',
  'i believe i would be a great fit',
  'i am excited to apply',
];
// Words the JD analyzer never treats as keywords (skills-dataset.json): the CV may hold one only where a fact says it.
export const BLACKLIST: string[] = (
  (dataset as { keyword_blacklist?: string[] }).keyword_blacklist ?? []
).map((w) => w.toLowerCase());
const WEAK_VERBS = new Set([
  'helped',
  'worked',
  'assisted',
  'participated',
  'was',
  'were',
  'did',
  'tried',
  'handled',
  'responsible',
  'involved',
]);
const FIRST_PERSON = /\b(I|me|my|mine|I'm|I've|I'd|we|our)\b/;
const INTERN = /\b(intern|internship|trainee|apprentice|student|volunteer)\b/i;
const SENIORITY =
  /\b(senior|sr\.?|junior|jr\.?|lead|principal|staff|head|chief)\b/gi;

export interface Contact {
  email: string | null;
  phone: string | null;
  linkedin: string | null;
  city: string | null;
}
export interface EducationEntry {
  school: string;
  note: string | null; // "GPA 3.2/4.0"
  lines: string[]; // degree + details
}
export interface CvInput {
  name: string;
  facts: Fact[];
  jobs: Job[];
  jd: JdAnalysis;
  contact?: Contact | null;
  projects?: { title: string; link: string | null }[];
  education?: EducationEntry[];
  languages?: string[];
  // What stands as the headline when there is no job yet ("Accounting graduate").
  noJobTitle?: string;
  now?: Date;
}

export type Reach = 'email' | 'phone' | 'linkedin';
/** Contact fields a CV cannot go out without. */
export const missingContact = (
  c: Contact | null | undefined,
  need: readonly Reach[] = ['email', 'phone', 'linkedin'],
) => need.filter((k) => !c?.[k]?.trim());
/** One line under the name, verbatim from Facts: City | Phone | Email | LinkedIn. No AI touches it. */
export const contactLine = (c: Contact) =>
  [c.city, c.phone, c.email, c.linkedin]
    .map((x) => x?.trim())
    .filter(Boolean)
    .join(' | ');
export interface PlannedBullet {
  id: string; // b1, b2...
  fact_id: string;
  text: string; // the fact, trimmed to MAX_WORDS by code
  relevance: number;
  xyz: boolean; // the fact itself states action + measurable result + how: the XYZ form is allowed
  owner: string | null; // an ownership word in the fact ("sole"): the bullet must keep it
}
export interface PlannedEntry {
  title: string; // original, from jobs[] (a project: its heading)
  company: string;
  date: string;
  bullets: PlannedBullet[];
}
export interface CvPlan {
  name: string;
  headline: string;
  heldRole: boolean;
  realTitle: string;
  years: number | null; // whole years, internships left out
  yearsText: string | null; // "2+ years"
  summary: [string, string];
  skills: { group: string; items: string[] }[];
  experience: PlannedEntry[];
  projects: PlannedEntry[];
  education: string[]; // rendered lines: "School — note", then "- " detail lines
  languages: string[];
  contact: string; // the verbatim contact line ('' when none)
  ctx: TruthContext;
}

// ---------- what is true: numbers, skills and words anywhere in Facts ----------

export interface TruthContext {
  numbers: Set<string>; // numeric tokens ("80", "4.7", "1000") in any fact or job date
  skills: Set<string>; // dictionary skills a fact names, plus what they imply (GitHub Actions -> CI/CD)
  words: Set<string>; // every word in Facts, lower-case (a capitalised word in a rewrite must be one)
  text: string; // all fact text, lower-case
  jdSkills: Map<string, number>; // JD skill -> weight (must 3, nice 1)
  jdText: string[]; // JD keywords that are not dictionary skills, lower-case
  jdStems: Set<string>; // content-word stems of the JD (a rewrite may use the JD's wording)
  allowNumbers: Set<string>; // numbers code derived from Facts (the years figure)
}

/** Numeric tokens of a text: "1,000+" -> "1000", "4.7/5" -> "4.7", "5", "45–50" -> "45", "50". */
export const numTokens = (s: string): string[] => {
  const found: string[] = s.match(/\d+(?:,\d{3})*(?:\.\d+)?/g) ?? [];
  return found.map((n) => n.replace(/,/g, ''));
};
const NUM_WORDS =
  /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|hundreds|thousand|thousands|million|millions|dozen|dozens|double|doubled|triple|tripled|half)\b/gi;
const numWords = (s: string): string[] => {
  const found: string[] = s.match(NUM_WORDS) ?? [];
  return found.map((w) => w.toLowerCase());
};
const words = (s: string) => s.split(/\s+/).filter(Boolean);
const wordCount = (s: string) => words(s).length;
const lc = (s: string) => s.toLowerCase();
const tokens = (s: string) =>
  s
    .split(/[^A-Za-z0-9.+#/'-]+/)
    .map((w) => lc(w.replace(/[.']+$/, '')))
    .filter(Boolean);
const STOP = new Set<string>(stopwords);
/** Content-word stems (natural's Porter stemmer): "deployments" and "deploying" are one word. */
export const stemsOf = (s: string) =>
  tokens(s)
    .filter((w) => /^[a-z]/.test(w) && w.length > 2 && !STOP.has(w))
    .map((w) => PorterStemmer.stem(w));
// The XYZ formula's own words: a rewrite may add these.
const XYZ_GLUE = new Set(
  stemsOf(
    'accomplished achieved achieving measured result resulting using via through enabling delivering leading',
  ),
);
export const MAX_NEW_WORDS = 2;
const hasPhrase = (text: string, p: string) =>
  new RegExp(
    `(?<![a-z])${p.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/[- ]/g, '[- ]')}(?![a-z])`,
    'i',
  ).test(text);

export function truthContext(
  facts: Fact[],
  jobs: Job[],
  jd: JdAnalysis,
): TruthContext {
  const numbers = new Set<string>();
  const factSkills = new Set<string>();
  const vocab = new Set<string>();
  const all: string[] = [];
  const read = (t: string, claim = true) => {
    all.push(t);
    numTokens(t).forEach((n) => numbers.add(n));
    // A link in the contact line is not a skill ("LinkedIn").
    if (claim) skillsIn(t).forEach((s) => factSkills.add(s));
    tokens(t).forEach((w) => vocab.add(w));
  };
  for (const f of facts) {
    [f.value, f.proof_line, f.date ?? '', f.company ?? ''].forEach((t) =>
      read(t, f.type !== 'contact'),
    );
    if (f.type === 'skill') factSkills.add(f.value);
  }
  for (const j of jobs) [j.title, j.company, j.date].forEach((t) => read(t));
  const skills = new Set(proven([...factSkills]).keys());

  const jdSkills = new Map<string, number>();
  const bump = (s: string, w: number) =>
    jdSkills.set(s, Math.max(jdSkills.get(s) ?? 0, w));
  jd.must_have.forEach((r) => r.any_of.forEach((s) => bump(s, 3)));
  jd.or_groups.flat().forEach((s) => bump(s, 3));
  jd.nice_to_have.forEach((r) => r.any_of.forEach((s) => bump(s, 1)));
  const jdText: string[] = [];
  for (const k of jd.top_keywords) {
    if (k === jd.role || BLACKLIST.includes(lc(k))) continue;
    const s = skillsIn(k);
    if (s.length) s.forEach((x) => bump(x, 1));
    else jdText.push(lc(k));
  }
  const jdLines = [
    jd.title,
    ...jd.top_keywords,
    ...[...jd.must_have, ...jd.nice_to_have].map((r) => r.line),
  ].join(' ');
  const jdStems = new Set(
    stemsOf(jdLines).filter((x) => !BLACKLIST.includes(x)),
  );
  return {
    numbers,
    skills,
    words: vocab,
    text: lc(all.join('\n')),
    jdSkills,
    jdText,
    jdStems,
    allowNumbers: new Set(),
  };
}

// ---------- dates and years ----------

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
/** One side of a date range -> months since year 0 (Jan = 0), or null. */
function monthOf(side: string, now: Date): number | null {
  const s = lc(side.trim());
  if (/^(present|current|now|today)$/.test(s))
    return now.getFullYear() * 12 + now.getMonth();
  let m = s.match(/^([a-z]{3})[a-z]*\.?\s*(\d{4})$/);
  if (m && MONTHS.includes(m[1])) return +m[2] * 12 + MONTHS.indexOf(m[1]);
  m = s.match(/^(\d{1,2})[/.](\d{4})$/);
  if (m) return +m[2] * 12 + (+m[1] - 1);
  m = s.match(/^(\d{4})$/);
  if (m) return +m[1] * 12;
  return null;
}
export function rangeOf(
  date: string,
  now: Date,
): { start: number; end: number } | null {
  const parts = date.split(/\s*(?:[–—-]+|\bto\b)\s*/i).filter(Boolean);
  if (parts.length !== 2) return null;
  const start = monthOf(parts[0], now);
  const end = monthOf(parts[1], now);
  return start === null || end === null || end < start ? null : { start, end };
}

/** Full-time years from job dates: internships left out, overlapping jobs counted once, rounded down. */
export function experienceYears(
  jobs: Job[],
  now: Date,
): { years: number | null; text: string | null } {
  const ranges = jobs
    .filter((j) => !INTERN.test(j.title))
    .map((j) => rangeOf(j.date, now))
    .filter((r): r is { start: number; end: number } => !!r)
    .sort((a, b) => a.start - b.start);
  if (!ranges.length) return { years: null, text: null };
  let months = 0;
  let cur = { ...ranges[0] };
  for (const r of ranges.slice(1)) {
    if (r.start <= cur.end) cur.end = Math.max(cur.end, r.end);
    else {
      months += cur.end - cur.start;
      cur = { ...r };
    }
  }
  months += cur.end - cur.start;
  const whole = Math.floor(months / 12);
  if (whole < 1) return { years: null, text: null }; // under a year: omitted, never rounded up
  const plus = months % 12 ? '+' : '';
  return {
    years: whole,
    text: `${whole}${plus} year${whole === 1 && !plus ? '' : 's'}`,
  };
}

/** Jobs newest first by start date (a CV's order is not guaranteed), then the one that ends later. */
export function sortJobs(jobs: Job[], now: Date): Job[] {
  return jobs
    .map((j, i) => ({ j, i, r: rangeOf(j.date, now) }))
    .sort((a, b) => {
      if (a.r && b.r)
        return b.r.start - a.r.start || b.r.end - a.r.end || a.i - b.i;
      return a.r ? -1 : b.r ? 1 : a.i - b.i;
    })
    .map((x) => x.j);
}

// ---------- headline ----------

/** The candidate did this work: the JD's role words are in one of their real job titles. */
export const heldRole = (jd: JdAnalysis, jobs: Job[]) =>
  !!jd.role && jobs.some((j) => lc(j.title).includes(lc(jd.role!)));

/**
 * Headline = the JD title when the candidate did that work, else their latest real (non-intern) title.
 * Of the JD title only the comma-part that names the role is kept ("ETIC, Full Stack Developer( Node.js +
 * React), Senior Associate" -> "Full Stack Developer (Node.js + React)"): the team code and the employer's
 * grade are not a title the candidate held. A seniority word no real title has is dropped, and so is a
 * bracket naming a skill that is not in Facts.
 */
export function headlineOf(
  jd: JdAnalysis,
  jobs: Job[],
  ctx: TruthContext,
  now: Date,
  noJobTitle = '',
): { headline: string; held: boolean; realTitle: string } {
  const sorted = sortJobs(jobs, now);
  const latest =
    (sorted.find((j) => !INTERN.test(j.title)) ?? sorted[0])?.title ??
    noJobTitle;
  if (!heldRole(jd, jobs))
    return { headline: latest, held: false, realTitle: latest };
  const role = jd.role!;
  const segments = jd.title
    .split(/,(?![^(]*\))|\s+[-–—|]\s+/)
    .map((s) => s.trim());
  let seg = segments.find((s) => lc(s).includes(lc(role))) ?? role;
  seg = seg
    .replace(/\s*\(\s*/g, ' (')
    .replace(/\s*\)/g, ')')
    .replace(/\s+/g, ' ')
    .trim();
  const heldWords = new Set(jobs.flatMap((j) => words(lc(j.title))));
  seg = seg
    .replace(SENIORITY, (w) => (heldWords.has(lc(w)) ? w : ''))
    .replace(/\s+/g, ' ')
    .trim();
  seg = seg.replace(/\s*\(([^)]*)\)/g, (_all, inner: string) => {
    const s = skillsIn(inner);
    return s.length && s.every((x) => ctx.skills.has(x))
      ? ` (${inner.trim()})`
      : '';
  });
  return { headline: seg || role, held: true, realTitle: role };
}

// ---------- skills ----------

/**
 * Skills both in Facts and in the JD, in JD order, grouped by the dataset's group. A JD skill the CV proves
 * through another ("CI/CD" via GitHub Actions) shows the tool that proves it.
 */
export function skillGroups(
  facts: Fact[],
  ctx: TruthContext,
): { group: string; items: string[] }[] {
  const factSkills = [
    ...new Set(facts.filter((f) => f.type === 'skill').map((f) => f.value)),
  ];
  const direct = new Set(factSkills);
  const byImplied = new Map<string, string>(); // implied -> first fact skill that implies it
  for (const s of factSkills)
    for (const [p, by] of proven([s]))
      if (by !== p && !byImplied.has(p)) byImplied.set(p, by);
  const groups = new Map<string, string[]>();
  let count = 0;
  for (const s of ctx.jdSkills.keys()) {
    let label: string | null = null;
    // "Node.js (NestJS)": the tool is named unless the JD lists it on its own ("React", not "React (Next.js)").
    if (direct.has(s))
      label =
        byImplied.has(s) && !ctx.jdSkills.has(byImplied.get(s)!)
          ? `${s} (${byImplied.get(s)})`
          : s;
    else if (byImplied.has(s)) label = `${byImplied.get(s)} (${s})`;
    if (!label || count >= MAX_SKILLS) continue;
    const g = groupOf(s);
    // Outside the dictionary the candidate's own words stand alone: "Bank reconciliations", no bracket.
    if (g === 'Skills') label = direct.has(s) ? s : byImplied.get(s)!;
    if (groups.get(g)?.includes(label)) continue;
    count++;
    groups.set(g, [...(groups.get(g) ?? []), label]);
  }
  const shown = lc([...groups.values()].flat().join(' | '));
  for (const s of count < FEW_SKILLS ? factSkills : []) {
    if (count >= FILL_SKILLS_TO) break;
    if (shown.includes(lc(s)) || ctx.jdSkills.has(s)) continue;
    count++;
    const g = groupOf(s);
    groups.set(g, [...(groups.get(g) ?? []), s]);
  }
  return [
    'Skills',
    'Languages',
    'Frameworks',
    'Tools',
    'Cloud',
    'Certifications',
  ]
    .filter((g) => groups.get(g)?.length)
    .map((g) => ({ group: g, items: groups.get(g)! }));
}

// ---------- bullets ----------

/** JD skills a text proves, directly or through an implying skill. */
export const jdSkillsIn = (text: string, ctx: TruthContext) =>
  [...proven(skillsIn(text)).keys()].filter((s) => ctx.jdSkills.has(s));

/** How well a fact serves the JD: weights of the JD skills it proves + JD keywords it names; numbers break ties. */
export function relevance(text: string, ctx: TruthContext): number {
  const skillScore = jdSkillsIn(text, ctx).reduce(
    (a, s) => a + (ctx.jdSkills.get(s) ?? 0),
    0,
  );
  const kw = ctx.jdText.filter((k) => hasPhrase(text, k)).length;
  return skillScore + kw + Math.min(numTokens(text).length, 3) * 0.1;
}

/** "Responsible for monthly closing" -> "Monthly closing": the empty opening goes, what was done stays. */
export const plainOpening = (text: string) =>
  text
    .replace(
      /^(was |were )?(mainly |also |fully )?(responsible for|worked on|helped with|duties included?|in charge of)\s*:?\s*(the |all )?/i,
      '',
    )
    .replace(/^\p{Ll}/u, (c) => c.toUpperCase());

/**
 * A fact cut to MAX_WORDS without changing what it says: a bracketed skill list keeps only the skills that
 * prove a JD skill, other brackets go, then a trailing ": list" is dropped; a lead-in before a colon moves
 * behind the verb; then whole ";" clauses are kept from the start, then the text is cut at the last comma.
 */
export function trimBullet(text: string, ctx: TruthContext): string {
  const end = (s: string) =>
    s
      .trim()
      .replace(/[,;:\s]+$/, '')
      .replace(/([^.!?])$/, '$1.');
  let t = plainOpening(text.replace(/\s+/g, ' ').trim());
  const long = () => wordCount(t) > MAX_WORDS;
  if (long())
    t = t.replace(/\s*\(([^)]*)\)/g, (_all, inner: string) => {
      const s = skillsIn(inner);
      const keep: string[] = [];
      const covered = new Set<string>();
      for (const x of s)
        if (ctx.jdSkills.has(x)) {
          keep.push(x);
          covered.add(x);
        }
      for (const x of s) {
        const adds = [...proven([x]).keys()].filter(
          (p) => p !== x && ctx.jdSkills.has(p) && !covered.has(p),
        );
        if (!keep.includes(x) && adds.length) {
          keep.push(x);
          adds.forEach((p) => covered.add(p));
        }
      }
      return keep.length ? ` (${keep.join(', ')})` : '';
    });
  if (long()) {
    const at = t.lastIndexOf(':');
    if (at > 0 && wordCount(t.slice(0, at)) >= 6) t = t.slice(0, at);
  }
  // "Acme Fleet, a marketplace (...): Built 70% of the backend" -> "Built 70% of the backend for Acme Fleet, ...".
  const lead = t.match(/^([^:;]{3,160}?):\s+(\S.*)$/);
  if (lead && !strongVerb(lead[1]) && strongVerb(lead[2]))
    t = `${lead[2].replace(/[.\s]+$/, '')} for ${lead[1]}`;
  if (long()) {
    const clauses = t.split(/;\s+/);
    let kept = clauses[0];
    for (const c of clauses.slice(1))
      if (wordCount(kept + '; ' + c) <= MAX_WORDS) kept += '; ' + c;
    t = kept;
  }
  while (long() && t.includes(',')) t = t.slice(0, t.lastIndexOf(','));
  if (long()) t = words(t).slice(0, MAX_WORDS).join(' ');
  return end(t);
}

// A measurable result: a percentage, a "from X to Y", or a time ("300 ms", "10 minutes").
const RESULT =
  /%|\bfrom\b[^,;]*\d[^,;]*\bto\b|\d\s*(ms|milliseconds?|seconds?|minutes?|hours?|days?|weeks?|x)\b/i;
const MEANS = /\b(by|through|using|via|with)\b(?!\s+\d)/i;
/**
 * The XYZ form ("accomplished X as measured by Y by doing Z") only fits a fact that itself states one action,
 * one measurable result and how it was reached. The fact is split into clauses at ";" and at ", <past-tense
 * verb>"; it qualifies when it starts with a strong verb, exactly one clause holds numbers, that clause states
 * a result, and the fact names the means. "Kept latency under 300 ms, raised throughput 35% with caching" is
 * two results: a plain bullet.
 */
export function xyzFits(text: string): boolean {
  if (!strongVerb(text)) return false;
  const merged: string[] = [];
  for (const part of text.replace(/\s*\([^)]*\)/g, '').split(/;\s*/)) {
    merged.push(''); // ";" always starts a new clause
    for (const c of part.split(/,\s+(?:and\s+)?/)) {
      const w = lc(words(c)[0] ?? '');
      // After a comma, a clause opens a new action when it starts with a past-tense verb; anything else
      // (a list item, a gerund like "cutting deployment time") belongs to the clause before it.
      const opensVerb =
        /^VB[DN]$/.test(tagOf(w)) || (w.length > 3 && w.endsWith('ed'));
      const last = merged.length - 1;
      if (!merged[last]) merged[last] = c;
      else if (opensVerb) merged.push(c);
      else merged[last] += ', ' + c;
    }
  }
  const withNums = merged.filter((c) => numTokens(c).length);
  return withNums.length === 1 && RESULT.test(withNums[0]) && MEANS.test(text);
}

function entryBullets(
  facts: Fact[],
  ctx: TruthContext,
  max: number,
  next: () => string,
): PlannedBullet[] {
  return (
    facts
      .map((f, i) => ({
        f,
        i,
        r: relevance(f.value, ctx),
        text: trimBullet(f.value, ctx),
      }))
      // A line that is itself a cliché ("Passionate team player") says nothing a CV can use.
      .filter((x) => wordCount(x.text) > 1 && !bannedIn(x.text).length)
      .sort((a, b) => b.r - a.r || a.i - b.i)
      .slice(0, max)
      .map(({ f, r, text }) => ({
        id: next(),
        fact_id: f.fact_id,
        text,
        relevance: Math.round(r * 10) / 10,
        xyz: xyzFits(f.value),
        owner: ownerWord(f.value) && ownerWord(text),
      }))
  );
}

// ---------- verbs (natural's POS tagger) ----------

const tagger = new BrillPOSTagger(
  new Lexicon('EN', 'N', 'NNP'),
  new RuleSet('EN'),
);
const tagOf = (w: string) =>
  tagger.tag([lc(w), 'the', 'system']).taggedWords[0]?.tag ?? '';
/** Starts with a strong action verb (tagged lower-case, so "Reduced" is not read as a name). */
export function strongVerb(text: string): boolean {
  const w = lc(words(text)[0] ?? '').replace(/[^a-z-]/g, '');
  if (!w || WEAK_VERBS.has(w)) return false;
  return /^VB/.test(tagOf(w)) || (w.length > 4 && w.endsWith('ed'));
}

// ---------- summary ----------

const joinList = (xs: string[]) =>
  xs.length <= 1
    ? xs.join('')
    : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** One concrete result from Facts that reads after "proven by": a clause with a number, as a gerund or a noun phrase. */
export function resultClause(facts: Fact[], ctx: TruthContext): string | null {
  const cands: { c: string; score: number }[] = [];
  for (const f of facts) {
    if (
      f.type !== 'experience' ||
      !numTokens(f.value).length ||
      FIRST_PERSON.test(f.value) ||
      MEASURED.test(f.value) ||
      bannedIn(f.value).length
    )
      continue;
    const base = relevance(f.value, ctx);
    for (const raw of f.value.replace(/\s*\([^)]*\)/g, '').split(/;\s*|,\s+/)) {
      const c = raw.trim().replace(/[.]+$/, '');
      const n = wordCount(c);
      if (!numTokens(c).length || n < 4 || n > 14) continue;
      const first = lc(words(c)[0]);
      const gerund = first.endsWith('ing') && /^VB/.test(tagOf(first));
      const nounish =
        c[0] === lc(c[0]) &&
        !/^VB/.test(tagOf(first)) &&
        !first.endsWith('ed') && // "proven by mentored 40 students" does not read
        !/^(and|or|but|with|to|from|by|for)$/.test(first);
      if (gerund || nounish)
        cands.push({ c, score: base + (gerund ? 0.5 : 0) });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  return cands[0]?.c ?? null;
}

/** "[Real Title] with [X years] in [domain]. Specialized in [top 3 usable JD skills], proven by [result]." */
export function buildSummary(
  realTitle: string,
  yearsText: string | null,
  facts: Fact[],
  ctx: TruthContext,
  entries: PlannedEntry[],
): [string, string] {
  // Usable = a JD skill the facts prove; musts first, then JD order.
  const usable = [...ctx.jdSkills.entries()]
    .filter(([s]) => ctx.skills.has(s))
    .sort((a, b) => b[1] - a[1])
    .map(([s]) => s);
  const role = lc(realTitle);
  const technical =
    /develop|engineer|programmer|design|analy|scien|architect/.test(role);
  const domainSkills = usable
    .filter((s) => ['Languages', 'Frameworks'].includes(groupOf(s)))
    .slice(0, 2);
  if (!technical || !domainSkills.length)
    return plainSummary(realTitle, yearsText, facts, ctx, entries, usable);
  const field = /develop|engineer|programmer/.test(role)
    ? 'development'
    : /design/.test(role)
      ? 'design'
      : /analy|scien/.test(role)
        ? 'analytics'
        : 'delivery';
  const domain = `${joinList(domainSkills)} ${field}`;
  const line1 = `${realTitle}${yearsText ? ` with ${yearsText}` : ''} in ${domain}.`;
  let top = usable.filter((s) => !domainSkills.includes(s)).slice(0, 3);
  if (!top.length)
    top = [
      ...new Set(facts.filter((f) => f.type === 'skill').map((f) => f.value)),
    ].slice(0, 3);
  const result =
    resultClause(facts, ctx) ??
    (entries.length
      ? `work at ${joinList(entries.slice(0, 2).map((e) => e.company))}`
      : null);
  const line2 = `Specialized in ${joinList(top.length ? top : domainSkills)}${result ? `, proven by ${result}` : ''}.`;
  return [line1, line2];
}

// "Financial reporting" reads "financial reporting" inside a sentence; a name or an acronym keeps its capitals.
export const inline = (s: string) =>
  groupOf(s) === 'Skills' &&
  /^[A-Z][a-z]+(?= [a-z]|$)/.test(s) &&
  /^(VB|NN|JJ|RB|IN)/.test(tagOf(s.split(' ')[0])) &&
  !/^NNP/.test(tagOf(s.split(' ')[0]))
    ? s[0].toLowerCase() + s.slice(1)
    : s;

/**
 * The summary of every other profession: "Accountant with 5+ years of experience in financial reporting and bank
 * reconciliations." then "Skilled in IFRS, Excel and payroll, proven by [result]." Only the candidate's own skills.
 */
function plainSummary(
  realTitle: string,
  yearsText: string | null,
  facts: Fact[],
  ctx: TruthContext,
  entries: PlannedEntry[],
  usable: string[],
): [string, string] {
  const own = [
    ...new Set(facts.filter((f) => f.type === 'skill').map((f) => f.value)),
  ];
  // The posting's skills in the candidate's words, then the rest of their own.
  const by = proven(own);
  const list = [
    ...new Set([
      ...usable.map((s) => (own.includes(s) ? s : by.get(s)!)),
      ...own,
    ]),
  ]
    .filter(Boolean)
    .map(inline);
  const places = [...new Set(entries.map((e) => e.company).filter(Boolean))];
  const at = places.length ? ` at ${joinList(places.slice(0, 2))}` : '';
  const years = yearsText ? ` with ${yearsText} of experience` : '';
  const field = list.slice(0, 2);
  const rest = list.slice(2, 5);
  const link = yearsText
    ? ' in'
    : entries.length
      ? ' experienced in'
      : ' with skills in';
  const line1 = field.length
    ? `${realTitle}${years}${link} ${joinList(field)}.`
    : `${realTitle}${years || at}.`;
  const result = resultClause(facts, ctx) ?? (at ? `work${at}` : null);
  const school = facts.find((f) => f.type === 'education')?.value;
  const line2 = rest.length
    ? `Skilled in ${joinList(rest)}${result ? `, proven by ${result}` : ''}.`
    : result
      ? `Proven by ${result}.`
      : school
        ? `Education: ${school.replace(/\.$/, '')}.`
        : 'Education and projects are below.';
  return [line1, line2];
}

// ---------- plan ----------

/** Education lines as in Facts; a line the PDF wrapped ("...scored" / "98/100.") is joined back. */
export function educationLines(facts: Fact[]): string[] {
  const out: string[] = [];
  for (const f of facts.filter((x) => x.type === 'education')) {
    const v = f.value.trim();
    const prev = out[out.length - 1];
    if (prev && !/[.!?)]$/.test(prev) && /^[a-z0-9]/.test(v))
      out[out.length - 1] = `${prev} ${v}`;
    else out.push(v);
  }
  return out;
}

export function planCv(input: CvInput): CvPlan {
  const now = input.now ?? new Date();
  const { facts, jobs, jd } = input;
  const ctx = truthContext(facts, jobs, jd);
  const { headline, held, realTitle } = headlineOf(
    jd,
    jobs,
    ctx,
    now,
    input.noJobTitle,
  );
  const yrs = experienceYears(jobs, now);
  if (yrs.years !== null) ctx.allowNumbers.add(String(yrs.years));

  let n = 0;
  const next = () => `b${++n}`;
  const exp = facts.filter((f) => f.type === 'experience');
  const isJob = (f: Fact) =>
    jobs.some((j) => j.company === f.company && j.date === f.date);
  const experience: PlannedEntry[] = sortJobs(jobs, now).map((j) => ({
    title: j.title,
    company: j.company,
    date: j.date,
    bullets: entryBullets(
      exp.filter((f) => f.company === j.company && f.date === j.date),
      ctx,
      MAX_BULLETS_PER_JOB,
      next,
    ),
  }));
  // Projects: the Projects section's entries (Engine 1), each with its bullets: experience facts whose
  // company is the project title. Most JD-relevant first, max 3. No projects in Facts: no section.
  const projects: PlannedEntry[] = (input.projects ?? [])
    .map((p, i) => {
      const fs = exp.filter((f) => !isJob(f) && f.company === p.title);
      return {
        p,
        i,
        fs,
        r: fs.reduce((a, f) => a + relevance(f.value, ctx), 0),
      };
    })
    .sort((a, b) => b.r - a.r || a.i - b.i)
    .slice(0, MAX_PROJECTS)
    .map(({ p, fs }) => ({
      title: p.title,
      company: '',
      date: p.link ?? '',
      bullets: entryBullets(fs, ctx, MAX_BULLETS_PER_PROJECT, next),
    }));

  return {
    name: input.name.trim(),
    headline,
    heldRole: held,
    realTitle,
    years: yrs.years,
    yearsText: yrs.text,
    summary: buildSummary(
      realTitle,
      yrs.text,
      facts,
      ctx,
      experience.filter((e) => e.bullets.length),
    ),
    skills: skillGroups(facts, ctx),
    experience,
    projects,
    education: input.education
      ? input.education.flatMap((e, i) => [
          ...(i ? [''] : []), // a blank line, or Markdown folds the school into the bullet above
          e.note ? `${e.school} — ${e.note}` : e.school,
          ...e.lines.map((l) => `- ${l}`),
        ])
      : educationLines(facts).map((l) => `- ${l}`),
    languages: input.languages ?? [],
    contact: input.contact ? contactLine(input.contact) : '',
    ctx,
  };
}

/** Every planned bullet, in CV order. */
export const allBullets = (plan: CvPlan) =>
  [...plan.experience, ...plan.projects].flatMap((e) => e.bullets);

// ---------- render ----------

export function renderCv(
  plan: CvPlan,
  rewrites: Map<string, string> = new Map(),
): string {
  const b = (x: PlannedBullet) => `- ${rewrites.get(x.id) ?? x.text}`;
  // A job: "Title, Company (dates)"; a project: "Title (link)".
  const head = (e: PlannedEntry) =>
    (e.company && e.title !== e.company
      ? `${e.title}, ${e.company}`
      : e.title) + (e.date ? ` (${e.date})` : '');
  const out: string[] = [
    `# ${plan.name}`,
    '',
    ...(plan.contact ? [plan.contact, ''] : []),
    plan.headline,
    '',
    '## Summary',
    '',
    `${plan.summary[0]}  `,
    plan.summary[1],
    '',
  ];
  if (plan.skills.length)
    out.push(
      '## Skills',
      '',
      ...plan.skills.map((g) => `- ${g.group}: ${g.items.join(', ')}`),
      '',
    );
  if (plan.experience.length) {
    out.push('## Experience', '');
    for (const e of plan.experience) out.push(head(e), ...e.bullets.map(b), '');
  }
  if (plan.projects.length) {
    out.push('## Projects', '');
    for (const p of plan.projects) out.push(head(p), ...p.bullets.map(b), '');
  }
  if (plan.education.length)
    out.push('## Education', '', ...plan.education, '');
  if (plan.languages.length)
    out.push('## Languages', '', ...plan.languages.map((l) => `- ${l}`), '');
  return out.join('\n').trimEnd() + '\n';
}

// ---------- QA (code, 0 AI) ----------

const MEASURED = /\bmeasured by\b/i;
/** Ownership words: a fact that says the candidate did it alone keeps saying so. */
export const OWNERSHIP = /\b(sole|solely|solo|alone|single-handedly)\b/i;
const OWNERSHIP_OPENING = /^(sole|solely|solo|single-handedly)\b/i;
/** The fact already opens with its ownership ("Sole developer of", "Solely built"): a strong opening. */
export const opensWithOwnership = (text: string) =>
  OWNERSHIP_OPENING.test(text.trim());
export const ownerWord = (text: string) =>
  text.match(OWNERSHIP)?.[1].toLowerCase() ?? null;
const bannedIn = (s: string) => BANNED.filter((p) => hasPhrase(s, p));
/** Blacklisted words in a text that the reference text does not already hold. */
const blacklistedIn = (s: string, ref: string) =>
  BLACKLIST.filter((w) => hasPhrase(s, w) && !hasPhrase(ref, w));

/** Why a rewrite of a code-picked bullet may not replace it (empty = it may). */
export function qaBullet(
  out: string,
  src: string,
  ctx: TruthContext,
  xyz = false,
  owner: string | null = null,
): string[] {
  const r: string[] = [];
  const o = out.trim();
  if (!o) return ['empty'];
  // The fact says "sole" / "solo" / "alone": a rewrite must open with it ("Sole developer of", "Solely built").
  if (owner && !OWNERSHIP_OPENING.test(o))
    r.push(
      `ownership word lost: must open with "Sole" or "Solely" (fact says "${owner}")`,
    );
  if (!xyz && MEASURED.test(o))
    r.push('"as measured by" on a fact that is not XYZ');
  if (/^accomplished\b/i.test(o) && !MEASURED.test(o))
    r.push(
      '"accomplished" without its measure: the fact\'s own verb says more',
    );
  if (/\n/.test(o)) r.push('more than one line');
  if (wordCount(o) > MAX_WORDS) r.push(`over ${MAX_WORDS} words`);
  const on = new Set(numTokens(o));
  const sn = new Set(numTokens(src));
  const added = [...on].filter((x) => !sn.has(x));
  const lost = [...sn].filter((x) => !on.has(x));
  if (added.length) r.push(`number not in its fact: ${added.join(', ')}`);
  if (lost.length) r.push(`dropped a number of its fact: ${lost.join(', ')}`);
  const sw = new Set(numWords(src));
  const addedW = numWords(o).filter((w) => !sw.has(w));
  if (addedW.length)
    r.push(`number word not in its fact: ${addedW.join(', ')}`);
  const badSkills = skillsIn(o).filter((s) => !ctx.skills.has(s));
  if (badSkills.length) r.push(`skill not in Facts: ${badSkills.join(', ')}`);
  const has = new Set(jdSkillsIn(o, ctx));
  const lostSkills = jdSkillsIn(src, ctx).filter((s) => !has.has(s));
  if (lostSkills.length) r.push(`dropped a JD skill: ${lostSkills.join(', ')}`);
  // A capitalised word (a name, a tool, an employer) must be one the Facts use.
  const names = words(o)
    .slice(1)
    .map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+#]+$/g, ''))
    .filter(
      (w) =>
        /^[A-Z]/.test(w) &&
        !ctx.words.has(lc(w)) &&
        !w.split(/[/-]/).every((p) => ctx.words.has(lc(p))),
    );
  if (names.length) r.push(`name not in Facts: ${names.join(', ')}`);
  // No new outcome: beyond its verb, a rewrite may add at most MAX_NEW_WORDS content words that are not in
  // its fact, the JD or the formula ("enhancing user engagement" is three: rejected).
  const known = new Set([...stemsOf(src), ...ctx.jdStems, ...XYZ_GLUE]);
  const novel = [...new Set(stemsOf(words(o).slice(1).join(' ')))].filter(
    (x) => !known.has(x),
  );
  if (novel.length > MAX_NEW_WORDS)
    r.push(`adds words not in its fact: ${novel.join(', ')}`);
  // ", achieving favorable terms": a result clause the fact does not have, however short.
  const outcome = o.match(/,\s+(?:thereby |thus )?([a-z]+ing)\b[^,]*$/i);
  if (
    outcome &&
    stemsOf(outcome[0]).filter((x) => !stemsOf(src).includes(x)).length > 1
  )
    r.push(`adds an outcome not in its fact: ${outcome[0].slice(2)}`);
  const banned = bannedIn(o);
  if (banned.length) r.push(`banned phrase: ${banned.join(', ')}`);
  const black = blacklistedIn(o, src);
  if (black.length) r.push(`blacklisted word: ${black.join(', ')}`);
  if (FIRST_PERSON.test(o)) r.push('first person');
  // An ownership opening ("Sole developer of", "Solely built") stands in for the verb.
  if (!strongVerb(o) && !(owner && OWNERSHIP_OPENING.test(o)))
    r.push('does not start with a strong verb');
  return r;
}

/** The whole CV: every number and skill in Facts, a 2-line summary, no banned words, real titles. Non-empty = BLOCK. */
export function qaCv(
  md: string,
  plan: CvPlan,
  jobs: Job[],
  rewrites: Map<string, string> = new Map(),
): string[] {
  const r: string[] = [];
  const { ctx } = plan;
  if (!plan.contact || !md.split('\n').includes(plan.contact))
    r.push('contact missing');
  // The name and the verbatim contact line are not claims.
  const body = md
    .split('\n')
    .filter((l) => !l.startsWith('# ') && l !== plan.contact)
    .join('\n');
  // An employer's or a school's name is not a phrase of ours ("Dynamic Systems").
  const names = [
    ...jobs.flatMap((j) => [j.company, j.title]),
    ...plan.projects.map((p) => p.title),
    ...plan.education,
  ].filter(Boolean);
  const prose = names.reduce((t, n) => t.split(n).join(' '), body);
  // "as measured by" only in a bullet whose fact passed the XYZ check.
  const xyzOk = new Set(
    allBullets(plan)
      .filter((b) => b.xyz || !rewrites.has(b.id))
      .map((b) => `- ${rewrites.get(b.id) ?? b.text}`),
  );
  const forced = body
    .split('\n')
    .filter((l) => MEASURED.test(l) && !xyzOk.has(l));
  // A fact that says "sole" / "solo" / "alone" keeps that word in its bullet.
  const lostOwner = allBullets(plan).filter(
    (b) => b.owner && !OWNERSHIP.test(rewrites.get(b.id) ?? b.text),
  );
  if (lostOwner.length)
    r.push(
      `ownership word lost: ${lostOwner.map((b) => b.fact_id).join(', ')}`,
    );
  if (forced.length)
    r.push(`"as measured by" without an XYZ fact: ${forced.length} line(s)`);
  const badNums = [...new Set(numTokens(body))].filter(
    (x) => !ctx.numbers.has(x) && !ctx.allowNumbers.has(x),
  );
  if (badNums.length) r.push(`number not in Facts: ${badNums.join(', ')}`);
  const badSkills = skillsIn(body).filter((s) => !ctx.skills.has(s));
  if (badSkills.length) r.push(`skill not in Facts: ${badSkills.join(', ')}`);
  const banned = bannedIn(prose);
  if (banned.length) r.push(`banned phrase: ${banned.join(', ')}`);
  const black = blacklistedIn(body, ctx.text);
  if (black.length)
    r.push(`blacklisted word not in Facts: ${black.join(', ')}`);
  const summary = sectionLines(md, 'Summary');
  if (summary.length !== 2) r.push('summary must be 2 non-empty lines');
  if (FIRST_PERSON.test(summary.join(' '))) r.push('summary in first person');
  if (
    plan.heldRole
      ? !lc(plan.headline).includes(lc(plan.realTitle))
      : jobs.length && !jobs.some((j) => j.title === plan.headline)
  )
    r.push('headline is not a title the candidate held');
  for (const e of plan.experience)
    if (
      !jobs.some(
        (j) =>
          j.title === e.title && j.company === e.company && j.date === e.date,
      )
    )
      r.push(`job not in Facts: ${e.title}, ${e.company}`);
  return r;
}

export function sectionLines(md: string, name: string): string[] {
  const lines = md.split('\n');
  const at = lines.findIndex((l) => l.trim() === `## ${name}`);
  if (at < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^#{1,2} /.test(l)) break;
    if (l.trim()) out.push(l.trim());
  }
  return out;
}

// ---------- score (math in code) ----------

export interface Score {
  total: number; // 0-100
  title: number; // /15
  skills: number; // /40
  experience: number; // /25
  format: number; // /20
  detail: Record<string, string>;
}

// The contact line holds links, not claims: it proves no skill.
const noContact = (md: string) =>
  md
    .split('\n')
    .filter((l) => !/\S@\S+\.\S/.test(l))
    .join('\n');

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Deterministic score of the tailored CV against the JD.
 *  Title (15)      = 15 x (share of the JD role's words in the headline) x (1 if a real job had that role, else 0.5).
 *  Skills (40)     = 40 x (met must-haves + 0.5 x met nice-to-haves) / (must-haves + 0.5 x nice-to-haves).
 *                    A requirement is one row of matchJd (an OR group counts once, met by any member), and it
 *                    is met only when the tailored CV's text proves it (direct or implied skill).
 *  Experience (25) = 15 x (Experience bullets that prove a JD skill or name a JD keyword / Experience bullets)
 *                  + 10 x (must-haves the candidate meets that an Experience bullet proves / must-haves met).
 *  Format (20)     = 20 x (checks passed / 8): one "#" name, first; "##" sections in the order Summary, Skills,
 *                    Experience, Projects, Education, Languages; only "- " bullets; no tables, images or icons; summary of
 *                    2 lines; skills grouped, at most 20; every bullet <= 25 words; at most 4 bullets a job and
 *                    3 projects of 2 bullets.
 */
export function scoreCv(
  md: string,
  plan: CvPlan,
  jd: JdAnalysis,
  match: MatchResult,
): Score {
  const detail: Record<string, string> = {};
  const roleWords = words(lc(jd.role ?? plan.realTitle)).filter(
    (w) => w.length > 1,
  );
  const head = lc(plan.headline);
  const share = roleWords.length
    ? roleWords.filter((w) => head.includes(w)).length / roleWords.length
    : 0;
  const title = 15 * share * (plan.heldRole ? 1 : 0.5);
  detail.title = `${Math.round(share * 100)}% of the role's words in the headline; role ${plan.heldRole ? 'held in a real job' : 'not held'}`;

  const cvProves = new Set(proven(skillsIn(noContact(md))).keys());
  const met = (anyOf: string[]) => anyOf.some((s) => cvProves.has(s));
  const must = match.requirements.filter((r) => r.need === 'must');
  const nice = match.requirements.filter((r) => r.need === 'nice');
  const mustMet = must.filter((r) => met(r.any_of)).length;
  const niceMet = nice.filter((r) => met(r.any_of)).length;
  const denom = must.length + 0.5 * nice.length;
  const skills = denom ? (40 * (mustMet + 0.5 * niceMet)) / denom : 40;
  detail.skills = `must-haves ${mustMet}/${must.length}, nice-to-haves ${niceMet}/${nice.length} (OR groups once)`;

  const expBullets = sectionLines(md, 'Experience').filter((l) =>
    l.startsWith('- '),
  );
  const relevantB = expBullets.filter(
    (l) =>
      jdSkillsIn(l, plan.ctx).length ||
      plan.ctx.jdText.some((k) => hasPhrase(l, k)),
  ).length;
  const expProves = new Set(proven(skillsIn(expBullets.join('\n'))).keys());
  const mustHeld = must.filter((r) =>
    r.any_of.some((s) => plan.ctx.skills.has(s)),
  );
  const mustInExp = mustHeld.filter((r) =>
    r.any_of.some((s) => expProves.has(s)),
  ).length;
  const experience =
    (expBullets.length ? (15 * relevantB) / expBullets.length : 0) +
    (mustHeld.length ? (10 * mustInExp) / mustHeld.length : 0);
  detail.experience = `${relevantB}/${expBullets.length} bullets on JD skills; ${mustInExp}/${mustHeld.length} met must-haves proven in Experience`;

  const lines = md.split('\n');
  const heads = lines
    .filter((l) => l.startsWith('## '))
    .map((l) => l.slice(3).trim());
  const ORDER = [
    'Summary',
    'Skills',
    'Experience',
    'Projects',
    'Education',
    'Languages',
  ];
  const skillCount = plan.skills.reduce((a, g) => a + g.items.length, 0);
  const work = [
    ...sectionLines(md, 'Experience'),
    ...sectionLines(md, 'Projects'),
  ].filter((l) => l.startsWith('- '));
  const checks: [string, boolean][] = [
    [
      'one # name, first',
      lines[0].startsWith('# ') &&
        lines.filter((l) => /^# /.test(l)).length === 1 &&
        !lines.some((l) => /^#{3,}/.test(l)),
    ],
    [
      'sections in order',
      heads.length > 0 &&
        heads.every(
          (h, i) =>
            ORDER.includes(h) &&
            (i === 0 || ORDER.indexOf(h) > ORDER.indexOf(heads[i - 1])),
        ),
    ],
    ['only "- " bullets', !lines.some((l) => /^\s*([*+•▪●]|\d+\.)\s/.test(l))],
    [
      'no tables, images, icons',
      !lines.some(
        (l) =>
          /^\s*\|/.test(l) ||
          /!\[/.test(l) ||
          /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(l),
      ),
    ],
    ['summary 2 lines', sectionLines(md, 'Summary').length === 2],
    [
      'skills grouped, <= 20',
      skillCount <= MAX_SKILLS &&
        sectionLines(md, 'Skills').every((l) => /^- [A-Za-z]+: /.test(l)),
    ],
    [
      `bullets <= ${MAX_WORDS} words`,
      work.every((l) => wordCount(l.slice(2)) <= MAX_WORDS),
    ],
    [
      'bullet caps',
      plan.experience.every((e) => e.bullets.length <= MAX_BULLETS_PER_JOB) &&
        plan.projects.length <= MAX_PROJECTS &&
        plan.projects.every((p) => p.bullets.length <= MAX_BULLETS_PER_PROJECT),
    ],
  ];
  const passed = checks.filter(([, ok]) => ok).length;
  const format = (20 * passed) / checks.length;
  const failed = checks.filter(([, ok]) => !ok).map(([c]) => c);
  detail.format = `${passed}/${checks.length} checks${failed.length ? `; failed: ${failed.join(', ')}` : ''}`;

  const parts = {
    title: round1(title),
    skills: round1(skills),
    experience: round1(experience),
    format: round1(format),
  };
  return {
    total: Math.round(
      parts.title + parts.skills + parts.experience + parts.format,
    ),
    ...parts,
    detail,
  };
}

// ---------- keyword table and gaps (from matchJd) ----------

export interface KeywordOut {
  keyword: string;
  found: boolean;
  where: string;
}

/** matchJd's keyword rows, with where each keyword now sits in the tailored CV. */
export function keywordRows(
  md: string,
  jd: JdAnalysis,
  match: MatchResult,
): KeywordOut[] {
  const sections = ['Summary', 'Skills', 'Experience', 'Projects', 'Education'];
  const headline =
    md.split('\n').find((l) => l.trim() && !l.startsWith('#')) ?? '';
  const textOf = (s: string) => sectionLines(md, s).join('\n');
  return match.keywords.map((row) => {
    const k = row.keyword;
    const name = skillsIn(k)[0];
    const inText = (t: string) =>
      name ? proven(skillsIn(t)).has(name) : hasPhrase(t, k);
    const where = [
      ...(inText(headline) ? ['Headline'] : []),
      ...sections.filter((s) => inText(textOf(s))),
    ];
    if (where.length)
      return { keyword: k, found: true, where: where.join(', ') };
    const orBy = jd.or_groups
      .find((g) => g.includes(k))
      ?.find((s) => s !== k && proven(skillsIn(noContact(md))).has(s));
    if (orBy)
      return { keyword: k, found: true, where: `OR group, met by ${orBy}` };
    return {
      keyword: k,
      found: false,
      where: row.found ? `Facts only: ${row.where}` : 'Not in Facts',
    };
  });
}

export function keywordTable(rows: KeywordOut[]): string {
  const esc = (s: string) => s.replace(/\|/g, '/');
  return [
    '| Keyword | Found? | Where |',
    '| --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${esc(r.keyword)} | ${r.found ? 'Yes' : 'No'} | ${esc(r.where)} |`,
    ),
    '',
    `Match: ${rows.filter((r) => r.found).length} of ${rows.length}`,
  ].join('\n');
}

export const gapList = (match: MatchResult) =>
  match.gaps.map((g) => ({ skill: g.skill, need: g.need }));
