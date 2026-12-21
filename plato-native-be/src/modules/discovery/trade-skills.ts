// Which of a seeker's skills are particular to their work, told from the jobs themselves: "Payroll" is asked for in
// accounting jobs far more often than elsewhere, "Communication" everywhere alike. No list of skills to keep, and it
// holds for every profession.

// A skill counts when the seeker's own occupations ask for it at least this many times more than the whole index,
// and hold at least this part of the jobs that ask for it.
const TIMES_MORE = 4;
const TRADE_PART = 0.2;
// Asked for by fewer jobs of the trade than this, a skill says nothing.
const MIN_JOBS = 3;
// One such skill is enough only when most jobs asking for it are of the trade ("Food Preparation" for a chef: 88%);
// else a job needs two of them ("Food Safety", 43%, is as much the factory's; "Customer Service", 27%, everyone's).
const CORE_PART = 0.5;

const key = (s: string) => s.trim().toLowerCase();

/** The jobs outside the trade that ask for the seeker's trade skills, each with those skills as the seeker wrote them. */
export function tradeSkills(
  own: string[],
  jobs: { id: string; skills: string[]; inTrade: boolean }[],
  size: { all: number; inTrade: number },
): Map<string, string[]> {
  const mine = new Map(own.map((s) => [key(s), s]));
  const seen = new Map<string, { all: number; inTrade: number }>();
  const asked = jobs.map((j) => {
    const skills = [...new Set(j.skills.map(key))].filter((s) => mine.has(s));
    for (const s of skills) {
      const n = seen.get(s) ?? { all: 0, inTrade: 0 };
      n.all++;
      if (j.inTrade) n.inTrade++;
      seen.set(s, n);
    }
    return { ...j, skills };
  });
  const trade = new Set<string>();
  const core = new Set<string>();
  for (const [s, n] of seen) {
    if (n.inTrade < MIN_JOBS || !size.inTrade || !size.all) continue;
    const part = n.inTrade / n.all;
    if (part < TRADE_PART || part / (size.inTrade / size.all) < TIMES_MORE)
      continue;
    trade.add(s);
    if (part >= CORE_PART) core.add(s);
  }
  const out = new Map<string, string[]>();
  for (const j of asked) {
    if (j.inTrade) continue;
    const hits = j.skills.filter((s) => trade.has(s));
    if (hits.length > 1 || hits.some((s) => core.has(s)))
      out.set(
        j.id,
        hits.map((s) => mine.get(s)!),
      );
  }
  return out;
}
