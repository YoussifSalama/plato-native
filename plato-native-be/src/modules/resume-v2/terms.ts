import dataset from './skills-dataset.json';
// The skills dictionary (no AI): one entry per skill, its spellings, its CV group, and the broader terms
// it proves ("GitHub Actions" proves CI/CD). The Truth Extractor finds skills in a CV with it, the JD
// Analyzer finds them in a posting with it, and matching compares canonical names, never raw text.
// The data lives in skills-dataset.json; add a skill there when a posting names one it misses (unknown
// words still reach the JD's TF-IDF keywords, they just can't be matched to a CV skill).

export type Group = 'Languages' | 'Frameworks' | 'Tools' | 'Cloud';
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
// Longest spelling first, so "React Native" wins over "React" and "CI/CD tools" over "CI/CD".
const SPELLINGS = DICT.flatMap((s) =>
  [s.name, ...(s.spell ?? [])].map((sp) => ({ sp, name: s.name, cs: !!s.cs })),
)
  .sort((a, b) => b.sp.length - a.sp.length)
  .map(({ sp, name, cs }) => ({
    name,
    // Everyday words and short all-caps spellings ("TS", "GPT") match as written; the rest ignore case.
    re: new RegExp(
      `(?<![\\w.#+])${esc(sp)}(?![\\w#+]|\\.[a-z])`,
      cs || (sp.length <= 3 && sp === sp.toUpperCase()) ? 'g' : 'gi',
    ),
  }));

/** The skills a line names, as dictionary names, in order of first appearance. */
export function skillsIn(line: string): string[] {
  const hits: { at: number; end: number; name: string }[] = [];
  for (const { name, re } of SPELLINGS) {
    re.lastIndex = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      const at = m.index;
      const end = at + m[0].length;
      // A longer spelling already took these characters ("React Native" over "React").
      if (!hits.some((h) => at < h.end && end > h.at))
        hits.push({ at, end, name });
    }
  }
  return [...new Set(hits.sort((a, b) => a.at - b.at).map((h) => h.name))];
}

/** The dictionary name for any spelling ("Postgres" -> "PostgreSQL"), or null when unknown. */
export function skillName(term: string): string | null {
  const direct = BY_NAME.get(term.toLowerCase());
  if (direct) return direct.name;
  const [found] = skillsIn(term);
  return found ?? null;
}

/** What a set of skills proves: the skills, plus what each implies (GitHub Actions -> CI/CD). */
export function proven(skills: string[]): Map<string, string> {
  // proven name -> the seeker's skill that proves it
  const out = new Map<string, string>(skills.map((s) => [s, s])); // a skill the CV names proves itself
  for (const s of skills)
    for (const i of BY_NAME.get(s.toLowerCase())?.implies ?? [])
      if (!out.has(i)) out.set(i, s);
  return out;
}

export const groupOf = (name: string): Group =>
  BY_NAME.get(name.toLowerCase())?.group ?? 'Tools';
