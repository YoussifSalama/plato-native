import { CreditCard, LayoutDashboard, Receipt, ServerCog, Shield, Users, type LucideIcon } from 'lucide-react';

export type NavItem = { to: string; label: string; page: string };
export type NavGroup = { label: string; icon: LucideIcon; items: NavItem[] };

/** The sidebar: one entry per group; its pages are tabs on top of each other. `page` is the permission key from API_CONTRACT.md. */
export const GROUPS: NavGroup[] = [
  { label: 'Dashboard', icon: LayoutDashboard, items: [{ to: '/', label: 'Dashboard', page: 'dashboard' }] },
  {
    label: 'Users',
    icon: Users,
    items: [
      { to: '/users', label: 'Users', page: 'users' },
      { to: '/applications', label: 'Applications', page: 'users' },
    ],
  },
  {
    label: 'Billing',
    icon: CreditCard,
    items: [
      { to: '/payments', label: 'Payments', page: 'credits' },
      { to: '/credits', label: 'Credits', page: 'credits' },
      { to: '/plans', label: 'Plans', page: 'plans' },
    ],
  },
  {
    label: 'Costs',
    icon: Receipt,
    items: [
      { to: '/usage', label: 'Usage & cost', page: 'usage' },
      { to: '/costs', label: 'System cost', page: 'costs' },
      { to: '/ai-bills', label: 'AI bills', page: 'costs' },
    ],
  },
  {
    label: 'System',
    icon: ServerCog,
    items: [
      { to: '/health', label: 'System health', page: 'health' },
      { to: '/logs', label: 'Logs', page: 'logs' },
      { to: '/fantastic', label: 'Fantastic Jobs', page: 'admin' },
      { to: '/rate-limits', label: 'Rate limits', page: 'admin' },
    ],
  },
  { label: 'Team', icon: Shield, items: [{ to: '/team', label: 'Team', page: 'admin' }] },
];
/** Every page, in the same order. */
export const NAV: NavItem[] = GROUPS.flatMap((g) => g.items);

export const canSee = (pages: string[] | undefined, isSuper: boolean | undefined, page: string) =>
  page === 'admin' ? !!isSuper && !!pages?.includes('admin') : !!isSuper || !!pages?.includes(page);

/** The groups this admin can open, each with only their pages. A group left with one page goes by that page's name. */
export const groupsFor = (me: { pages: string[]; isSuper: boolean } | null | undefined): NavGroup[] =>
  GROUPS.map((g) => ({ ...g, items: g.items.filter((n) => canSee(me?.pages, me?.isSuper, n.page)) }))
    .filter((g) => g.items.length)
    .map((g) => (g.items.length === 1 ? { ...g, label: g.items[0].label } : g));

/** Is this path the page itself or something under it (/users/123)? */
export const isUnder = (pathname: string, to: string) => pathname === to || (to !== '/' && pathname.startsWith(`${to}/`));
