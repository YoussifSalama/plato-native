import { describe, expect, it } from 'vitest';
import { shownFeatures } from './features';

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
