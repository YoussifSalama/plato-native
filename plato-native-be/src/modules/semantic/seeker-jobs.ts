import { PrismaService } from '../prisma/prisma.service';
import { SemanticService } from './semantic.service';

/**
 * The seeker's own jobs (every match Plato found for them, with its application status)
 * closest in meaning to what they ask for: "the fintech ones", "jobs like my last role".
 * With the vector store off, a plain title search.
 */
export async function findSeekerJobs(
  prisma: PrismaService,
  semantic: SemanticService | undefined,
  seekerId: string,
  query: string,
  limit = 10,
) {
  const matches = await prisma.jobSeekerJobMatch.findMany({
    where: { job_seeker_id: seekerId, hidden: false },
    select: {
      job_id: true,
      job: {
        select: {
          id: true,
          title: true,
          company: true,
          description: true,
          location: true,
          url: true,
          applications: {
            where: { job_seeker_id: seekerId },
            select: { status: true },
          },
        },
      },
    },
    orderBy: { discovered_at: 'desc' },
    take: 3000,
  });
  let ranked: { id: string; sim?: number }[];
  if (semantic?.enabled) {
    await semantic.ensureJobs(matches.map((m) => m.job));
    const sims = await semantic.similarity(
      query,
      matches.map((m) => m.job_id),
    );
    ranked = [...sims]
      .map(([id, sim]) => ({ id, sim }))
      .sort((a, b) => b.sim - a.sim);
  } else {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    ranked = matches
      .filter((m) => words.some((w) => m.job.title.toLowerCase().includes(w)))
      .map((m) => ({ id: m.job_id }));
  }
  const byId = new Map(matches.map((m) => [m.job_id, m.job]));
  return {
    by: semantic?.enabled ? 'meaning' : 'title words',
    jobs: ranked.slice(0, limit).flatMap(({ id, sim }) => {
      const j = byId.get(id);
      if (!j) return [];
      return [
        {
          id: j.id,
          title: j.title,
          company: j.company,
          location: j.location,
          url: j.url,
          application: j.applications[0]?.status ?? null,
          ...(sim !== undefined && { closeness: Math.round(sim * 100) / 100 }),
        },
      ];
    }),
  };
}
