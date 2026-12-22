import { PrismaService } from '../prisma/prisma.service';
import { groupOf, mixedGroup } from '../occupation/occupations';
import { skillName } from './skill-dictionary';

// What the jobs themselves say about skills, counted from the job index (Job.occupation + key_skills):
// - typical: the skills an occupation's postings ask for most ("Financial reporting" for an accountant): any that 30% ask
//   for, plus its 10 most asked-for that are not common, when at least 10% ask. A broad occupation words its skills many
//   ways, so none may reach 30% (supply chain managers, 22 Dec: top skill 26%). A seeker of that occupation is taken to
//   have half of one their CV leaves out.
// - common: the skills postings of most kinds of work ask for ("Communication", "Problem-solving"): they say little
//   about fit, so they weigh less.
// Keys are skillName()s. Counted in memory, refreshed every few hours; nothing is stored.

export interface SkillStats {
  common: Set<string>;
  typical: Map<string, Set<string>>;
}

type Row = { occupation: string | null; key_skills: string[] };

const TYPICAL_SHARE = 0.3; // asked for by at least this share of the occupation's postings
const TOP_TYPICAL = 10; // plus its most asked-for skills that are not common
const TOP_SHARE = 0.1; // each asked for by at least this share
const MIN_JOBS = 8; // fewer postings than this: the occupation's group speaks for it
const COMMON_SHARE = 0.05; // a skill "asked for" in a group: at least this share of its postings
const COMMON_GROUPS = 0.35; // common: asked for in at least this share of the groups
const MIN_GROUPS = 20; // fewer groups with enough postings than this: no common list (COMMODITY in fit-score.ts still holds)

/** The counts, from every job with a known occupation. Pure, for tests. */
export function countSkillStats(rows: Row[]): SkillStats {
  const by = new Map<string, { n: number; c: Map<string, number> }>();
  const add = (key: string, skills: Set<string>) => {
    const e = by.get(key) ?? { n: 0, c: new Map<string, number>() };
    e.n++;
    for (const s of skills) e.c.set(s, (e.c.get(s) ?? 0) + 1);
    by.set(key, e);
  };
  for (const r of rows) {
    if (!r.occupation) continue;
    const skills = new Set(r.key_skills.map(skillName).filter(Boolean));
    add(r.occupation, skills);
    const g = groupOf(r.occupation);
    if (g !== r.occupation && !mixedGroup(g)) add(`group:${g}`, skills);
  }
  // Spread over groups: own group rows, plus a group code's own rows when it has no finer ones.
  const groups = new Map<string, { n: number; c: Map<string, number> }>();
  for (const [key, e] of by) {
    const g = key.startsWith('group:') ? key.slice(6) : key;
    if (g !== groupOf(g) || mixedGroup(g)) continue;
    const have = groups.get(g);
    if (!have || e.n > have.n) groups.set(g, e);
  }
  const big = [...groups.values()].filter((e) => e.n >= 10);
  const spread = new Map<string, number>();
  for (const e of big)
    for (const [s, k] of e.c)
      if (k / e.n >= COMMON_SHARE) spread.set(s, (spread.get(s) ?? 0) + 1);
  const common = new Set(
    big.length >= MIN_GROUPS
      ? [...spread]
          .filter(([, k]) => k / big.length >= COMMON_GROUPS)
          .map(([s]) => s)
      : [],
  );
  const typicalOf = (e: { n: number; c: Map<string, number> }) => {
    const asked = [...e.c].sort((a, b) => b[1] - a[1]);
    return new Set([
      ...asked.filter(([, k]) => k / e.n >= TYPICAL_SHARE).map(([s]) => s),
      ...asked
        .filter(([s, k]) => !common.has(s) && k / e.n >= TOP_SHARE)
        .slice(0, TOP_TYPICAL)
        .map(([s]) => s),
    ]);
  };

  const typical = new Map<string, Set<string>>();
  for (const [key, e] of by)
    if (!key.startsWith('group:') && e.n >= MIN_JOBS)
      typical.set(key, typicalOf(e));
  // An occupation with few postings, or a group code itself: its group's typical skills.
  for (const [key, e] of by) {
    if (!key.startsWith('group:') || e.n < MIN_JOBS) continue;
    const g = key.slice(6);
    const t = typicalOf(e);
    if (!typical.has(g)) typical.set(g, t);
    for (const code of by.keys())
      if (
        !code.startsWith('group:') &&
        groupOf(code) === g &&
        !typical.has(code)
      )
        typical.set(code, t);
  }

  return { common, typical };
}

/** Typical skills of any of these occupations (a group code reads its group's). */
export const typicalOf = (stats: SkillStats, codes: string[]) =>
  new Set(codes.flatMap((c) => [...(stats.typical.get(c) ?? [])]));

const REFRESH_MS = 6 * 3_600_000;
let cached: { at: number; stats: Promise<SkillStats> } | null = null;

/** The counts over the job index, kept for a few hours. Empty (and tried again next time) when the read fails. */
export function skillStats(prisma: PrismaService): Promise<SkillStats> {
  if (cached && Date.now() - cached.at < REFRESH_MS) return cached.stats;
  const stats = (async () => {
    const rows: Row[] = [];
    let cursor: string | undefined;
    // Pages by id: the index holds tens of thousands of jobs; only two small fields are read.
    for (;;) {
      const page = await prisma.job.findMany({
        where: {
          // Strings above '' only: no null, unset or empty (the title names no job).
          occupation: { gt: '' },
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        select: { id: true, occupation: true, key_skills: true },
        orderBy: { id: 'asc' },
        take: 5000,
      });
      rows.push(
        ...page.map((j) => ({
          occupation: j.occupation,
          key_skills: j.key_skills ?? [],
        })),
      );
      if (page.length < 5000) break;
      cursor = page[page.length - 1].id;
    }
    return countSkillStats(rows);
  })().catch((): SkillStats => {
    cached = null;
    return { common: new Set(), typical: new Map() };
  });
  cached = { at: Date.now(), stats };
  return stats;
}
