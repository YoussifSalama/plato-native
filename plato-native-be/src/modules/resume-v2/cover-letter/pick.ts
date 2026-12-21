import { JdAnalysis } from '../jd-analyzer';
import { matchJd } from '../match';
import { proven, skillsIn } from '../terms';
import { Fact, numbersIn } from '../truth-extractor';
import { sayable } from './phrase';

// The Cover Letter Engine's fact choice, in code (0 AI): the top 2 JD requirements the CV proves, each
// answered by one experience fact that names that skill or a skill that proves it. OR groups and
// implied skills come from match.ts / terms.ts: Node.js meets "Python OR Node", GitHub Actions meets CI/CD.

export interface PickedFact {
  fact_id: string;
  value: string; // the CV bullet, as written
  date: string | null;
  requirement: string; // what it answers, named by the skill the seeker has ("Node.js", not "Python or Node.js")
  requirement_line: string | null; // the posting line
  numbers: string[]; // numbersIn(value)
  company: string | null;
  topic: string | null; // the skill it shows, for paragraph 3: the one asked for, else its first
}

/** The top `take` requirements the CV proves (must first, then nice), each with its best experience fact. */
export function pickFacts(
  facts: Fact[],
  jd: JdAnalysis,
  take = 2,
  // Fewer requirements proven than asked: the CV's strongest other facts stand in, answering none by name.
  fill = false,
): PickedFact[] {
  const { requirements } = matchJd(jd, facts, []);
  const has = proven(
    facts.filter((f) => f.type === 'skill').map((f) => f.value),
  );
  const jdSkills = new Set(
    [...jd.must_have, ...jd.nice_to_have]
      .flatMap((r) => r.any_of)
      .concat(jd.top_keywords),
  );
  const lineOf = (any_of: string[]) =>
    [...jd.must_have, ...jd.nice_to_have].find((r) =>
      r.any_of.some((s) => any_of.includes(s)),
    )?.line ?? null;

  const bullets = facts
    .filter((f) => f.type === 'experience' && sayable(f.value))
    .map((f, order) => {
      const named = skillsIn(f.value);
      const proves = proven(named); // what this bullet proves, implied skills included
      return {
        f,
        order, // CV order: newest job first
        named: new Set(named),
        proves,
        numbers: numbersIn(f.value),
        relevance: [...proves.keys()].filter((k) => jdSkills.has(k)).length, // JD skills it shows
      };
    });

  const picked: PickedFact[] = [];
  for (const need of ['must', 'nice'] as const)
    for (const r of requirements) {
      if (picked.length >= take) return picked;
      if (r.need !== need || r.status !== 'match') continue; // a gap is never answered
      const met = r.any_of.filter((s) => has.has(s)); // the members the seeker proves
      const best = bullets
        .filter(
          (b) =>
            !picked.some((p) => p.fact_id === b.f.fact_id) &&
            met.some((s) => b.proves.has(s)),
        )
        .sort(
          (a, b) =>
            Number(b.numbers.length > 0) - Number(a.numbers.length > 0) || // a bullet with a number first
            b.relevance - a.relevance || // then the one showing more of the JD
            Number(met.some((s) => b.named.has(s))) -
              Number(met.some((s) => a.named.has(s))) || // named, not implied
            a.order - b.order, // then the newer one
        )[0];
      if (!best) continue;
      picked.push({
        fact_id: best.f.fact_id,
        value: best.f.value,
        company: best.f.company,
        topic:
          [...best.named].find((s) =>
            [...proven([s]).keys()].some((k) => met.includes(k)),
          ) ?? null,
        date: best.f.date,
        requirement: met.join(' / '),
        requirement_line: lineOf(r.any_of),
        numbers: best.numbers,
      });
    }
  if (fill)
    for (const b of [...bullets].sort(
      (a, b) =>
        b.relevance - a.relevance ||
        Number(b.numbers.length > 0) - Number(a.numbers.length > 0) ||
        a.order - b.order,
    )) {
      if (picked.length >= take) break;
      if (picked.some((p) => p.fact_id === b.f.fact_id)) continue;
      picked.push({
        fact_id: b.f.fact_id,
        value: b.f.value,
        company: b.f.company,
        topic: [...b.named][0] ?? null,
        date: b.f.date,
        requirement: '',
        requirement_line: null,
        numbers: b.numbers,
      });
    }
  return picked;
}
