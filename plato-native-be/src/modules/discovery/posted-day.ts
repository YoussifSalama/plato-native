import type { PrismaService } from '../prisma/prisma.service';

const DAY_MS = 86_400_000;

/**
 * Job.posted_day: the UTC day a job was posted (days since 1970), else the day Plato stored it. "Newest first"
 * sorts by it in the database, then by best fit inside one day (DiscoveryService.newestPage).
 * `posted` missing on a new row = stored today.
 */
export const postedDay = (posted?: Date | null, stored: Date = new Date()) =>
  Math.floor((posted ?? stored).getTime() / DAY_MS);

/** For an update: the posted day only when the source gave a date; otherwise the row keeps its own. */
export const postedDayIfDated = (posted?: Date | null) =>
  posted ? postedDay(posted) : undefined;

/**
 * Sets posted_day on every job where it is missing or no longer matches posted_at / created_at (rows written
 * before the field existed, or by a path that does not set it). Idempotent; returns how many rows changed.
 */
export async function syncPostedDays(prisma: PrismaService): Promise<number> {
  const day = {
    $toInt: {
      $floor: {
        $divide: [
          { $toLong: { $ifNull: ['$posted_at', '$created_at'] } },
          DAY_MS,
        ],
      },
    },
  };
  const r = (await prisma.$runCommandRaw({
    update: 'jobs',
    updates: [
      {
        q: { $expr: { $ne: ['$posted_day', day] } },
        u: [{ $set: { posted_day: day } }],
        multi: true,
      },
    ],
  })) as { nModified?: number };
  return r.nModified ?? 0;
}
