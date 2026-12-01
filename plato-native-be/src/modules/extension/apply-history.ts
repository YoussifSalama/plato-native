import { PrismaService } from '../prisma/prisma.service';

export type ApplyOutcome = 'applied' | 'failed' | 'cancelled' | 'in_progress';

const OUTCOME: Record<string, ApplyOutcome> = {
  SUBMITTED_CONFIRMED: 'applied',
  SUBMITTED_ATTESTED: 'applied',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  SKIPPED: 'cancelled',
};
const APP_OUTCOME: Record<string, ApplyOutcome> = {
  SUBMITTED: 'applied',
  FAILED: 'failed',
  EXPIRED: 'failed',
  SKIPPED: 'cancelled',
};

/**
 * Per job: how many rounds (batch items) it was in and how the last one ended, the same on the website's results
 * and the extension's Find jobs (owner, 1 Dec). The application row decides "applied" (it is the record of a send);
 * a round still open is in_progress.
 */
export function outcomeOf(
  items: { state: string }[],
  appStatus: string | null | undefined,
): { tries: number; outcome: ApplyOutcome | null } {
  if (appStatus === 'SUBMITTED')
    return { tries: Math.max(1, items.length), outcome: 'applied' };
  const last = items[items.length - 1];
  const outcome = last
    ? (OUTCOME[last.state] ?? 'in_progress')
    : appStatus
      ? (APP_OUTCOME[appStatus] ?? 'in_progress')
      : null;
  return { tries: items.length || (appStatus ? 1 : 0), outcome };
}

export async function applyHistory(
  prisma: PrismaService,
  jobSeekerId: string,
  jobIds: string[],
) {
  const ids = [...new Set(jobIds)];
  if (!ids.length) return new Map<string, ReturnType<typeof outcomeOf>>();
  const [items, apps] = await Promise.all([
    prisma.applyBatchItem.findMany({
      where: { job_seeker_id: jobSeekerId, job_id: { in: ids } },
      select: { job_id: true, state: true },
      orderBy: { created_at: 'asc' },
    }),
    prisma.jobApplication.findMany({
      where: { job_seeker_id: jobSeekerId, job_id: { in: ids } },
      select: { job_id: true, status: true },
    }),
  ]);
  return new Map(
    ids.map((id) => [
      id,
      outcomeOf(
        items.filter((i) => i.job_id === id),
        apps.find((a) => a.job_id === id)?.status,
      ),
    ]),
  );
}
