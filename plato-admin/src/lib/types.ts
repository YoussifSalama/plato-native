// Types from API_CONTRACT.md. Keep in step with that file (and the backend).

export type PageKey = 'dashboard' | 'usage' | 'plans' | 'costs' | 'credits' | 'users' | 'logs' | 'health' | 'admin';

export type Me = {
  id: string;
  email: string;
  isSuper: boolean;
  active: boolean;
  role: { id: string; name: string } | null;
  pages: string[];
};

export type AuthNext = { next: 'totp' | 'totp_setup' | 'super_key' | 'pending_activation' };
export type TotpSetup = { otpauthUrl: string; secret: string };
export type Ok = { ok: boolean };

export type Paged<T> = { items: T[]; total: number };

// ---------- Admin section ----------
export type AdminRow = {
  id: string;
  email: string;
  isSuper: boolean;
  active: boolean;
  role: { id: string; name: string } | null;
  totpEnabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
};
export type Role = { id: string; name: string; pages: string[]; adminCount: number };
export type Invite = {
  id: string;
  email: string;
  role: { id: string; name: string } | null;
  status: 'pending' | 'used' | 'expired';
  expiresAt: string;
  createdAt: string;
};
export type PageInfo = { key: string; label: string };

// ---------- Dashboard ----------
export type PeriodErrors = { server: number; outOfTokens: number; client: number; extension: number };
export type SearchAverages = { total: number; avgCostUsd: number | null; avgTokens: number | null; avgDurationSec: number | null };
export type Overview = {
  users: { total: number; new: number; verified: number; blocked: number; activeInRange: number };
  revenue: { plansMonthlyUsd: number; paidUsers: number; mode: PaymentsMode; netUsd: number; payments: number };
  costUsd: number;
  costMonthlyRunRateUsd: number;
  byProvider: { provider: string; costUsd: number }[];
  applications: { total: number; submitted: number; failed: number };
  errors: PeriodErrors;
  perActiveUser: { costUsd: number | null; tokens: number | null };
  searches: SearchAverages;
  previous: {
    from: string;
    to: string;
    signups: number;
    active: number;
    costUsd: number;
    applications: { total: number; submitted: number; failed: number };
    errors: PeriodErrors;
    searches: SearchAverages;
    perActiveUser: { costUsd: number | null; tokens: number | null };
  };
  changes: Record<
    'signups' | 'active' | 'costUsd' | 'searches' | 'avgSearchCostUsd' | 'avgSearchSec' | 'costPerActiveUser' | 'applications' | 'serverErrors',
    number | null
  >;
  byDay: { day: string; signups: number; active: number; costUsd: number; searches: number }[];
  funnel: { key: string; label: string; count: number; ofSignups: number | null; ofPrevious: number | null }[];
  topUsers: {
    userId: string;
    email: string | null;
    name: string | null;
    plan: string;
    costUsd: number;
    priceUsd: number;
    /** Last 30 days' cost, whatever the range (sent by newer backends). */
    cost30dUsd?: number;
    /** 30-day cost above max(priceUsd, 1) (sent by newer backends). */
    loss?: boolean;
  }[];
  /** Fantastic Jobs in the range (the subscription share is inside costUsd). */
  fantastic?: FantasticCost;
  /** Models with no price: their events are recorded with cost null, not charged. */
  unpricedModels?: UnpricedModel[];
};
export type AttentionItem = { kind: string; severity: 'high' | 'medium'; title: string; detail: string; link: string };
export type RetentionRow = { week: string; users: number; weeks: (number | null)[] };

// ---------- Admin audit log ----------
export type AuditRow = {
  id: string;
  adminId: string | null;
  adminEmail: string | null;
  action: string;
  target: Record<string, unknown> | null;
  detail: unknown;
  ip: string | null;
  createdAt: string;
};

