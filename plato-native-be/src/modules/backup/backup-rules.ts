const HOUR = 3_600_000;
export const BACKUPS = 'db-backups/';

/** At night (00:00 to 04:00 UTC) once a day; at any hour when the last one is over 30 hours old, or there is none. */
export function backupDue(last: Date | null, now: Date) {
  if (!last) return true;
  const age = now.getTime() - last.getTime();
  return age > 30 * HOUR || (age > 20 * HOUR && now.getUTCHours() < 4);
}

/**
 * Where a backup goes. The names come round again (day-01 to day-31, month-01 to month-12), so old ones are replaced
 * by new ones and nothing ever has to be deleted: 31 days back, and the first of each month for a year.
 */
export function backupKeys(now: Date) {
  const [, month, day] = now.toISOString().slice(0, 10).split('-');
  const keys = [`${BACKUPS}day-${day}.gz`];
  if (day === '01') keys.push(`${BACKUPS}month-${month}.gz`);
  return keys;
}
