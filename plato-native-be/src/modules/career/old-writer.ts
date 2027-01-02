import type { Prisma } from '@prisma/client';

// What each of today's engines (RESUME_ENGINE) signs its CV with.
const ENGINES = ['resume-v2', 'cv-template', 'template2'];

/**
 * A CV the previous writer made (before 21 Dec 2026) that nobody approved or edited: it is written again by the
 * engine in use, as a new version, instead of being reused.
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
  ).some((c) => ENGINES.includes(c.detail ?? ''));