// ---------- Searches (job searches: counts and cost, never the query) ----------
export type SearchStatus = 'DONE' | 'FAILED' | 'RUNNING';
export type SearchRow = {
  id: string;
  userId: string | null;
  email: string | null;
  name: string | null;
  plan: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationSec: number | null;
  status: SearchStatus;
  fetched: number;
  shortlisted: number;
  costUsd: number;
  tokens: number;
  events: number;
  byProvider: Record<string, number>;
  attribution: 'exact' | 'estimated' | 'none';
};
export type SearchSummary = {
  searches: number;
  done: number;
  failed: number;
  running: number;
  searchers: number;
  searchesPerSearcher: number | null;
  totalCostUsd: number;
  totalTokens: number;
  avgCostUsd: number | null;
  p50CostUsd: number | null;
  p90CostUsd: number | null;
  avgTokens: number | null;
  avgDurationSec: number | null;
  p50DurationSec: number | null;
  p90DurationSec: number | null;
  avgFetched: number | null;
  avgShortlisted: number | null;
  costPerShortlistedUsd: number | null;
  estimated: number;
};
export type SearchesResponse = { summary: SearchSummary; items: SearchRow[]; total: number };

// ---------- A seeker's engagement ----------
export type PlanVerdict = 'unused' | 'enough' | 'tight' | 'short';
export type PlanFit = {
  plan: string;
  grant: number;
  priceUsd: number;
  periodStart: string;
  periodEnd: string;
  used: number;
  toppedUp: number;
  balance: number;
  usedPct: number | null;
  projected: number;
  projectedPct: number | null;
  ranOut: number;
  daysLeft: number;
  verdict: PlanVerdict;
  advice: string;
};
export type Engagement = {
  user: { id: string };
  trackedSince: string | null;
  timeInApp: { seconds: number; activeDays: number; avgSecondsPerActiveDay: number | null; byDay: { day: string; seconds: number; views: number }[] };
  pages: { page: string; views: number; seconds: number }[];
  planFit: PlanFit | null;
  errors: Record<string, number>;
  cost: { costUsd: number; avgActiveUserCostUsd: number | null; vsAverage: number | null };
};

// ---------- Usage ----------
export type Provider = 'anthropic' | 'openai' | 'fantastic' | 'other';
export const PROVIDERS: Provider[] = ['anthropic', 'openai', 'fantastic', 'other'];

export type FeatureCost = { feature: string; costUsd: number; events: number };
export type UsageOverview = {
  totalCostUsd: number;
  events: number;
  byProvider: { provider: string; costUsd: number; events: number }[];
  byFeature: FeatureCost[];
  byDay: { day: string; costUsd: number; byProvider: Record<string, number> }[];
};
export type ProviderUsage = {
  provider: string;
  /** Fantastic only: totalCostUsd is the plan's share of the range; this has the value of the jobs pulled. */
  fantastic?: FantasticCost;
  totalCostUsd: number;
  events: number;
  byModel: { model: string; costUsd: number; inputTokens: number; outputTokens: number; events: number }[];
  byFeature: FeatureCost[];
  byDay: { day: string; costUsd: number }[];
  topUsers: { userId: string; email: string | null; costUsd: number; events: number }[];
};
export type UsageUserRow = {
  userId: string;
  email: string | null;
  name: string | null;
  plan: string;
  costUsd: number;
  events: number;
  tokensSpent: number;
};

// ---------- Plans ----------
export type Plan = {
  key: string;
  kind: 'plan' | 'topup';
  label: string;
  tokens: number;
  /** A plan: for one month. */
  priceUsd: number;
  /** A plan paid for 3 months or a year at once: the whole price; null = not sold that way. */
  priceQuarterUsd?: number | null;
  priceYearUsd?: number | null;
  active: boolean;
  /** Plans only: the line under the price on the seeker's plan card, and its optional tag. */
  description: string | null;
  badge: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};
export type PlansResponse = { items: Plan[]; usdPerToken: number };
export type CalculatorData = {
  usdPerToken: number;
  /** Fixed monthly cost: monthly services + Fantastic subscription + free users + no-seeker work (30 days). */
  fixedMonthlyUsd?: number;
  fixed?: { servicesUsd: number; fantasticSubscriptionUsd: number; freeUsersUsd: number; platformUsd: number };
  /** A monthly service named Fantastic exists: left out, the subscription setting counts instead. */
  fantasticListedAsService?: boolean;
  /** Payment provider fee per payment; `assumed` = still the default, not set by the owner. */
  paymentFee?: { pct: number; fixedUsd: number; assumed: boolean };
  /** Length of the range in days (usage is scaled to 30). */
  rangeDays?: number;
  plans: {
    key: string;
    users: number;
    avgTokensUsed: number;
    p50TokensUsed: number;
    p90TokensUsed: number;
    avgCostUsd: number;
    avgCostUsdMonthly?: number;
    p90CostUsdMonthly?: number;
    usdPerTokenSpent?: number | null;
  }[];
  /** Whole applications (failed attempts spread over the sent ones) and whole searches. */
  bundles?: { key: string; label: string; n: number; tokensEach: number | null; costUsdEach: number | null }[];
  perFeature: { feature: string; avgTokensPerEvent: number; avgCostUsdPerEvent: number }[];
  providerCostShare: { provider: string; share: number }[];
};

