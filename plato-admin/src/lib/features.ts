// Feature rows kept in the history but never listed: Apify was removed (owner, Dec 2026); its old
// rows stay in the data and in the totals, only the "By feature" lists leave them out.
const HIDDEN = new Set(['discovery.apify']);

export const shownFeatures = <T extends { feature: string }>(rows: T[]) => rows.filter((r) => !HIDDEN.has(r.feature));
