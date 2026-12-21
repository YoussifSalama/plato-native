import type { Prisma } from '@prisma/client';

/**
 * A CV the previous writer made (before 21 Dec 2026) that nobody approved or edited: it is written again by the
 * resume-v2 engine, as a new version, instead of being reused.
 */
export const fromOldWriter = (row: {
  approved: boolean;
  edited: boolean;
  strategy: Prisma.JsonValue;
}) =>
  !row.approved &&
  !row.edited &&
  !(
    (row.strategy as { checks?: { detail?: string }[] } | null)?.checks ?? []
  ).some((c) => c.detail === 'resume-v2');
