import { Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SemanticService } from '../semantic/semantic.service';
import { normalizeCompany } from './company';
import { resolveCountry, cityOf } from './countries';

// The same job posted on several boards under other words ("Senior Backend Engineer (Node.js)"
// on LinkedIn, "Sr. Backend Developer – Node" on Bayt) shows once. Only jobs of one company in one
// country are ever compared, so two companies' similar jobs never merge. Plan: docs/rag/02-dedupe.md.
const logger = new Logger('SemanticDedupe');
const OWN_ATS = /(greenhouse|lever|ashbyhq|workable)\./i;
export const dedupeMinSim = () => Number(process.env.DEDUPE_MIN_SIM ?? 0.92);

type Row = {
  id: string;
  job_id: string;
  saved: boolean;
  job: {
    title: string;
    company: string;
    location: string | null;
    remote_type: string;
    url: string;
    apply_url: string | null;
    description: string | null;
    applications: { status: string }[];
  };
};

// Which copy stays: the one the seeker acted on, then the company's own ATS, then the fuller posting.
const keep = (r: Row) =>
  (r.job.applications.length ? 4_000_000 : 0) +
  (r.saved ? 2_000_000 : 0) +
  (OWN_ATS.test(r.job.apply_url || r.job.url) ? 1_000_000 : 0) +
  (r.job.description?.length ?? 0);

const place = (j: Row['job']) =>
  [
    (j.location && resolveCountry(j.location)) ||
      (j.remote_type === 'REMOTE'
        ? 'remote'
        : (j.location ?? '').toLowerCase()),
    cityOf(j.location) ?? '',
  ].join('/');

// Same role: the title words (level and work-mode words aside) mostly overlap. "Frontend Engineer" and
// "Backend Engineer" at one company read alike in embeddings (shared boilerplate) but are two jobs.
const ROLE_NOISE =
  /\b(senior|sr|junior|jr|lead|principal|staff|mid|level|remote|hybrid|onsite|on|site|full|part|time|contract|i{1,3}|iv|the|a|an|of|and|for|in|at|to)\b/g;
const roleWords = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(ROLE_NOISE, ' ')
      .split(/\s+/)
      .filter(Boolean),
  );
export function sameRole(a: string, b: string) {
  const x = roleWords(a);
  const y = roleWords(b);
  const both = [...x].filter((w) => y.has(w)).length;
  const either = new Set([...x, ...y]).size;
  return either > 0 && both / either >= 0.6;
}

/** Marks the run's repeated jobs `duplicate_of` the copy kept, off the shortlist. Never throws. */
export async function dedupeRun(
  prisma: PrismaService,
  semantic: SemanticService | undefined,
  jobSeekerId: string,
  runId: string,
) {
  if (!semantic?.enabled) return 0;
  try {
    const rows = (await prisma.jobSeekerJobMatch.findMany({
      where: { job_seeker_id: jobSeekerId, discovery_run_ids: { has: runId } },
      select: {
        id: true,
        job_id: true,
        saved: true,
        job: {
          select: {
            title: true,
            company: true,
            location: true,
            remote_type: true,
            url: true,
            apply_url: true,
            description: true,
            applications: {
              where: { job_seeker_id: jobSeekerId },
              select: { status: true },
            },
          },
        },
      },
    })) as Row[];
    // This run decides afresh which copies are repeats.
    await prisma.jobSeekerJobMatch.updateMany({
      where: { job_seeker_id: jobSeekerId, discovery_run_ids: { has: runId } },
      data: { duplicate_of: null },
    });
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const k = `${normalizeCompany(r.job.company).key}|${place(r.job)}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    let marked = 0;
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const pairs = await semantic.pairs(
        group.map((r) => r.job_id),
        dedupeMinSim(),
      );
      if (!pairs.length) continue;
      // Union-find: A≈B and B≈C put A, B and C in one cluster.
      const root = new Map(group.map((r) => [r.job_id, r.job_id]));
      const find = (x: string): string =>
        root.get(x) === x ? x : find(root.get(x)!);
      const title = new Map(group.map((r) => [r.job_id, r.job.title]));
      for (const { a, b } of pairs)
        if (sameRole(title.get(a) ?? '', title.get(b) ?? ''))
          root.set(find(a), find(b));
      const clusters = new Map<string, Row[]>();
      for (const r of group) {
        const c = find(r.job_id);
        clusters.set(c, [...(clusters.get(c) ?? []), r]);
      }
      for (const cluster of clusters.values()) {
        if (cluster.length < 2) continue;
        const [kept, ...rest] = cluster.sort((x, y) => keep(y) - keep(x));
        // A copy the seeker applied to or saved is never hidden behind another.
        const repeats = rest.filter(
          (r) => !r.job.applications.length && !r.saved,
        );
        await prisma.jobSeekerJobMatch.updateMany({
          where: { id: { in: repeats.map((r) => r.id) } },
          data: { duplicate_of: kept.job_id, shortlisted: false },
        });
        marked += repeats.length;
      }
    }
    if (marked) logger.log(`run ${runId}: ${marked} repeated job(s) merged`);
    return marked;
  } catch (e) {
    logger.warn(`run ${runId}: dedupe skipped (${(e as Error).message})`);
    return 0;
  }
}
