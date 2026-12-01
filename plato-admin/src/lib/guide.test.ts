import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERAL_GUIDE, GUIDES, guideFor } from './guide';

// Every page the router serves inside the signed-in shell must have its own guide.
const routerSource = readFileSync(new URL('../router.tsx', import.meta.url), 'utf8');
const OUTSIDE_SHELL = new Set(['/login', '/signup', '/recover', '*']);
const paths = [...routerSource.matchAll(/path: '([^']+)'/g)].map((m) => m[1]).filter((p) => !OUTSIDE_SHELL.has(p));

describe('page guide', () => {
  it('reads the router', () => expect(paths.length).toBeGreaterThan(10));

  it.each(paths)('route "%s" has a guide', (path) => {
    // nested routes are written relative to their parent (":provider" under "usage"), so match the end
    const pattern = GUIDES.find((g) => g.pattern === `/${path}` || g.pattern.endsWith(`/${path}`));
    expect(pattern, `no guide for ${path}`).toBeDefined();
  });

  it('matches real paths, fixed segments before parameters', () => {
    expect(guideFor('/').title).toMatch(/Dashboard/);
    expect(guideFor('/users/rate-limits').title).toMatch(/Rate limits/);
    expect(guideFor('/users/6b0f32b97425f3c7ea8f2939').title).toBe('صفحة مستخدم');
    expect(guideFor('/usage/searches').title).toMatch(/Searches/);
    expect(guideFor('/usage/apify').title).toMatch(/Apify/);
    expect(guideFor('/logs/extension/abc').title).toMatch(/لشخص واحد/);
    expect(guideFor('/nothing-here')).toBe(GENERAL_GUIDE);
  });

  it('every guide has a summary and something under each heading', () => {
    for (const { guide } of GUIDES) {
      expect(guide.summary.length).toBeGreaterThan(10);
      for (const s of guide.sections) expect(s.points.length).toBeGreaterThan(0);
    }
  });
});
