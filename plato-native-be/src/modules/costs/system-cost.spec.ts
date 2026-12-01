import {
  apifySources,
  byActor,
  byApplication,
  byFeature,
  type CostRow,
  measure,
} from './system-cost';

const row = (p: Partial<CostRow>): CostRow => ({
  feature: 'x',
  model: null,
  cost_usd: null,
  apify_usd: 0,
  meta: null,
  ...p,
});

it('measures average, median, 90th percentile and max; empty = nulls, never $0', () => {
  expect(measure([1, 2, 3, 4, 10])).toEqual({
    n: 5,
    avgUsd: 4,
    p50Usd: 3,
    p90Usd: 10,
    maxUsd: 10,
    totalUsd: 20,
  });
  expect(measure([])).toMatchObject({ n: 0, avgUsd: null, maxUsd: null });
});

it('groups Apify calls by actor: per call and per 1,000 jobs', () => {
  const rows = [
    row({ model: 'a', apify_usd: 0.025, meta: { results: 25 } }),
    row({ model: 'a', apify_usd: 0.015, meta: { results: 15 } }),
    row({ model: 'b', apify_usd: 0.01, meta: { results: 0 } }),
  ];
  expect(byActor(rows)).toEqual([
    {
      actor: 'a',
      calls: 2,
      jobs: 40,
      usd: 0.04,
      perCallUsd: 0.02,
      per1000JobsUsd: 1,
    },
    {
      actor: 'b',
      calls: 1,
      jobs: 0,
      usd: 0.01,
      perCallUsd: 0.01,
      per1000JobsUsd: null,
    },
  ]);
  expect(
    apifySources([
      row({ meta: { cost_source: 'apify' } }),
      row({ meta: { cost_source: 'price-table' } }),
      row({}),
    ]),
  ).toEqual({ fromBill: 1, fromTable: 1, other: 1 });
});

it('per application: its turns summed; failed attempts are carried by the sent ones', () => {
  const rows = [
    row({ cost_usd: 0.03, meta: { item: 'i1' } }),
    row({ cost_usd: 0.03, meta: { item: 'i1' } }),
    row({ cost_usd: 0.1, meta: { item: 'i2' } }),
  ];
  const r = byApplication(rows, new Set(['i1']));
  expect(r.perApplication).toMatchObject({ n: 2, avgUsd: 0.08, maxUsd: 0.1 });
  expect(r.stepsPerApplication).toMatchObject({ n: 2, avg: 1.5, max: 2 });
  expect(r).toMatchObject({ sent: 1, perSentUsd: 0.16 });
});

it('per feature: count and average cost', () => {
  expect(
    byFeature(
      [
        row({ feature: 'f', cost_usd: 0.01 }),
        row({ feature: 'f', cost_usd: 0.03 }),
      ],
      ['f', 'g'],
    ),
  ).toEqual([
    { feature: 'f', n: 2, avgUsd: 0.02, totalUsd: 0.04 },
    { feature: 'g', n: 0, avgUsd: null, totalUsd: 0 },
  ]);
});