// ---------- Credits ----------
// The existing endpoints return Prisma rows (snake_case), see credits.service.ts adminView().
export type CreditAccount = {
  id: string;
  user_id: string;
  plan: string;
  balance: number;
  topup: number;
  period_start: string;
  period_end: string;
  paid_until: string | null;
  unverified?: boolean | null;
  /** Stripe's word for the subscription (active, past_due...); null = none. */
  stripe_status?: string | null;
  stripe_cancel_at?: string | null;
  stripe_every?: Every | null;
  created_at: string;
  updated_at: string;
};
export type CreditLedger = {
  id: string;
  user_id: string;
  kind: string;
  amount: number;
  balance_after: number;
  feature: string | null;
  usage_event_id: string | null;
  settled_at: string | null;
  meta: Record<string, unknown> | null;
  created_at: string;
};
export type CreditView = { account: CreditAccount; ledger: CreditLedger[] };
/** GET /admin/credits/ledger: movements across seekers, with who and totals by kind for the range. */
export type LedgerRow = CreditLedger & { email: string | null; name: string | null };
export type LedgerPage = Paged<LedgerRow> & { totals: { kind: string; amount: number; count: number }[] };

/** GET /admin/credits/report: what each feature cost us against the tokens charged for it. */
export type CreditsReport = {
  days: number;
  usdPerToken: number;
  features: { feature: string; calls: number; costUsd: number; tokens: number; tokensAtCostUsd: number }[];
};

// ---------- Payments ----------
/** off = nobody can pay; test = Stripe's test key, no real money; live = real cards. */
export type PaymentsMode = 'off' | 'test' | 'live';
/** How a plan is paid. */
export type Every = 'month' | 'quarter' | 'year';
export type PaymentRow = {
  id: string;
  userId: string | null;
  email: string | null;
  kind: string;
  key: string | null;
  every?: Every | null;
  tokens: number | null;
  amount: number;
  refunded: number;
  currency: string;
  status: string;
  periodEnd: string | null;
  at: string;
};
export type PaymentsPage = Paged<PaymentRow> & {
  mode: PaymentsMode;
  totals: { payments: number; receivedUsd: number; refundedUsd: number; netUsd: number };
  review: number;
  subscriptions: { active: number; failing: number; ending: number };
  requests: { id: string; userId: string; email: string | null; kind: string; label: string; every?: Every | null; priceUsd: number; at: string }[];
};

// ---------- Applications ----------
export type ApplicationRow = {
  id: string;
  userId: string;
  email: string;
  title: string;
  company: string;
  url: string | null;
  engine: 'extension' | 'server';
  status: string;
  reason: string | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
};
export type ApplicationsPage = Paged<ApplicationRow> & {
  totals: Record<'sent' | 'failed' | 'waiting' | 'working' | 'closed', number>;
  reasons: { reason: string; count: number }[];
};

// ---------- Users ----------
export type UserStatus = 'all' | 'verified' | 'unverified' | 'blocked';
export type UserRow = {
  id: string;
  name: string | null;
  email: string;
  createdAt: string;
  verified: boolean;
  blocked: boolean;
  plan: string;
  balance: number | null;
  lastActiveAt: string | null;
  costUsd: number;
};
export type CountBy<K extends string> = { [P in K]: string } & { count: number };
export type UserAnalytics = {
  user: {
    id: string;
    name: string | null;
    email: string;
    createdAt: string;
    verified: boolean;
    blocked: boolean;
    blockedReason: string | null;
    plan: string;
    balance: number | null;
  };
  activity: {
    lastActiveAt: string | null;
    activeDays: number;
    activeDaysByWeek: { week: string; days: number }[];
    events: number;
  };
  features: FeatureCost[];
  searches: { total: number };
  applications: { total: number; byStatus: Record<string, number>; byEngine: Record<string, number> };
  chat: { threads: number; messages: number };
  browsers: { label: string | null; version: string | null; lastUsedAt: string | null }[];
  /** A connected Gmail or Outlook: never the address. */
  mailbox: { provider: string; status: string; lastSyncAt: string | null } | null;
  spentTokens: number;
  costUsd: number;
  profile: { headline?: string | null; yearsExperience?: number | null; cvFile?: string | null };
};
export type RateLimit = { limiter: string; key: string; hits: number; resetAt: string | number };

