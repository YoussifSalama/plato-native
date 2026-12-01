import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERAL_TOUR, TOURS, tourFor } from './guide';

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Every page the router serves inside the signed-in shell must have its own tour.
const OUTSIDE_SHELL = new Set(['/login', '/signup', '/recover', '*']);
const paths = [...src('router.tsx').matchAll(/path: '([^']+)'/g)].map((m) => m[1]).filter((p) => !OUTSIDE_SHELL.has(p));

// The files that render each route (page, its layout, the shared parts it shows).
const FILES: Record<string, string[]> = {
  '/': ['pages/Dashboard.tsx', 'components/DateRange.tsx'],
  '/usage': ['pages/usage/UsageLayout.tsx', 'pages/usage/UsageOverview.tsx', 'components/DateRange.tsx'],
  '/usage/searches': ['pages/usage/UsageLayout.tsx', 'pages/usage/UsageSearches.tsx', 'components/SearchesTable.tsx', 'components/ExportButton.tsx', 'components/DateRange.tsx'],
  '/usage/:provider': ['pages/usage/UsageLayout.tsx', 'pages/usage/UsageProvider.tsx', 'components/DateRange.tsx'],
  '/plans': ['pages/Plans.tsx', 'components/DateRange.tsx'],
  '/platforms': ['pages/Platforms.tsx'],
  '/costs': ['pages/SystemCost.tsx', 'components/DateRange.tsx'],
  '/ai-bills': ['pages/AiBills.tsx', 'components/DateRange.tsx'],
  '/credits': ['pages/Credits.tsx', 'components/DateRange.tsx'],
  '/users/rate-limits': ['pages/users/RateLimits.tsx'],
  '/users/:id': ['pages/users/UserDetail.tsx', 'components/UserCredits.tsx', 'pages/users/UserEngagement.tsx', 'components/DateRange.tsx'],
  '/users': ['pages/users/UsersList.tsx'],
  '/logs/extension/:userId': ['pages/logs/LogsLayout.tsx', 'pages/logs/ExtensionUserLogs.tsx', 'pages/logs/ExtensionLogs.tsx'],
  '/logs/extension': ['pages/logs/LogsLayout.tsx', 'pages/logs/ExtensionLogs.tsx', 'components/DateRange.tsx'],
  '/logs': ['pages/logs/LogsLayout.tsx', 'pages/logs/PlatformLogs.tsx', 'components/DateRange.tsx'],
  '/team': ['pages/Team.tsx', 'pages/AuditLog.tsx', 'components/ExportButton.tsx'],
};

describe('page tour', () => {
  it('reads the router', () => expect(paths.length).toBeGreaterThan(10));

  it.each(paths)('route "%s" has a tour', (path) => {
    // nested routes are written relative to their parent (":provider" under "usage"), so match the end
    const tour = TOURS.find((t) => t.pattern === `/${path}` || t.pattern.endsWith(`/${path}`));
    expect(tour, `no tour for ${path}`).toBeDefined();
  });

  it.each(TOURS.map((t) => [t.pattern, t] as const))('every step of "%s" points at an element its page marks', (pattern, { tour }) => {
    const files = FILES[pattern];
    expect(files, `list the files for ${pattern}`).toBeDefined();
    const code = files.map(src).join('\n');
    expect(tour.steps.length).toBeGreaterThan(2);
    for (const s of tour.steps) {
      const marked = new RegExp(`(?:data-guide|guide|guideRow)(?:=|: )["']${s.target}["']`).test(code);
      expect(marked, `${pattern}: nothing marks data-guide="${s.target}"`).toBe(true);
      expect(s.title.length).toBeGreaterThan(1);
      expect(s.text.length).toBeGreaterThan(10);
    }
  });

  it('matches real paths, fixed segments before parameters', () => {
    expect(tourFor('/').title).toBe('Dashboard');
    expect(tourFor('/users/rate-limits').title).toBe('Rate limits');
    expect(tourFor('/users/6b0f32b97425f3c7ea8f2939').title).toBe('One user');
    expect(tourFor('/usage/searches').title).toBe('Searches');
    expect(tourFor('/usage/apify').title).toBe('One provider');
    expect(tourFor('/logs/extension/abc').title).toMatch(/One user/);
    expect(tourFor('/nothing-here')).toBe(GENERAL_TOUR);
  });

  it('warns about the platforms whose list price is not what Apify bills', () => {
    const text = tourFor('/platforms').steps.map((s) => s.text).join(' ');
    for (const p of ['Google Jobs', 'Glassdoor', 'Jobillico', 'NoDesk']) expect(text).toContain(p);
  });
});
