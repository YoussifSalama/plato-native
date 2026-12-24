// Why jobs picked for a round were left out, by name, for the toast and the log.
const SKIP_WHY: Record<string, string> = {
  closed: 'taken down by the company',
  applied: 'already sent',
  duplicate: 'Plato is already on it',
  no_provider: "with no web page Plato can open",
  provider_blocked: "on a site Plato can't fill yet",
  tokens: 'not covered by your Plato tokens',
  unknown_job: 'no longer in Plato',
};
export function skippedText(rejected: { job_id: string; reason: string }[], known: Record<string, { title: string } | undefined>) {
  const groups = new Map<string, string[]>();
  for (const r of rejected) {
    const why = SKIP_WHY[r.reason] ?? 'not available';
    groups.set(why, [...(groups.get(why) ?? []), known[r.job_id]?.title ?? 'a job']);
  }
  const parts = [...groups].map(([why, titles]) => `${titles.length} ${why} (${titles.slice(0, 2).join(', ')}${titles.length > 2 ? '…' : ''})`);
  return `${rejected.length} skipped: ${parts.join('; ')}.`;
}
