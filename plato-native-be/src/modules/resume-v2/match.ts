import { JdAnalysis } from './jd-analyzer';
import { proven } from './terms';
import { Fact, Job } from './truth-extractor';

// JD x facts, in code: which requirements the CV proves (with the line that proves it), which are gaps,
// and where each keyword is in the CV. An OR group is met by any one of its skills; a skill proves
// what it implies (GitHub Actions -> CI/CD).

export interface Proof {
  skill: string; // the seeker's skill that proves it
  via: string | null; // "GitHub Actions" when CI/CD is proven through it
  fact_id: string;
  proof_line: string;
  company: string | null;
}
export interface ReqResult {
  need: 'must' | 'nice';
  any_of: string[];
  status: 'match' | 'gap';
  proof: Proof | null;
}
export interface KeywordRow {
  keyword: string;
  found: boolean;
  where: string | null;
}
export interface MatchResult {
  requirements: ReqResult[];
  keywords: KeywordRow[];
  gaps: { skill: string; need: 'must' | 'nice' }[];
}

export function matchJd(
  jd: JdAnalysis,
  facts: Fact[],
  jobs: Job[],
): MatchResult {
  const skillFacts = facts.filter((f) => f.type === 'skill');
  const has = proven(skillFacts.map((f) => f.value)); // proven name -> seeker skill
  const factOf = (skill: string) => skillFacts.find((f) => f.value === skill)!;
  const proofOf = (name: string): Proof | null => {
    const by = has.get(name);
    if (!by) return null;
    const f = factOf(by);
    return {
      skill: by,
      via: by === name ? null : by,
      fact_id: f.fact_id,
      proof_line: f.proof_line,
      company: f.company,
    };
  };
  // A requirement's alternatives: its own OR list plus any OR group a member belongs to.
  const alternatives = (any_of: string[]) => [
    ...new Set([
      ...any_of,
      ...jd.or_groups.filter((g) => g.some((s) => any_of.includes(s))).flat(),
    ]),
  ];

  const requirements: ReqResult[] = [];
  const done = new Set<string>();
  const check = (need: 'must' | 'nice', any_of: string[]) => {
    const alts = alternatives(any_of);
    const key = [...alts].sort().join('|');
    if (done.has(key)) return;
    done.add(key);
    const hit = alts.map(proofOf).find(Boolean) ?? null;
    requirements.push({
      need,
      any_of: alts,
      status: hit ? 'match' : 'gap',
      proof: hit,
    });
  };
  jd.must_have.forEach((r) => check('must', r.any_of));
  jd.nice_to_have.forEach((r) => check('nice', r.any_of));

  // A skill in an OR group that another member met is not a gap ("Python OR Node" with Node).
  const met = new Set(
    requirements.filter((r) => r.status === 'match').flatMap((r) => r.any_of),
  );
  const gaps = requirements
    .filter((r) => r.status === 'gap')
    .flatMap((r) =>
      r.any_of
        .filter((s) => !met.has(s))
        .map((skill) => ({ skill, need: r.need })),
    );

  const where = (p: Proof) =>
    `${p.company ?? 'Skills'}${p.via ? ` (via ${p.via})` : ''}: "${p.proof_line.slice(0, 90)}"`;
  const keywords = jd.top_keywords.map((k): KeywordRow => {
    if (k === jd.role) {
      const job = jobs.find((j) =>
        j.title.toLowerCase().includes(k.toLowerCase()),
      );
      return {
        keyword: k,
        found: !!job,
        where: job ? `Job title: ${job.title}, ${job.company}` : null,
      };
    }
    const p = proofOf(k);
    if (p) return { keyword: k, found: true, where: where(p) };
    // "Python" in "Python OR Node.js": met by the other member.
    const alt = jd.or_groups
      .find((g) => g.includes(k))
      ?.map(proofOf)
      .find(Boolean);
    if (alt)
      return {
        keyword: k,
        found: true,
        where: `OR group, met by ${alt.skill}: "${alt.proof_line.slice(0, 70)}"`,
      };
    const f = facts.find(
      (x) =>
        x.type === 'experience' &&
        x.proof_line.toLowerCase().includes(k.toLowerCase()),
    );
    return {
      keyword: k,
      found: !!f,
      where: f ? `${f.company ?? 'CV'}: "${f.proof_line.slice(0, 90)}"` : null,
    };
  });

  return { requirements, keywords, gaps };
}
