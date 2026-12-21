// natural's parts, not its index: the index loads an ESM-only sentiment list that jest cannot parse.
import { WordTokenizer } from 'natural/lib/natural/tokenizers';
import { stopwords } from 'natural/lib/natural/util';
import { proven, skillsIn } from '../terms';
import { Fact } from '../truth-extractor';
import { PickedFact } from './pick';
import { factPhrase } from './phrase';

// The Cover Letter Engine's QA, in code (0 AI). A letter that fails any check is blocked, never sent.

export const MAX_WORDS = 180; // the owner's limit (the contract's is 220)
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
// Generic company/mission talk (the owner's list from the PwC test, and its kin): paragraph 1 says
// one thing the posting itself says about the company, paragraph 3 names the facts.
export const GENERIC = [
  'cutting-edge',
  'cutting edge',
  'evolving needs',
  'innovative software',
  'innovative solutions',
  'innovative products',
  'state-of-the-art',
  'world-class',
  'mission',
  'vision',
  'commitment to',
  'drawn to',
  'contribute to',
  'support innovation',
  'drive innovation',
  'driving innovation',
  'aligns with',
  'align with',
  'aligned with',
  'enhance user experience',
  'make a difference',
  'for the requirement',
];
const SUPPORT_INNOVATION =
  /\b(support|contribut)\w*\s+(?:\S+\s+){0,4}(innovation|initiatives|goals|success)\b/i;
export const P1_START = 'I am applying for';
export const P3_START = 'In an interview, I can walk through how I';
export const P2_START = 'In my recent';

// Claims the old engine invented: allowed only when the CV says them.
const CLAIMS = ['consult', 'multicultural', 'multinational', 'well-versed'];
const PLACEHOLDER =
  /\[[^\]]*\]|\{[^}]*\}|<[^>]+>|\b(company name|your name|hiring manager'?s? name|job title|insert)\b/i;

// Number words, so "four years" is checked like "4 years". "one" is left out of the general check
// ("one of", "one direct ask"); it still counts in a years claim.
const WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  thousand: 1000,
  dozen: 12,
  half: 0.5,
};
const WORD_RE = new RegExp(`\\b(${Object.keys(WORDS).join('|')})\\b`, 'gi');

/** Every number a text states, as values: "1,000+" -> 1000, "45–50" -> 45, 50, "four" -> 4. */
export function numberValues(text: string, withOne = false): number[] {
  const out = [...text.matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)].map((m) =>
    parseFloat(m[0].replace(/,/g, '')),
  );
  for (const m of text.matchAll(WORD_RE))
    if (withOne || m[1].toLowerCase() !== 'one')
      out.push(WORDS[m[1].toLowerCase()]);
  return out;
}

// "4 years", "four+ years", "2.3 full-time years", "several years".
const YEARS = new RegExp(
  `\\b(\\d+(?:\\.\\d+)?|${Object.keys(WORDS).join('|')}|several|many|multiple|a few)\\+?\\s+(?:full[- ]time\\s+)?years?\\b`,
  'gi',
);

export const cleanTitle = (t: string) =>
  t
    .replace(/\s*\(\s*/g, ' (')
    .replace(/\s*\)/g, ')')
    .replace(/\s+/g, ' ')
    .trim();