// ---------- Logs ----------
export type Platform = 'web' | 'extension' | 'api';
export type ErrorLog = {
  id: string;
  platform: Platform;
  module: string;
  page?: string | null;
  method: string;
  path: string;
  status: number;
  code?: string | null;
  message: string;
  explanation?: string | null;
  data?: unknown;
  userId?: string | null;
  userEmail?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  createdAt: string;
};
export type ErrorGroup = {
  platform: Platform;
  module: string;
  status: number;
  code: string | null;
  message: string;
  count: number;
  firstAt: string;
  lastAt: string;
  isNew: boolean;
  sampleId: string | null;
  method: string | null;
  path: string | null;
  explanation: string | null;
};
export type ErrorGroups = Paged<ErrorGroup> & { startedAt: string };
export type ExtensionLog = ErrorLog & { source: 'client' | 'server' | 'apply' };
export type LogFacets = {
  modules: { module: string; count: number }[];
  statuses: { status: number; count: number }[];
};
export type ExtensionUserRow = {
  userId: string;
  email: string;
  name: string | null;
  errors: number;
  lastAt: string | null;
  topCodes: { code: string; count: number }[];
};
export type ExtensionUserLogs = {
  user: { id: string; email: string; name?: string | null } | null;
  items: ExtensionLog[];
  total: number;
};

// ---------- Fantastic Jobs (GET /admin/ingest/status, super admin) ----------
export type IngestRunKind = 'BACKFILL' | 'NIGHTLY' | 'EXPIRED' | 'MODIFIED';
export type IngestRunStatus = 'RUNNING' | 'DONE' | 'FAILED' | 'CAPPED';
export type IngestFeed = 'ATS' | 'JB';
export type IngestRun = {
  id: string;
  kind: IngestRunKind;
  pull: string; // the country pull's key: egypt | saudi-arabia | united-arab-emirates
  feed: IngestFeed;
  status: IngestRunStatus;
  requests: number;
  fetched: number; // jobs Fantastic returned (billed on BACKFILL and NIGHTLY only)
  created: number;
  updated: number;
  skipped: number;
  expired: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
};
/** Fantastic's own counters, from the headers of its last answer; null = header missing. */
export type FantasticUsage = {
  jobsThisRequest: number | null;
  jobsRemaining: number | null;
  jobsLimit: number | null;
  requestsRemaining: number | null;
  requestsLimit: number | null;
  nextBillingDate: string | null;
  at: string;
};
export type IngestStatus = {
  mode: 'off' | 'manual' | 'on';
  running: boolean;
  locked: boolean;
  usage: FantasticUsage | null;
  /** The plan's price for the month; absent until the backend sends it. */
  subscriptionUsd?: number | null;
  budget: { left: number; monthlyCap: number; safetyMargin: number; fetchedThisCycle: number; /** Average a night, last 7 nights. */ perNight?: number };
  cycle: { start: string; end: string };
  backfills: { pull: string; feed: IngestFeed; state: IngestRunStatus | 'NOT_STARTED'; cursor: string | null; lastRunAt: string | null; watermark: string | null }[];
  jobs: { feed: IngestFeed; open: number; expired: number }[];
  runs: IngestRun[];
};

