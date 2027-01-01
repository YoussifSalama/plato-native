import {
  byApplication,
  byFeature,
  byFeatureSums,
  type CostRow,
  fullApplication,
  measure,
  sumOfSteps,
} from './system-cost';

const row = (p: Partial<CostRow>): CostRow => ({
  feature: 'x',
  model: null,
  cost_usd: null,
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

it('scripted steps (no Claude call) are not Claude steps', () => {
  const rows = [
    row({ cost_usd: 0.05, meta: { item: 'i1' } }),
    row({ cost_usd: 0, meta: { item: 'i1', scripted: true } }),
    row({ cost_usd: 0, meta: { item: 'i1', scripted: true } }),
  ];
  const r = byApplication(rows, new Set(['i1']));
  expect(r.stepsPerApplication).toMatchObject({ n: 1, avg: 1, max: 1 });
  expect(r.scriptedStepsPerApplication).toMatchObject({ avg: 2 });
  expect(r.perSentUsd).toBe(0.05);
});

it('a full application: every part over the applications sent', () => {
  const r = fullApplication(
    [
      { feature: 'extension.v3.turn', totalUsd: 1, n: 40 },
      { feature: 'extension.v3.cv', totalUsd: 0.1, n: 2 },
      { feature: 'resume_v2.cv_rephrase', totalUsd: 0.02, n: 6 },
    ],
    2,
  );
  expect(r.perSentUsd).toBe(0.56);
  expect(r.parts[1]).toMatchObject({ perSentUsd: 0.05 });
  expect(fullApplication([], 0).perSentUsd).toBeNull();
  // the template CV engine counts too (RESUME_ENGINE=template)
  const template = { feature: 'cv_template.write', totalUsd: 0.5, n: 2 };
  expect(fullApplication([template], 2).perSentUsd).toBe(0.25);
});

it('signup is the steps with data, naming the ones without (not blank)', () => {
  const lines = byFeatureSums(
    new Map([['onboarding.extract', { costUsd: 0.04, events: 2 }]]),
    ['onboarding.extract', 'onboarding.preferences'],
  );
  expect(sumOfSteps(lines)).toEqual({
    usd: 0.02,
    missing: ['onboarding.preferences'],
  });
  expect(sumOfSteps([{ feature: 'x', avgUsd: null }]).usd).toBeNull();
});