const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
export const paragraphsOf = (letter: string) =>
  letter
    .replace(/\r/g, '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

export interface QaInput {
  letter: string;
  title: string; // cleanTitle(jd.title)
  company: string;
  company_specific: string | null;
  used: PickedFact[]; // the facts the letter was written from
  facts: Fact[]; // all of the seeker's facts (skills proven anywhere in the CV)
  named?: boolean; // paragraph 3 names each fact (else the skill and the place it was done)
  posting?: string[]; // other words the letter quotes from the posting (role, requirement names)
}
export interface QaResult {
  passed: boolean;
  reasons: string[];
  word_count: number;
  paragraphs: number;
}

export function qaLetter({
  letter,
  title,
  company,
  company_specific,
  used,
  facts,
  posting = [],
  named = true,
}: QaInput): QaResult {
  const reasons: string[] = [];
  const paras = paragraphsOf(letter);
  const word_count = words(letter).length;
  const low = letter.toLowerCase();
  const factText = [...used.flatMap((u) => [u.value, u.date ?? ''])].join(' ');
  const cvText = facts
    .map((f) => `${f.value} ${f.proof_line}`)
    .join(' ')
    .toLowerCase();

  if (paras.length !== 3)
    reasons.push(`paragraphs: ${paras.length}, must be 3`);
  if (word_count > MAX_WORDS)
    reasons.push(`words: ${word_count}, max ${MAX_WORDS}`);
  for (const b of BANNED)
    if (low.includes(b)) reasons.push(`banned phrase: "${b}"`);
  for (const g of GENERIC)
    if (new RegExp(`\\b${g}\\b`, 'i').test(letter))
      reasons.push(`generic phrase: "${g}"`);
  const sup = letter.match(SUPPORT_INNOVATION);
  if (sup) reasons.push(`generic phrase: "${sup[0]}"`);
  const ph = letter.match(PLACEHOLDER);
  if (ph) reasons.push(`placeholder: "${ph[0]}"`);
  if (/^\s*(i am|i'm) writing\b/i.test(letter))
    reasons.push('first sentence starts with "I am writing"');

  // The role title and company are the posting's words, not claims: checked for, then left out of
  // the number and skill checks ("Full Stack Developer (Node.js + React)" names skills).
  if (!squash(paras[0] ?? '').includes(squash(title)))
    reasons.push(`first paragraph lacks the exact role title "${title}"`);
  if (!(paras[0] ?? '').toLowerCase().includes(company.toLowerCase()))
    reasons.push(`first paragraph lacks the company "${company}"`);
  if (!squash(paras[0] ?? '').startsWith(squash(`${P1_START} ${title}`)))
    reasons.push(`first paragraph does not open "${P1_START} ${title}"`);
  if (
    !(paras[2] ?? '').startsWith(P3_START) ||
    !/the same approach to/i.test(paras[2] ?? '')
  )
    reasons.push(
      `third paragraph does not follow "${P3_START} ... the same approach to ..."`,
    );
  let body = letter;
  for (const s of [title, company, ...posting].filter(Boolean))
    body = body.split(s).join(' ');
  for (const c of CLAIMS)
    if (new RegExp(`\\b${c}`, 'i').test(body) && !cvText.includes(c))
      reasons.push(`claim not in facts: "${c}"`);
  if (company_specific) {
    // One specific thing from the company line: P1 reuses at least one of its content words.
    const stop = new Set([
      ...stopwords,
      ...words(company.toLowerCase()),
      ...words(title.toLowerCase()),
    ]);
    const own = new WordTokenizer()
      .tokenize(company_specific.toLowerCase())
      .filter((w) => w.length > 4 && !stop.has(w));
    const p1 = (paras[0] ?? '').toLowerCase();
    if (own.length && !own.some((w) => p1.includes(w)))
      reasons.push('first paragraph names nothing from the company line');
  }

  // Numbers: only the facts' own numbers.
  const allowed = new Set(numberValues(factText, true));
  const bad = [...new Set(numberValues(body).filter((n) => !allowed.has(n)))];
  if (bad.length) reasons.push(`numbers not in facts: ${bad.join(', ')}`);
  // Years of experience: only when a fact states that many years.
  const yearsKey = (w: string) =>
    String(numberValues(w, true)[0] ?? w.toLowerCase());
  const factYears = new Set(
    [...factText.matchAll(YEARS)].map((m) => yearsKey(m[1])),
  );
  for (const m of body.matchAll(YEARS))
    if (!factYears.has(yearsKey(m[1])))
      reasons.push(`years claim not in facts: "${m[0]}"`);

  // Skills: every dictionary skill named must be the seeker's (directly or implied, CI/CD via GitHub Actions).
  const has = proven([
    ...facts.filter((f) => f.type === 'skill').map((f) => f.value),
    ...used.flatMap((u) => skillsIn(u.value)),
  ]);
  const foreign = skillsIn(body).filter((s) => !has.has(s));
  if (foreign.length)
    reasons.push(`skills not in facts: ${foreign.join(', ')}`);

  // P2 answers each requirement, with the fact's number when it has one; P3 asks for an interview.
  const p2 = paras[1] ?? '';
  if (!p2.startsWith(P2_START))
    reasons.push(`second paragraph does not open "${P2_START}"`);
  for (const u of used) {
    if (!p2.toLowerCase().includes(factPhrase(u.value).full.toLowerCase()))
      reasons.push(`second paragraph does not keep fact ${u.fact_id} verbatim`);
    const nums = numberValues(u.numbers.join(' '), true);
    if (nums.length && !numberValues(p2, true).some((n) => nums.includes(n)))
      reasons.push(`second paragraph drops the number of fact ${u.fact_id}`);
  }
  if (/software solutions/i.test(paras[2] ?? ''))
    reasons.push('third paragraph says "software solutions"');
  // Never widen a fact: in P1 and P2 a fact with a scope ("about 70% of the backend") is never
  // "built <Project>", and every sentence naming its project carries that scope. P3 names the facts
  // only ("the Acme Fleet backend"), the owner's exception: P2 carries the scope.
  const p12 = paras.slice(0, 2).join('\n');
  const p3Text = paras[2] ?? '';
  for (const u of used) {
    const { project, scope, name } = factPhrase(u.value);
    if (!project) continue;
    if (named && p3Text.split(name).join(' ').includes(project))
      reasons.push(
        `third paragraph names "${project}" outside the fact name "${name}"`,
      );
    if (!scope.length) continue;
    const esc = project.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\bbuilt\\s+(?:the\\s+)?${esc}\\b`, 'i').test(p12))
      reasons.push(
        `"built ${project}" widens fact ${u.fact_id} (${scope.join(', ')})`,
      );
    for (const sentence of p12.split(/(?<=[.!?])\s+/))
      if (
        sentence.includes(project) &&
        !scope.some((x) => sentence.includes(x))
      )
        reasons.push(
          `"${project}" without its scope (${scope.join(', ')}): "${sentence.slice(0, 80)}"`,
        );
  }
  if (!/\binterview\b/i.test(paras[2] ?? ''))
    reasons.push('third paragraph has no interview ask');
  // P3 names both facts: each by a word only that fact has ("dashboard", "backend").
  const tok = new WordTokenizer();
  const stop = new Set(stopwords);
  const termsOf = (t: string) =>
    new Set(
      tok.tokenize(t.toLowerCase()).filter((w) => w.length > 3 && !stop.has(w)),
    );
  const p3 = termsOf(paras[2] ?? '');
  used.forEach((u, i) => {
    const others = used.filter((_, j) => j !== i).map((o) => termsOf(o.value));
    const own = [...termsOf(u.value)].filter(
      (w) => !others.some((o) => o.has(w)),
    );
    if (named && !own.some((w) => p3.has(w)))
      reasons.push(`third paragraph does not name fact ${u.fact_id}`);
  });

  // No repetition (the owner's rule): the full facts live in P2 only.
  const [f1, f2] = used.map((u) => factPhrase(u.value));
  const p1Text = paras[0] ?? '';
  if (f1) {
    // P1: one short reference to fact 1. No number beyond it, no detail of fact 1 (its list,
    // "across 10 modules"), nothing only fact 2 says.
    const okNums = new Set(numberValues(`${f1.ref} ${title}`, true));
    const extra = numberValues(p1Text, true).filter((n) => !okNums.has(n));
    if (extra.length)
      reasons.push(`first paragraph repeats fact detail: ${extra.join(', ')}`);
    const known = termsOf(
      `${f1.ref} ${f1.project ?? ''} ${company_specific ?? ''} ${title} ${company} ${used[0].requirement}`,
    );
    const p1Terms = termsOf(p1Text);
    const detail = [...termsOf(f1.full)].filter(
      (w) => !known.has(w) && p1Terms.has(w),
    );
    if (detail.length)
      reasons.push(`first paragraph repeats fact detail: ${detail.join(', ')}`);
    const f2Only = f2
      ? [...termsOf(f2.full)].filter(
          (w) => !termsOf(f1.full).has(w) && !known.has(w) && p1Terms.has(w),
        )
      : [];
    if (f2Only.length)
      reasons.push(`first paragraph uses fact 2: ${f2Only.join(', ')}`);
  }
  // P3: fact names only: no number, no scope, no fact sentence; each fact's name present.
  let p3Rest = p3Text;
  for (const s of [title, ...posting]) p3Rest = p3Rest.split(s).join(' ');
  if (numberValues(p3Rest, true).length)
    reasons.push(
      `third paragraph repeats numbers: ${numberValues(p3Rest, true).join(', ')}`,
    );
  for (const f of [f1, f2].filter(Boolean)) {
    if (named && !p3Text.includes(f.name))
      reasons.push(`third paragraph lacks the fact name "${f.name}"`);
    for (const x of [...f.scope, f.ref, f.short])
      if (x && p3Text.toLowerCase().includes(x.toLowerCase()))
        reasons.push(`third paragraph repeats the fact: "${x}"`);
  }
  // "specifically ...": the facts' own skills, never the title's ("Node.js and React").
  const after = p3Text.split(/\bspecifically\b/i)[1] ?? '';
  const factSkills = new Set(used.flatMap((u) => skillsIn(u.value)));
  const titleSkills = skillsIn(title);
  for (const sk of skillsIn(after)) {
    if (titleSkills.includes(sk))
      reasons.push(`"specifically" repeats the title's skill ${sk}`);
    else if (!factSkills.has(sk))
      reasons.push(`"specifically" names ${sk}, not in the facts`);
  }

  return {
    passed: reasons.length === 0,
    reasons,
    word_count,
    paragraphs: paras.length,
  };
}
