// Plato tokens: one unit for everything a seeker spends. A service costs what it
// really costs us, converted at one rate, so a gpt-4o call costs more tokens than
// the same text on gpt-4.1-nano, and a Glassdoor result more than a Talent one.
// The margin lives in the plan prices, not here.

/** One Plato token = this many US dollars of our cost (1,000 tokens = $1). */
export const USD_PER_TOKEN = Number(process.env.CREDITS_USD_PER_TOKEN ?? 0.001);

// Monthly tokens per plan. Starting points from MEASURED_COSTS.md (Pro $19 with
// about $7 of cost, Max $59 with about $25): the plan price is where the margin is.
// Starting values only: PlansService writes each one to the plans collection once (a key with
// no row), and from then on the admin panel's row is what counts.
type Card = { description?: string; badge?: string };

/** How a plan is paid. Its tokens come every month either way. */
export const EVERY = {
  month: { months: 1, words: 'one month', per: 'a month' },
  quarter: { months: 3, words: '3 months', per: 'for 3 months' },
  year: { months: 12, words: 'one year', per: 'a year' },
} as const;
export type Every = keyof typeof EVERY;
export const everyOf = (x: unknown): Every =>
  x === 'quarter' || x === 'year' ? x : 'month';
export const DEFAULT_PLANS: Record<
  string,
  {
    label: string;
    monthly: number;
    priceUsd: number;
    priceQuarterUsd?: number;
  } & Card
> = {
  free: {
    label: 'Free',
    monthly: Number(process.env.CREDITS_FREE_MONTHLY ?? 1000),
    priceUsd: 0,
    description: 'Try Plato and apply now and then.',
  },
  starter: {
    label: 'Starter',
    monthly: 3000,
    priceUsd: 9,
    priceQuarterUsd: 24,
    description: 'For a few good applications a month.',
  },
  pro: {
    label: 'Pro',
    monthly: Number(process.env.CREDITS_PRO_MONTHLY ?? 7000),
    priceUsd: Number(process.env.CREDITS_PRO_PRICE_USD ?? 19),
    priceQuarterUsd: 48,
    description: 'For an active job search.',
    badge: 'Most popular',
  },
  max: {
    label: 'Max',
    monthly: Number(process.env.CREDITS_MAX_MONTHLY ?? 25000),
    priceUsd: Number(process.env.CREDITS_MAX_PRICE_USD ?? 59),
    priceQuarterUsd: 147,
    description: 'For searching full time, every day.',
  },
};

// One-time packs of extra tokens. They cost more per token than a plan (a plan is
// the better deal for steady use) and never expire.
export const DEFAULT_TOPUPS: Record<
  string,
  { label: string; tokens: number; priceUsd: number }
> = {
  small: {
    label: 'Small',
    tokens: 1000,
    priceUsd: Number(process.env.CREDITS_TOPUP_SMALL_USD ?? 5),
  },
  medium: {
    label: 'Medium',
    tokens: 3000,
    priceUsd: Number(process.env.CREDITS_TOPUP_MEDIUM_USD ?? 12),
  },
  large: {
    label: 'Large',
    tokens: 10000,
    priceUsd: Number(process.env.CREDITS_TOPUP_LARGE_USD ?? 35),
  },
};

export type PlanInfo = {
  label: string;
  monthly: number;
  priceUsd: number;
  /** the whole price of 3 months / a year paid at once; null = not sold that way */
  priceQuarterUsd: number | null;
  priceYearUsd: number | null;
  active: boolean;
  description: string | null;
  badge: string | null;
};
export type TopupInfo = {
  label: string;
  tokens: number;
  priceUsd: number;
  active: boolean;
};
export type PlanRow = {
  key: string;
  kind: string;
  label: string;
  tokens: number;
  price_usd: number;
  price_quarter_usd?: number | null;
  price_year_usd?: number | null;
  active: boolean;
  description?: string | null;
  badge?: string | null;
};

