import { expect, it } from 'vitest';
import { groupsFor, isUnder, NAV } from './nav';

const names = (pages: string[], isSuper = false) => groupsFor({ pages, isSuper }).map((g) => [g.label, g.items.map((i) => i.to)]);

it('the super admin gets six entries that hold every page', () => {
  const groups = groupsFor({ pages: ['admin'], isSuper: true });
  expect(groups.map((g) => g.label)).toEqual(['Dashboard', 'Users', 'Billing', 'Costs', 'System', 'Team']);
  expect(groups.flatMap((g) => g.items)).toEqual(NAV);
});

it('a role sees only its own tabs, and a lone page under its own name', () => {
  expect(names(['logs', 'plans', 'credits'])).toEqual([
    ['Billing', ['/payments', '/credits', '/plans']],
    ['Logs', ['/logs']],
  ]);
  expect(names([])).toEqual([]);
});

it('a page under another one belongs to it; home only to itself', () => {
  expect(isUnder('/users/123', '/users')).toBe(true);
  expect(isUnder('/usersx', '/users')).toBe(false);
  expect(isUnder('/users', '/')).toBe(false);
});
