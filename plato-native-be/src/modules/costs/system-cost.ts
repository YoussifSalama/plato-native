// The admin System cost page's numbers, worked out from usage rows. Pure: the service loads the
// rows, this groups them, so the arithmetic is tested without a database.
// Plan: docs/pricing/03-system-cost-page.md

export type Measured = {
  n: number; // events (or searches / applications) it is measured from
  avgUsd: number | null;
  p50Usd: number | null;
  p90Usd: number | null;
  maxUsd: number | null;
  totalUsd: number;
};

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const pick = (sorted: number[], p: number) =>
  sorted[
    Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  ];

/** Average, median, 90th percentile and max of a list of costs; nulls when it is empty. */
export function measure(costs: number[]): Measured {
  const v = [...costs].sort((a, b) => a - b);
  const total = v.reduce((s, x) => s + x, 0);
  return {
    n: v.length,
    avgUsd: v.length ? r6(total / v.length) : null,
    p50Usd: v.length ? r6(pick(v, 0.5)) : null,
    p90Usd: v.length ? r6(pick(v, 0.9)) : null,
    maxUsd: v.length ? r6(v[v.length - 1]) : null,
    totalUsd: r6(total),
  };
}

export type CostRow = {
  feature: string;
  model: string | null;
  cost_usd: number | null;
  apify_usd: number;
  meta: unknown;
};
const metaOf = (m: unknown) =>
  (m && typeof m === 'object' && !Array.isArray(m) ? m : {}) as Record<
    string,
    unknown
  >;
const costOf = (r: CostRow) => r.cost_usd ?? r.apify_usd ?? 0;

/** Per feature: how many events and what one costs on average. */
export function byFeature(rows: CostRow[], features: string[]) {
  return features.map((feature) => {
    const m = measure(rows.filter((r) => r.feature === feature).map(costOf));
    return { feature, n: m.n, avgUsd: m.avgUsd, totalUsd: m.totalUsd };
  });
}

/** Apify calls grouped by actor: calls, jobs, dollars, per call and per 1,000 jobs. */
export function byActor(rows: CostRow[]) {
  const out = new Map<string, { calls: number; jobs: number; usd: number }>();
  for (const r of rows) {
    if (!r.model) continue;
    const a = out.get(r.model) ?? { calls: 0, jobs: 0, usd: 0 };
    const results = metaOf(r.meta).results;
    a.calls++;
    a.jobs += typeof results === 'number' ? results : 0;
    a.usd += r.apify_usd ?? 0;
    out.set(r.model, a);
  }
  return [...out.entries()]
    .map(([actor, a]) => ({
      actor,
      calls: a.calls,
      jobs: a.jobs,
      usd: r6(a.usd),
      perCallUsd: r6(a.usd / a.calls),
      per1000JobsUsd: a.jobs ? r6((a.usd / a.jobs) * 1000) : null,
    }))
    .sort((x, y) => y.usd - x.usd);
}

/** How sure the Apify figures are: rows read from Apify's bill vs rebuilt from the price table. */
export function apifySources(rows: CostRow[]) {
  const c = { fromBill: 0, fromTable: 0, other: 0 };
  for (const r of rows) {
    const s = metaOf(r.meta).cost_source;
    if (s === 'apify') c.fromBill++;
    else if (s === 'price-table') c.fromTable++;
    else c.other++;
  }
  return c;
}

/** Extension applications: one line per application (the turns' meta.item), cost and Claude steps. */
export function byApplication(rows: CostRow[], sent: Set<string>) {
  const items = new Map<string, { usd: number; turns: number }>();
  for (const r of rows) {
    const item = metaOf(r.meta).item;
    if (typeof item !== 'string') continue;
    const a = items.get(item) ?? { usd: 0, turns: 0 };
    a.usd += costOf(r);
    a.turns++;
    items.set(item, a);
  }
  const all = [...items.entries()];
  const steps = measure(all.map(([, a]) => a.turns));
  const total = all.reduce((s, [, a]) => s + a.usd, 0);
  const sentCount = all.filter(([id]) => sent.has(id)).length;
  return {
    perApplication: measure(all.map(([, a]) => a.usd)),
    stepsPerApplication: {
      n: steps.n,
      avg: steps.avgUsd,
      p90: steps.p90Usd,
      max: steps.maxUsd,
    },
    sent: sentCount,
    // every attempt's cost carried by the ones that were sent
    perSentUsd: sentCount ? r6(total / sentCount) : null,
  };
}