// The live catalog: the defaults with the plans collection laid over them.
// PlansService loads it at boot and after every admin write; until then (and in
// unit tests) it is the defaults. Free can never be switched off or priced.
let catalog = buildCatalog([]);

export function buildCatalog(rows: PlanRow[]) {
  const plans: Record<string, PlanInfo> = {};
  const topups: Record<string, TopupInfo> = {};
  for (const [k, p] of Object.entries(DEFAULT_PLANS))
    plans[k] = {
      ...p,
      priceQuarterUsd: p.priceQuarterUsd ?? null,
      priceYearUsd: null,
      description: p.description ?? null,
      badge: p.badge ?? null,
      active: true,
    };
  for (const [k, t] of Object.entries(DEFAULT_TOPUPS))
    topups[k] = { ...t, active: true };
  for (const r of rows)
    if (r.kind === 'topup')
      topups[r.key] = {
        label: r.label,
        tokens: r.tokens,
        priceUsd: r.price_usd,
        active: r.active,
      };
    else
      plans[r.key] = {
        label: r.label,
        monthly: r.tokens,
        priceUsd: r.price_usd,
        priceQuarterUsd: r.price_quarter_usd || null,
        priceYearUsd: r.price_year_usd || null,
        active: r.active,
        description: r.description?.trim() || null,
        badge: r.badge?.trim() || null,
      };
  plans.free = {
    ...plans.free,
    priceUsd: 0,
    priceQuarterUsd: null,
    priceYearUsd: null,
    active: true,
  };
  return { plans, topups };
}

export function setCatalog(rows: PlanRow[]) {
  catalog = buildCatalog(rows);
}

/** Every plan, active or not (accounts on a switched-off plan keep it). */
export const allPlans = () => catalog.plans;
export const allTopups = () => catalog.topups;
/** What is on sale. */
export const activePlans = () =>
  Object.fromEntries(Object.entries(catalog.plans).filter(([, p]) => p.active));
export const activeTopups = () =>
  Object.fromEntries(
    Object.entries(catalog.topups).filter(([, t]) => t.active),
  );
export const planOf = (plan: string) =>
  catalog.plans[plan] ?? catalog.plans.free;
/** What one payment for the plan is, paid this often; null when it is not sold that way. */
export const priceOf = (p: PlanInfo, every: Every): number | null =>
  every === 'quarter'
    ? p.priceQuarterUsd
    : every === 'year'
      ? p.priceYearUsd
      : p.priceUsd;
/** What a plan brings in per month, for someone who pays this often. */
export const monthlyUsd = (plan: string, every?: string | null) => {
  const p = planOf(plan);
  const e = everyOf(every);
  return (priceOf(p, e) ?? p.priceUsd * EVERY[e].months) / EVERY[e].months;
};
export const topupOf = (pack: string): TopupInfo | undefined =>
  catalog.topups[pack];

// A voice interview runs browser <-> OpenAI, so the server never sees its tokens
// directly. It is reserved per minute at this ceiling when the call starts and
// settled against the server's own clock (never more than the ceiling).
// ponytail: a ceiling, not a measurement; set it from real career.voice rows.
export const VOICE_USD_PER_MINUTE = Number(
  process.env.CREDITS_VOICE_USD_PER_MINUTE ?? 0.1,
);

// Applying through the extension (live engine v3: Claude's steps, reading the CV) is charged at
// cost like everything else (decided 2 Dec 2026), and so is applying from the server (apply.*,
// owner 1 Jan 2027). The old extension engines (extension.* v1/v2) stay free. Nor are the sub-token AI steps that keep a form working with an empty balance:
// reading the search sentence, planning its titles, the first preference suggestion, a quiz
// attempt's summary (a 402 there would lose the form or the attempt).
const EXEMPT = /^extension\.(?!v3\.)/;

