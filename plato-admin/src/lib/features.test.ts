import { describe, expect, it } from 'vitest';
import { byModule, featureLabel, moduleOf, shownFeatures } from './features';

describe('shownFeatures', () => {
  it('drops the old Apify rows and keeps the rest in order', () => {
    const rows = [
      { feature: 'discovery.rerank', costUsd: 1 },
      { feature: 'discovery.apify', costUsd: 9 },
      { feature: 'discovery.ingest', costUsd: 2 },
    ];
    expect(shownFeatures(rows).map((r) => r.feature)).toEqual(['discovery.rerank', 'discovery.ingest']);
  });
});

it('groups the money by part of Plato, and counts the Fantastic plan once', () => {
  const row = (feature: string, costUsd: number) => ({ feature, costUsd, events: 1 });
  const rows = [row('discovery.titles', 1), row('semantic.query', 1), row('extension.v3.turn', 5), row('career.chat', 0.5), row('discovery.apify', 9), row('brand.new', 0.1)];
  const fantastic = { costUsd: 8, events: 2 };
  expect(byModule(rows, fantastic).map((m) => [m.module, m.costUsd])).toEqual([
    ['Job index (background)', 8],
    ['Apply: extension', 5],
    ['Job search', 2],
    ['Career (closed)', 0.5],
    ['Other', 0.1],
  ]);
  expect(byModule([row('discovery.ingest', 8)], fantastic)[0].costUsd).toBe(8);
  expect(moduleOf('apply.doctor')).toBe('Apply: server');
  expect(featureLabel('brand.new')).toBe('brand.new');
});
