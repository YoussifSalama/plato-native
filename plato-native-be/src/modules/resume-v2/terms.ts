import { AsyncLocalStorage } from 'node:async_hooks';
import { PorterStemmer } from 'natural/lib/natural/stemmers';
import dataset from './skills-dataset.json';
// The skills dictionary (no AI): one entry per skill, its spellings, its CV group, and the broader terms
// it proves ("GitHub Actions" proves CI/CD). The Truth Extractor finds skills in a CV with it, the JD
// Analyzer finds them in a posting with it, and matching compares canonical names, never raw text.
// The data lives in skills-dataset.json. No list covers every profession, so each run adds its own terms
// (withTerms): the skills this posting names (posting-terms.ts) and the ones this CV and profile list.

export type Group = 'Languages' | 'Frameworks' | 'Tools' | 'Cloud' | 'Skills';
interface Skill {
  name: string; // how the CV shows it
  spell?: string[]; // other spellings (matched case-insensitively, whole words)
  group: Group;
  implies?: string[]; // names of broader skills it proves
  cs?: boolean; // also an everyday word ("react", "express", "go"): match its capitalised spellings only
}

const DICT: Skill[] = (dataset as { skills: Skill[] }).skills;

const BY_NAME = new Map(DICT.map((s) => [s.name.toLowerCase(), s]));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// Matched as written, but a skill in any profession.
const OFFICE = new Set(['Excel']);
// In the dictionary, but no sign that a CV or a posting is a technical one.
const ANYWHERE = new Set([
  'PowerPoint',
  'SEO',
  'Agile',
  'Stripe',
  'AI integration',
]);
// Longest spelling first, so "React Native" wins over "React" and "CI/CD tools" over "CI/CD".
const SPELLINGS = DICT.flatMap((s) =>
  [s.name, ...(s.spell ?? [])].map((sp) => ({ sp, name: s.name, cs: !!s.cs })),
)
  .sort((a, b) => b.sp.length - a.sp.length)
  .map(({ sp, name, cs }) => ({
    name,
    everyday: cs && !OFFICE.has(name),
    // Everyday words and short all-caps spellings ("TS", "GPT") match as written; the rest ignore case.
    re: new RegExp(
      `(?<![\\w.#+])${esc(sp)}(?![\\w#+]|\\.[a-z])`,
      cs || (sp.length <= 3 && sp === sp.toUpperCase()) ? 'g' : 'gi',
    ),
  }));

// ---------- the terms of one run (any profession) ----------

interface Term {
  name: string;
  key: string[]; // its words, normalised: "Bank reconciliations" -> bank, reconcili
  upper: boolean; // a short all-caps term ("IFRS", "AR"): matched as written
}
const run = new AsyncLocalStorage<{ terms: Term[]; tech: boolean }>();
const singular = (w: string) =>
  w.length > 3 && !/(ss|us|is)$/.test(w)
    ? w.replace(/ies$/, 'y').replace(/s$/, '')
    : w;
// A phrase matches by its stems ("financial reports" = "financial reporting"). One word matches only itself or its
// plural: a stem alone would read "12 accounts" as Accounting and "the market" as Marketing.
const norm = (w: string, phrase: boolean) =>
  phrase ? PorterStemmer.stem(w.toLowerCase()) : singular(w.toLowerCase());
