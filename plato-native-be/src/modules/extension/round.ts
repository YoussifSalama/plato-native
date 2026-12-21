import type { PrismaService } from '../prisma/prisma.service';
import { heldBy } from './stage';

const ROUND_MS = 24 * 3600_000;
const OVER = [
  'SUBMITTED_CONFIRMED',
  'SUBMITTED_ATTESTED',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
  'VERIFY', // waits for the seeker's word, possibly for weeks: it does not keep an old round on screen
] as const;

/**
 * The round on screen: every batch that still has work in it, seen as one ("Applying to 30 jobs"), so adding five
 * jobs to a running round never hides the first twenty-five. With nothing left to do: the newest batch, finished.
 * Batches more than a day older than the newest working one are not part of it.
 */
export async function currentRound(prisma: PrismaService, jobSeekerId: string) {
  const open = await prisma.applyBatchItem.findMany({
    where: { job_seeker_id: jobSeekerId, state: { notIn: [...OVER] } },
    select: { batch_id: true },
  });
  const ids = [...new Set(open.map((i) => i.batch_id))];
  const found = await prisma.applyBatch.findMany({
    where: {
      job_seeker_id: jobSeekerId,
      ...(ids.length && { id: { in: ids } }),
    },
    orderBy: { created_at: 'desc' },
    take: ids.length || 1,
  });
  const newest = found[0]?.created_at.getTime() ?? 0;
  const batches = found.filter(
    (b) => newest - b.created_at.getTime() < ROUND_MS,
  );
  const items = batches.length
    ? await prisma.applyBatchItem.findMany({
        where: {
          job_seeker_id: jobSeekerId,
          batch_id: { in: batches.map((b) => b.id) },
          state: { not: 'CANCELLED' },
        },
        orderBy: { created_at: 'asc' },
      })
    : [];
  return { batches, items, running: ids.length > 0 };
}

/** The jobs whose tailored CV the seeker approved. */
export async function approvedJobs(
  prisma: PrismaService,
  jobSeekerId: string,
  jobIds: string[],
): Promise<Set<string>> {
  if (!jobIds.length) return new Set();
  const rows =
    (await prisma.careerResume?.findMany({
      where: {
        job_seeker_id: jobSeekerId,
        job_id: { in: jobIds },
        approved: true,
      },
      select: { job_id: true },
    })) ?? [];
  return new Set(rows.flatMap((r) => (r.job_id ? [r.job_id] : [])));
}

/** item id -> why it may not start yet (stage.ts heldBy), for the items given. */
export async function holds(
  prisma: PrismaService,
  jobSeekerId: string,
  items: {
    id: string;
    batch_id: string;
    job_id: string;
    state: string;
    resume_choice?: string | null;
    resume_state?: string | null;
  }[],
  batches: { id: string; hold?: boolean | null }[],
): Promise<Map<string, 'tailoring' | 'review'>> {
  const byId = new Map(batches.map((b) => [b.id, b]));
  const asked = items.filter(
    (i) => i.state === 'PENDING' && byId.get(i.batch_id)?.hold,
  );
  const ok = await approvedJobs(
    prisma,
    jobSeekerId,
    asked.map((i) => i.job_id),
  );
  const out = new Map<string, 'tailoring' | 'review'>();
  for (const i of items) {
    const why = heldBy(i, byId.get(i.batch_id), ok.has(i.job_id));
    if (why) out.set(i.id, why);
  }
  return out;
}
