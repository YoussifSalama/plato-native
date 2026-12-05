// Plato tokens: one unit for everything a seeker spends. A service costs what it
// really costs us, converted at one rate, so a gpt-4o call costs more tokens than
// the same text on gpt-4.1-nano, and a Glassdoor result more than a Talent one.
// The margin lives in the plan prices, not here.

/** One Plato token = this many US dollars of our cost (1,000 tokens = $1). */
export const USD_PER_TOKEN = Number(process.env.CREDITS_USD_PER_TOKEN ?? 0.001);

// Monthly tokens per plan. Starting points from MEASURED_COSTS.md (Pro $19 with
// about $7 of cost, Max $59 with about $25): the plan price is where the margin is.
// Defaults only: a row in the plans collection (admin panel) overrides its key.
export const DEFAULT_PLANS: Record<
  string,
  { label: string; monthly: number; priceUsd: number }
> = {
  free: {
    label: 'Free',
    monthly: Number(process.env.CREDITS_FREE_MONTHLY ?? 1000),
    priceUsd: 0,
  },
  pro: {
    label: 'Pro',
    monthly: Number(process.env.CREDITS_PRO_MONTHLY ?? 7000),
    priceUsd: Number(process.env.CREDITS_PRO_PRICE_USD ?? 19),
  },
  max: {
    label: 'Max',
    monthly: Number(process.env.CREDITS_MAX_MONTHLY ?? 25000),
    priceUsd: Number(process.env.CREDITS_MAX_PRICE_USD ?? 59),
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
  active: boolean;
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
  active: boolean;
};

// The live catalog: the defaults with the plans collection laid over them.
// PlansService loads it at boot and after every admin write; until then (and in
// unit tests) it is the defaults. Free can never be switched off or priced.
let catalog = buildCatalog([]);

export function buildCatalog(rows: PlanRow[]) {
  const plans: Record<string, PlanInfo> = {};
  const topups: Record<string, TopupInfo> = {};
  for (const [k, p] of Object.entries(DEFAULT_PLANS))
    plans[k] = { ...p, active: true };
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
        active: r.active,
      };
  plans.free = { ...plans.free, priceUsd: 0, active: true };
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
// cost like everything else (decided 2 Dec 2026). The old engines (extension.* v1/v2, apply.*)
// stay free. Nor are the sub-token AI steps that keep a form working with an empty balance:
// reading the search sentence, planning its titles, the first preference suggestion, a quiz
// attempt's summary (a 402 there would lose the form or the attempt).
const EXEMPT = /^(apply\.|extension\.(?!v3\.))/;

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

// Apify boards: what Apify bills us, so the seeker pays what the platform costs.
// USD per run start + per result, from each actor's pay-per-event price on our plan
// (BRONZE tier), checked against every billed run 14 Nov – 1 Dec 2026: 21 of 23 exact;
// a few count the start fee several times (NoDesk, Jobillico) or bill search pages
// (Google Jobs: 2 a run), folded into perRun. Re-check when Apify prices change.
export const APIFY_PRICES: Record<
  string,
  { label: string; perResult: number; perRun: number }
> = {
  'fantastic-jobs~career-site-job-listing-api': {
    label: 'Company career sites',
    perRun: 0.0001,
    perResult: 0.012,
  },
  'parseforge~arc-dev-jobs-scraper': {
    label: 'Arc.dev',
    perRun: 0,
    perResult: 0.022917,
  },
  'parseforge~nodesk-remote-jobs-scraper': {
    label: 'NoDesk',
    perRun: 0.01924,
    perResult: 0.02033,
  },
  'jobsapi~jobillico-jobs-search-scraper': {
    label: 'Jobillico',
    perRun: 0.011,
    perResult: 0.01,
  },
  'bovi~naukrigulf-jobs-scraper': {
    label: 'NaukriGulf',
    perRun: 4.95e-5,
    perResult: 0.00891,
  },
  'automation-lab~glassdoor-jobs-scraper': {
    label: 'Glassdoor',
    perRun: 0.01,
    perResult: 0.0045,
  },
  'agentx~ziprecruiter-jobs-scraper': {
    label: 'ZipRecruiter',
    perRun: 0.01,
    perResult: 0.00369,
  },
  'scrapesage~google-jobs-scraper': {
    label: 'Google Jobs',
    perRun: 0.017,
    perResult: 0.0034,
  },
  'automation-lab~indeed-scraper': {
    label: 'Indeed',
    perRun: 0.005,
    perResult: 0.003,
  },
  'benthepythondev~builtin-jobs-scraper': {
    label: 'Built In',
    perRun: 4.5e-5,
    perResult: 0.0027,
  },
  'benthepythondev~workingnomads-jobs-scraper': {
    label: 'Working Nomads',
    perRun: 4.5e-5,
    perResult: 0.0027,
  },
  'rl1987~dynamitejobs-scraper': {
    label: 'Dynamite Jobs',
    perRun: 0,
    perResult: 0.0025,
  },
  'goat255~bayt-scraper': { label: 'Bayt', perRun: 0.0011, perResult: 0.00187 },
  'memo23~handshake-jobs-scraper': {
    label: 'Handshake',
    perRun: 0.0001,
    perResult: 0.001,
  },
  'curious_coder~linkedin-jobs-scraper': {
    label: 'LinkedIn',
    perRun: 5e-5,
    perResult: 0.001,
  },
  'parsebird~dice-jobs-scraper': {
    label: 'Dice',
    perRun: 0.005,
    perResult: 0.00099,
  },
  'bovi~weworkremotely-scraper': {
    label: 'We Work Remotely',
    perRun: 4.95e-5,
    perResult: 0.00099,
  },
  'shahidirfan~GulfTalent-Job-Scraper': {
    label: 'GulfTalent',
    perRun: 0.005,
    perResult: 0.00093,
  },
  'automation-lab~wuzzuf-jobs-scraper': {
    label: 'Wuzzuf',
    perRun: 0.005,
    perResult: 0.0008,
  },
  'cirkit~talent-com-jobs-scraper': {
    label: 'Talent.com',
    perRun: 0,
    perResult: 0.0007,
  },
  'parsebird~jobbank-canada-scraper': {
    label: 'Job Bank',
    perRun: 5e-5,
    perResult: 0.00069,
  },
  'igolaizola~wellfound-jobs-scraper': {
    label: 'Wellfound',
    perRun: 0.0005,
    perResult: 0.0005,
  },
  'automation-lab~jobgether-remote-jobs-scraper': {
    label: 'Jobgether',
    perRun: 0.005,
    perResult: 7.22e-5,
  },
};

const round = (n: number) => Math.round(n * 1000) / 1000;

// A deep search plans at most as many board results as the dearest board's price
// allows, after a reserve for the boards' start fees: a small balance gets a
// smaller search, not a refusal. The guarantee is per run (ApifyService): each one
// reserves its worst case first and is skipped when that does not fit.
// The live prices: the admin Platforms page's approved prices and switches (PlatformsService
// fills these at boot and every minute). Until then, the table above with every actor on.
type ApifyPrice = (typeof APIFY_PRICES)[string];
let livePrices: Record<string, ApifyPrice> | null = null;
let offActors = new Set<string>();
export function setLivePlatforms(
  prices: Record<string, ApifyPrice>,
  off: Iterable<string>,
) {
  livePrices = prices;
  offActors = new Set(off);
}
/** The price a seeker pays for one Apify actor's run: approved on the Platforms page, else the table. */
export const apifyPrice = (actorId: string): ApifyPrice | undefined =>
  livePrices?.[actorId] ?? APIFY_PRICES[actorId];
/** The dearest price per job among the actors that are switched on: what estimates plan with. */
export function dearestResult() {
  const prices = { ...APIFY_PRICES, ...(livePrices ?? {}) };
  const on = Object.entries(prices).filter(([id]) => !offActors.has(id));
  return Math.max(...on.map(([, p]) => p.perResult), 0);
}
const RUN_FEE_RESERVE = 50; // tokens
export function affordableResults(balance: number, wanted: number): number {
  const n = Math.floor(
    (balance - RUN_FEE_RESERVE) / (dearestResult() / USD_PER_TOKEN),
  );
  return Math.max(0, Math.min(wanted, n));
}
export const toTokens = (usd: number) => round(usd / USD_PER_TOKEN);

/** The most one run of an actor can cost in tokens, asking for `limit` results. */
export function runCeiling(actorId: string, limit: number) {
  const p = apifyPrice(actorId);
  // an actor without a fixed price is charged what Apify reports: reserve the dearest board's rate
  return toTokens(
    p ? p.perRun + p.perResult * limit : 0.01 + dearestResult() * limit,
  );
}

export interface MeteredRow {
  feature: string;
  model?: string | null;
  cost_usd?: number | null;
  apify_usd?: number | null;
  meta?: unknown;
}

/** Plato tokens one usage event costs the seeker (0 = free). */
export function tokensFor(r: MeteredRow): number {
  if (EXEMPT.test(r.feature) || FREE.has(r.feature)) return 0;
  if (r.feature === 'discovery.apify') {
    const results = (r.meta as { results?: unknown } | null)?.results;
    // a failed run (no results read) or an empty one costs the seeker nothing; we still paid Apify (usage_events)
    if (typeof results !== 'number' || results <= 0) return 0;
    const price = r.model ? apifyPrice(r.model) : undefined;
    return toTokens(
      price
        ? price.perRun + price.perResult * results
        : (r.apify_usd ?? r.cost_usd ?? 0),
    );
  }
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
  'discovery.apify': 'Searching job boards',
  'career.chat': 'Career chat',
  'career.research': 'Career research',
  'career.research.search': 'Career research (web search)',
  'career.voice': 'Voice interview',
  'career.voice.score': 'Voice interview scorecard',
  'resume.write': 'Writing a resume',
  'extension.v3.turn': 'Applying to a job',
  'extension.v3.cv': 'Reading your CV for applications',
  'resume.analyze': 'Checking a resume against a job',
  'interview.plan': 'Mock interview',
  'interview.followup': 'Mock interview',
  'interview.coach': 'Mock interview coaching',
  'interview.score': 'Mock interview feedback',
  'discovery.sentence': 'Reading your search',
  'discovery.fit': 'Checking a search against your profile',
  'discovery.fantastic': 'Searching job boards',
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
  if (/^resume\./.test(f)) return 'resume';
  if (/^interview\./.test(f)) return 'interview';
  if (/^(quiz|assessments)\./.test(f)) return 'practice';
  if (/^(onboarding\.|chat\.onboarding|guest\.)/.test(f)) return 'profile';
  return 'other';
}
