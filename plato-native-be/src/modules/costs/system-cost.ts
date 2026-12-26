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
  meta: unknown;
};
const metaOf = (m: unknown) =>
  (m && typeof m === 'object' && !Array.isArray(m) ? m : {}) as Record<
    string,
    unknown
  >;
const costOf = (r: CostRow) => r.cost_usd ?? 0;

/** Per feature: how many events and what one costs on average. */
export function byFeature(rows: CostRow[], features: string[]) {
  return features.map((feature) => {
    const m = measure(rows.filter((r) => r.feature === feature).map(costOf));
    return { feature, n: m.n, avgUsd: m.avgUsd, totalUsd: m.totalUsd };
  });
}

/**
 * Per feature from summed groups (usage_daily rollup): events and average cost. A feature with no
 * events is listed with avgUsd null, never $0.
 */
export function byFeatureSums(
  sums: Map<string, { costUsd: number; events: number }>,
  features: string[],
) {
  return features.map((feature) => {
    const g = sums.get(feature);
    return {
      feature,
      n: g?.events ?? 0,
      avgUsd: g?.events ? r6(g.costUsd / g.events) : null,
      totalUsd: r6(g?.costUsd ?? 0),
    };
  });
}

/**
 * The sum of the steps that have data, and which steps had none (so one step with no rows in
 * the range leaves the others' sum, flagged, instead of a blank).
 */
export function sumOfSteps(
  lines: { feature: string; avgUsd: number | null }[],
) {
  const missing = lines.filter((l) => l.avgUsd === null).map((l) => l.feature);
  return {
    usd:
      missing.length === lines.length
        ? null
        : r6(lines.reduce((s, l) => s + (l.avgUsd ?? 0), 0)),
    missing,
  };
}

const isScripted = (r: CostRow) => metaOf(r.meta).scripted === true;

/**
 * Extension applications: one line per application (the turns' meta.item), its cost and its
 * Claude steps. Scripted steps (the server replayed a known form, no Claude call, cost 0) are
 * counted apart and never as Claude steps.
 */
export function byApplication(rows: CostRow[], sent: Set<string>) {
  const items = new Map<
    string,
    { usd: number; turns: number; scripted: number }
  >();
  for (const r of rows) {
    const item = metaOf(r.meta).item;
    if (typeof item !== 'string') continue;
    const a = items.get(item) ?? { usd: 0, turns: 0, scripted: 0 };
    a.usd += costOf(r);
    if (isScripted(r)) a.scripted++;
    else a.turns++;
    items.set(item, a);
  }
  const all = [...items.entries()];
  const steps = measure(all.map(([, a]) => a.turns));
  const scripted = measure(all.map(([, a]) => a.scripted));
  const total = all.reduce((s, [, a]) => s + a.usd, 0);
  const sentCount = all.filter(([id]) => sent.has(id)).length;
  return {
    perApplication: measure(all.map(([, a]) => a.usd)),
    // Claude steps only
    stepsPerApplication: {
      n: steps.n,
      avg: steps.avgUsd,
      p90: steps.p90Usd,
      max: steps.maxUsd,
    },
    scriptedStepsPerApplication: { avg: scripted.avgUsd, max: scripted.maxUsd },
    sent: sentCount,
    // every attempt's cost carried by the ones that were sent
    perSentUsd: sentCount ? r6(total / sentCount) : null,
  };
}

/**
 * A full application, per application sent: the Claude form steps plus every other part it uses
 * (reading the CV for applications, the answer check, the tailored CV, the cover letter), each
 * part's total in the range over the applications sent in it, so failed attempts are carried by
 * the sent ones. Parts that are not tied to one item (CV reading, answer check, tailored CV,
 * cover letter) are spread this way too.
 */
export function fullApplication(
  parts: { feature: string; totalUsd: number; n: number }[],
  sent: number,
) {
  const lines = parts.map((p) => ({
    feature: p.feature,
    n: p.n,
    totalUsd: r6(p.totalUsd),
    perSentUsd: sent ? r6(p.totalUsd / sent) : null,
  }));
  return {
    sent,
    parts: lines,
    perSentUsd: sent
      ? r6(parts.reduce((s, p) => s + p.totalUsd, 0) / sent)
      : null,
  };
}