// What one application usually costs (measured 1 Dec 2026: $0.52 per application sent, Claude
// steps + CV). An application starts only when the balance covers it, so it never stops mid-form.
export const APPLY_TOKENS_NEEDED = () =>
  toTokens(Number(process.env.APPLY_TYPICAL_USD ?? 0.6));
const FREE = new Set([
  'discovery.sentence',
  'discovery.titles',
  'onboarding.extract', // reading the CV (onboarding, Replace CV): free, owner 4 Dec 2026
  'onboarding.preferences',
  'quiz.summary',
]);

const round = (n: number) => Math.round(n * 1000) / 1000;

export const toTokens = (usd: number) => round(usd / USD_PER_TOKEN);

export interface MeteredRow {
  feature: string;
  model?: string | null;
  cost_usd?: number | null;
  meta?: unknown;
}

/** Plato tokens one usage event costs the seeker (0 = free). */
export function tokensFor(r: MeteredRow): number {
  if (EXEMPT.test(r.feature) || FREE.has(r.feature)) return 0;
  return toTokens(r.cost_usd ?? 0);
}

// What the seeker sees in their history, per metered feature.
export const FEATURE_LABELS: Record<string, string> = {
  'onboarding.extract': 'Reading your CV',
  'onboarding.preferences': 'Setting your preferences',
  'chat.onboarding': 'Onboarding chat',
  'chat.orchestrator': 'Job search chat',
  'discovery.titles': 'Planning a search',
  'discovery.country': 'Planning a search',
  'career.chat': 'Career chat',
  'career.research': 'Career research',
  'career.research.search': 'Career research (web search)',
  'career.voice': 'Voice interview',
  'career.voice.score': 'Voice interview scorecard',
  'resume.write': 'Writing a resume',
  'cv_template.read_post': 'Writing a resume',
  'cv_template.write': 'Writing a resume',
  'template2.read_resume': 'Writing a resume',
  'template2.read_post': 'Writing a resume',
  'template2.write': 'Writing a resume',
  'template2.review': 'Writing a resume',
  'template2.compare': 'Writing a resume',
  'extension.v3.turn': 'Applying to a job',
  'extension.v3.cv': 'Reading your CV for applications',
  'apply.answers': 'Applying to a job',
  'apply.doctor': 'Applying to a job (fixing the form)',
  'resume.analyze': 'Checking a resume against a job',
  'interview.plan': 'Mock interview',
  'interview.followup': 'Mock interview',
  'interview.coach': 'Mock interview coaching',
  'interview.score': 'Mock interview feedback',
  'discovery.sentence': 'Reading your search',
  'discovery.fit': 'Checking a search against your profile',
  // Old history rows from before the job index (outside job sites): named by what they did, never by vendor.
  'discovery.fantastic': 'Searching jobs',
  'discovery.apify': 'Searching jobs',
  'discovery.ingest': 'Building the job index',
  'discovery.rerank': 'Ranking your search results',
  'quiz.understand': 'Building a practice quiz',
  'quiz.plan': 'Building a practice quiz',
  'quiz.section': 'Building a practice quiz',
  'quiz.summary': 'Practice quiz summary',
  'assessments.report': 'Candidate report',
  'guest.preferences': 'Setting your preferences',
};

// The kind of work a feature is, for the spending breakdown (the app has the icons).
export function categoryOf(feature: string | null) {
  const f = feature ?? '';
  if (/^(chat\.orchestrator|discovery\.)/.test(f)) return 'search';
  if (/^career\.voice/.test(f)) return 'voice';
  if (/^career\./.test(f)) return 'career';
  if (/^(resume|cv_template|template2)\./.test(f)) return 'resume';
  if (/^interview\./.test(f)) return 'interview';
  if (/^(quiz|assessments)\./.test(f)) return 'practice';
  if (/^(onboarding\.|chat\.onboarding|guest\.)/.test(f)) return 'profile';
  return 'other';
}