const WORD = /[\p{L}\p{N}][\p{L}\p{N}+#'’]*/gu;
const wordsOf = (s: string) =>
  [...s.matchAll(WORD)].map((m) => ({
    raw: m[0],
    at: m.index,
    end: m.index + m[0].length,
  }));
const isUpper = (s: string) => s.length <= 5 && /^[A-Z][A-Z0-9]+$/.test(s);

/**
 * Runs `fn` with these skills known on top of the dictionary; the first spelling of a skill names it. `text` is what
 * the run reads: unless it is technical, everyday words that are also tools ("American Express", "go-to-market")
 * are not skills.
 */
export function withTerms<T>(names: string[], text: string, fn: () => T): T {
  const clear = new Set(
    inDictionary(text)
      .map((h) => h.name)
      .filter((n) => !BY_NAME.get(n.toLowerCase())?.cs && !ANYWHERE.has(n)),
  );
  const tech = clear.size >= 2;
  const seen = new Set<string>();
  const terms: Term[] = [];
  for (const raw of names) {
    const name = raw.replace(/\s+/g, ' ').trim();
    const ws = wordsOf(name);
    // The dictionary already knows it, with its spellings and what it proves.
    if (!ws.length || inDictionary(name, tech).length) continue;
    const key = ws.map((w) => norm(w.raw, ws.length > 1));
    if (seen.has(key.join(' '))) continue;
    seen.add(key.join(' '));
    terms.push({
      name: name[0].toUpperCase() + name.slice(1),
      key,
      upper: isUpper(name),
    });
  }
  terms.sort((a, b) => b.key.length - a.key.length);
  return run.run({ terms, tech }, fn);
}

const termOf = (name: string) =>
  run.getStore()?.terms.find((t) => t.name === name) ?? null;
// "administering" and "administration" stem apart by a letter or two: a long shared start is the same word.
const same = (a: string, b: string | undefined) =>
  !!b &&
  (a === b ||
    (Math.min(a.length, b.length) >= 6 &&
      (a.startsWith(b) || b.startsWith(a))));
const within = (small: string[], big: string[]) =>
  big.some((_, i) => small.every((k, j) => same(k, big[i + j])));

type Hit = { at: number; end: number; name: string };
function termsIn(line: string): Hit[] {
  const terms = run.getStore()?.terms;
  if (!terms?.length) return [];
  const ws = wordsOf(line);
  const stems = ws.map((w) => norm(w.raw, true));
  const plain = ws.map((w) => norm(w.raw, false));
  const hits: Hit[] = [];
  for (const t of terms) {
    const of = t.key.length > 1 ? stems : plain;
    for (let i = 0; i + t.key.length <= ws.length; i++) {
      const phrase = t.key.length > 1;
      const as = (key: string[]) =>
        key.every((k, j) => (phrase ? same(k, of[i + j]) : k === of[i + j]));
      // Two words also match turned round: "planned lessons" is lesson planning.
      if (!as(t.key) && !(t.key.length === 2 && as([t.key[1], t.key[0]])))
        continue;
      const last = ws[i + t.key.length - 1];
      if (t.upper && !ws[i].raw.startsWith(t.name)) continue;
      // One phrase, not two: "sales, reporting" does not name "sales reporting".
      if (/[,;:()|•]|\.\s/.test(line.slice(ws[i].at, last.end))) continue;
      hits.push({ at: ws[i].at, end: last.end, name: t.name });
    }
  }
  return hits;
}

function inDictionary(
  line: string,
  tech = run.getStore()?.tech ?? true,
): Hit[] {
  const hits: Hit[] = [];
  for (const { name, re, everyday } of SPELLINGS) {
    if (everyday && !tech) continue;
    re.lastIndex = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      const at = m.index;
      const end = at + m[0].length;
      // A longer spelling already took these characters ("React Native" over "React").
      if (!hits.some((h) => at < h.end && end > h.at))
        hits.push({ at, end, name });
    }
  }
  return hits;
}

/** The skills a line names, as canonical names, in order of first appearance. */
export function skillsIn(line: string): string[] {
  const hits = inDictionary(line);
  for (const t of termsIn(line))
    if (!hits.some((h) => t.at < h.end && t.end > h.at)) hits.push(t);
  return [...new Set(hits.sort((a, b) => a.at - b.at).map((h) => h.name))];
}

/** The dictionary name for any spelling ("Postgres" -> "PostgreSQL"), or null when unknown. */
export function skillName(term: string): string | null {
  const direct = BY_NAME.get(term.toLowerCase());
  if (direct) return direct.name;
  const [found] = skillsIn(term);
  return found ?? null;
}

// A term proves the shorter terms inside it: "Bank reconciliations" shows "Reconciliation".
function impliedBy(name: string): string[] {
  const known = BY_NAME.get(name.toLowerCase());
  if (known) return known.implies ?? [];
  const t = termOf(name);
  if (!t) return [];
  const plain = wordsOf(t.name).map((w) => norm(w.raw, false));
  return (run.getStore()?.terms ?? [])
    .filter(
      (x) =>
        x.key.length < t.key.length &&
        within(x.key, x.key.length > 1 ? t.key : plain),
    )
    .map((x) => x.name);
}

/** What a set of skills proves: the skills, plus what each implies (GitHub Actions -> CI/CD). */
export function proven(skills: string[]): Map<string, string> {
  // proven name -> the seeker's skill that proves it
  const out = new Map<string, string>(skills.map((s) => [s, s])); // a skill the CV names proves itself
  for (const s of skills)
    for (const i of impliedBy(s)) if (!out.has(i)) out.set(i, s);
  return out;
}

export const groupOf = (name: string): Group =>
  BY_NAME.get(name.toLowerCase())?.group ?? 'Skills';