// ---------- System cost ----------
export type Measured = { n: number; avgUsd: number | null; p50Usd: number | null; p90Usd: number | null; maxUsd: number | null; totalUsd: number };
export type StepCost = { feature: string; n: number; avgUsd: number | null; totalUsd: number };
export type MonthlyService = { id: string; name: string; usdPerMonth: number; note: string | null; updatedAt: string };
export type MonthlyServices = { items: MonthlyService[]; totalUsd: number };
/** Fantastic Jobs counted once: the subscription is the cost; the jobs pulled are a value, never added on top. */
export type FantasticCost = { subscriptionUsd: number; inRangeUsd: number; jobsPulledValueUsd: number; pulls: number };
/** A model with no row in the AI price table: its events are recorded with cost null (not charged). */
export type UnpricedModel = { model: string; events: number; features: string[] };
export type CostSettingKey = 'fantasticSubscriptionUsd' | 'paymentFeePct' | 'paymentFeeFixedUsd';
/** GET/PATCH /admin/costs/settings; `defaults` = keys nobody has set yet (shown as assumptions). */
export type CostSettings = Record<CostSettingKey, number> & { defaults: CostSettingKey[] };
/** Every part one sent application uses, over the applications sent (failed attempts carried by the sent ones). */
export type FullApplication = { sent: number; perSentUsd: number | null; parts: { feature: string; n: number; totalUsd: number; perSentUsd: number | null }[] };
export type FeatureFamily = { key: string; label: string; totalUsd: number; features: StepCost[] };
export type SystemCost = {
  range: { from: string; to: string };
  /** perAccountUsd = the steps that have data; `missing` names the steps with no rows in the range. */
  signup: { features: StepCost[]; perAccountUsd: number | null; missing?: string[] };
  search: {
    perSearch: Measured;
    ai: StepCost[];
  };
  apply: {
    perApplication: Measured;
    /** Claude steps only. */
    stepsPerApplication: { n: number; avg: number | null; p90: number | null; max: number | null };
    /** Steps the server replayed from a known form: no Claude call, free. */
    scriptedStepsPerApplication?: { avg: number | null; max: number | null };
    sent: number;
    perSentUsd: number | null;
    full?: FullApplication;
    /** The server apply worker (apply.*). */
    server?: StepCost[];
    olderEngine: StepCost[];
  };
  resume: {
    features: StepCost[];
    /** Tailored CVs built in the range. */
    made?: number;
    perResumeUsd: number | null;
    coverLetter?: StepCost;
    /** "Suggest" in the CV editor (resume.analyze / resume.write). */
    edits?: StepCost[];
  };
  features?: FeatureFamily[];
  fantastic?: FantasticCost;
  settings?: CostSettings;
  unpricedModels?: UnpricedModel[];
  monthly: MonthlyServices & {
    /** Services + the Fantastic subscription (a service named like Fantastic is left out). */
    fixedMonthlyUsd?: number;
    fantasticListedAsService?: boolean;
  };
};

// ---------- System health ----------
export type HealthJob = {
  key: string;
  label: string;
  what: string;
  state: 'ok' | 'running' | 'waiting' | 'failing' | 'late' | 'off';
  everySec: number | null;
  lastRunAt: string | null;
  lastOkAt: string | null;
  tookSec: number | null;
  fails: number;
  note: string | null;
};
export type HealthIntegration = {
  key: string;
  label: string;
  what: string;
  state: 'ok' | 'warning' | 'down' | 'off';
  note: string;
  ms?: number | null;
  lastAt?: string | null;
};
export type SystemHealth = {
  at: string;
  jobs: HealthJob[];
  integrations: HealthIntegration[];
  queues: {
    applications: { waiting: number; oldestAt: string | null; sending: number };
    searches: { running: number; stuck: number };
    extension: { working: number };
  };
  server: { upSec: number; memoryMb: number; diskFreeGb: number | null; diskUsed: number | null };
};

// ---------- AI bills (docs/pricing/05-ai-bill-check.md) ----------

export type AiProvider = 'openai' | 'anthropic';

export type AiBillRow = {
  day: string;
  model: string;
  oursUsd: number;
  /** null = the bill has nothing for this day yet */
  billUsd: number | null;
  diffUsd: number | null;
  diffPct: number | null;
  flagged: boolean;
  source: 'api' | 'upload' | null;
  ours: { input: number; output: number; cached: number };
  bill: { input?: number; output?: number; cached?: number; cacheWrite?: number } | null;
};

export type AiBills = {
  provider: AiProvider;
  rows: AiBillRow[];
  totals: {
    oursUsd: number;
    billUsd: number;
    diffUsd: number;
    diffPct: number | null;
    daysCovered: number;
    oursNotYetBilledUsd: number;
  };
  uploads: string[];
  status: { key: boolean; last: { at: string; days?: number; error?: string } | null };
};

export type AiBillUpload = {
  saved: boolean;
  provider: AiProvider;
  fileName: string;
  rows: { day: string; model: string; usd: number; input_tokens?: number; output_tokens?: number; cached_input_tokens?: number }[];
  columns: Record<string, string>;
  warnings: string[];
  totals: { rows: number; days: number; usd: number; from: string | null; to: string | null };
};
