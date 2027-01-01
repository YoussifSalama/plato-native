// What the mocked API answers, by path: just enough for every page to render (shapes from
// src/lib/types.ts). A path with no fixture answers an empty page.
const ID = '6650aaaaaaaaaaaaaaaaaaaa';
const day = '2026-11-20';
const iso = '2026-11-20T10:00:00.000Z';
const emptyPage = { items: [], total: 0 };
const summary = {
  searches: 1, done: 1, failed: 0, running: 0, searchers: 1, searchesPerSearcher: 1, totalCostUsd: 0.2, totalTokens: 300,
  avgCostUsd: 0.2, p50CostUsd: 0.2, p90CostUsd: 0.2, avgTokens: 300, avgDurationSec: 90, p50DurationSec: 90, p90DurationSec: 90,
  avgFetched: 100, avgShortlisted: 10, costPerShortlistedUsd: 0.02, estimated: 0,
};
const user = { id: ID, name: 'Mona Test', email: 'mona@example.com', createdAt: iso, verified: true, blocked: false, plan: 'pro', balance: 1200, lastActiveAt: iso, costUsd: 3.2 };
const search = { id: 'r1', userId: ID, email: user.email, name: user.name, plan: 'pro', startedAt: iso, finishedAt: iso, durationSec: 90, status: 'DONE', fetched: 100, shortlisted: 10, costUsd: 0.2, tokens: 300, events: 4, byProvider: { openai: 0.05, anthropic: 0.15 }, attribution: 'exact' };
const log = { id: 'l1', platform: 'web', module: 'chat', page: '/chat', method: 'POST', path: '/chat/x', status: 502, code: null, message: 'Upstream failed', explanation: 'An upstream provider failed.', data: { body: {} }, userId: ID, userEmail: user.email, ip: '1.2.3.4', userAgent: 'x', createdAt: iso };
const measured = (n: number, usd: number) => ({ n, avgUsd: usd, p50Usd: usd, p90Usd: usd * 2, maxUsd: usd * 3, totalUsd: n * usd });
const step = (feature: string, n: number, avgUsd: number | null) => ({ feature, n, avgUsd, totalUsd: n * (avgUsd ?? 0) });
const fantastic = { subscriptionUsd: 250, inRangeUsd: 58.33, jobsPulledValueUsd: 149.82, pulls: 12 };
const unpricedModels = [{ model: 'gpt-9-preview', events: 7, features: ['chat.orchestrator', 'brand.new'] }];
const costSettings = { fantasticSubscriptionUsd: 250, paymentFeePct: 2.9, paymentFeeFixedUsd: 0.3, defaults: ['paymentFeePct', 'paymentFeeFixedUsd'] };
const period = { signups: 1, active: 1, costUsd: 3, applications: { total: 1, submitted: 1, failed: 0 }, errors: { server: 1, outOfTokens: 0, client: 2, extension: 0 }, searches: { total: 1, avgCostUsd: 0.2, avgTokens: 300, avgDurationSec: 90 }, perActiveUser: { costUsd: 3, tokens: 400 } };

export const fixtures: [RegExp, unknown][] = [
  [/^\/admin\/auth\/me$/, { id: 'a1', email: 'owner@example.com', isSuper: true, active: true, role: null, pages: ['dashboard', 'usage', 'plans', 'credits', 'users', 'logs', 'health', 'admin'] }],
  [/^\/admin\/overview$/, {
    users: { total: 5, new: 1, verified: 4, blocked: 0, activeInRange: 1 },
    revenue: { plansMonthlyUsd: 19, paidUsers: 1, mode: 'test', netUsd: 14, payments: 2 },
    costUsd: 3, costMonthlyRunRateUsd: 3, byProvider: [{ provider: 'fantastic', costUsd: 2 }],
    applications: period.applications, errors: period.errors, perActiveUser: period.perActiveUser, searches: period.searches,
    previous: { from: iso, to: iso, ...period },
    changes: { signups: 0.1, active: null, costUsd: -0.2, searches: 0, avgSearchCostUsd: null, avgSearchSec: null, costPerActiveUser: null, applications: null, serverErrors: 1 },
    byDay: [{ day, signups: 1, active: 1, costUsd: 3, searches: 1 }],
    funnel: [{ key: 'signup', label: 'Signed up', count: 1, ofSignups: 1, ofPrevious: null }],
    topUsers: [{ userId: ID, email: user.email, name: user.name, plan: 'pro', costUsd: 3, priceUsd: 19, cost30dUsd: 21, loss: true }],
    fantastic, unpricedModels,
  }],
  [/^\/admin\/costs\/settings$/, costSettings],
  [/^\/admin\/costs$/, {
    range: { from: iso, to: iso },
    signup: { features: [step('onboarding.extract', 0, null), step('onboarding.preferences', 3, 0.004)], perAccountUsd: 0.004, missing: ['onboarding.extract'] },
    search: { perSearch: measured(4, 0.21), ai: [step('discovery.titles', 4, 0.01), step('semantic.query', 4, 0.0001)] },
    apply: {
      perApplication: measured(5, 0.31),
      stepsPerApplication: { n: 5, avg: 9.4, p90: 14, max: 21 },
      scriptedStepsPerApplication: { avg: 3.2, max: 8 },
      sent: 4, perSentUsd: 0.39,
      full: {
        sent: 4, perSentUsd: 0.52,
        parts: [
          { feature: 'extension.v3.turn', n: 47, totalUsd: 1.55, perSentUsd: 0.3875 },
          { feature: 'extension.v3.cv', n: 4, totalUsd: 0.12, perSentUsd: 0.03 },
          { feature: 'extension.answer-check', n: 6, totalUsd: 0.02, perSentUsd: 0.005 },
          { feature: 'resume_v2.cv_rephrase', n: 4, totalUsd: 0.31, perSentUsd: 0.0775 },
          { feature: 'resume_v2.cover_letter', n: 3, totalUsd: 0.08, perSentUsd: 0.02 },
        ],
      },
      server: [step('apply.answers', 2, 0.01), step('apply.doctor', 0, null)],
      olderEngine: [step('extension.page_decide', 0, null)],
    },
    resume: {
      features: [step('resume_v2.posting_terms', 4, 0.01), step('resume_v2.cv_rephrase', 4, 0.08)],
      made: 4, perResumeUsd: 0.09,
      coverLetter: step('resume_v2.cover_letter', 3, 0.027),
      edits: [step('resume.write', 0, null)],
    },
    features: [
      { key: 'chat', label: 'Chat', totalUsd: 0.12, features: [step('chat.orchestrator', 12, 0.01)] },
    ],
    fantastic, settings: costSettings, unpricedModels,
    monthly: {
      items: [
        { id: 'm1', name: 'Hostinger VPS', usdPerMonth: 12.99, note: null, updatedAt: iso },
        { id: 'm2', name: 'Fantastic Jobs', usdPerMonth: 250, note: 'listed by hand', updatedAt: iso },
      ],
      totalUsd: 262.99, fixedMonthlyUsd: 262.99, fantasticListedAsService: true,
    },
  }],
  [/^\/admin\/attention$/, [{ kind: 'stuck', severity: 'high', title: '1 search stuck', detail: 'x', link: '/usage/searches' }]],
  [/^\/admin\/retention$/, [{ week: day, users: 1, weeks: [1] }]],
  [/^\/admin\/usage\/overview$/, { totalCostUsd: 3, events: 4, byProvider: [{ provider: 'fantastic', costUsd: 2, events: 2 }], byFeature: [{ feature: 'discovery.ingest', costUsd: 2, events: 2 }, { feature: 'discovery.apify', costUsd: 1, events: 1 }], byDay: [{ day, costUsd: 3, byProvider: { fantastic: 2 } }] }],
  [/^\/admin\/usage\/providers\/\w+$/, { provider: 'fantastic', fantastic, totalCostUsd: 2, events: 2, byModel: [], byFeature: [{ feature: 'discovery.ingest', costUsd: 2, events: 2 }], byDay: [{ day, costUsd: 2 }], topUsers: [] }],
  [/^\/admin\/ingest\/status$/, {
    mode: 'manual', running: false, locked: false, subscriptionUsd: 250,
    usage: { jobsThisRequest: 1000, jobsRemaining: 40_073, jobsLimit: 100_000, requestsRemaining: 9_800, requestsLimit: 10_000, nextBillingDate: '2026-12-31T00:00:00.000Z', at: iso },
    budget: { left: 37_073, monthlyCap: 100_000, safetyMargin: 3_000, fetchedThisCycle: 59_927 },
    cycle: { start: '2026-12-01T00:00:00.000Z', end: '2026-12-31T00:00:00.000Z' },
    backfills: [{ pull: 'egypt', feed: 'JB', state: 'DONE', cursor: null, lastRunAt: iso, watermark: iso }, { pull: 'saudi-arabia', feed: 'ATS', state: 'NOT_STARTED', cursor: null, lastRunAt: null, watermark: null }],
    jobs: [{ feed: 'ATS', open: 12_000, expired: 800 }, { feed: 'JB', open: 41_000, expired: 5_200 }],
    runs: [
      { id: 'ir1', kind: 'NIGHTLY', pull: 'egypt', feed: 'JB', status: 'DONE', requests: 2, fetched: 1200, created: 900, updated: 300, skipped: 0, expired: 0, error: null, started_at: iso, finished_at: iso },
      { id: 'ir2', kind: 'NIGHTLY', pull: 'united-arab-emirates', feed: 'JB', status: 'FAILED', requests: 1, fetched: 0, created: 0, updated: 0, skipped: 0, expired: 0, error: 'Fantastic answered 503 after 3 attempts', started_at: iso, finished_at: iso },
    ],
  }],
  [/^\/admin\/usage\/searches$/, { summary, items: [search], total: 1 }],
  [/^\/admin\/plans\/calculator$/, {
    usdPerToken: 0.001,
    plans: [
      { key: 'free', users: 4, avgTokensUsed: 120, p50TokensUsed: 90, p90TokensUsed: 300, avgCostUsd: 0.12 },
      { key: 'pro', users: 1, avgTokensUsed: 2400, p50TokensUsed: 2400, p90TokensUsed: 2400, avgCostUsd: 2.4 },
      { key: 'max', users: 0, avgTokensUsed: 0, p50TokensUsed: 0, p90TokensUsed: 0, avgCostUsd: 0 },
    ],
    // enough features that the "What N tokens buy" list is longer than a small box
    perFeature: ['chat', 'search', 'cv_parse', 'cover_letter', 'match_score', 'apply_page', 'apply_answer', 'job_summary', 'page_read', 'email_draft', 'profile_tips', 'salary_check'].map(
      (feature, i) => ({ feature, avgTokensPerEvent: 4 + i * 7, avgCostUsdPerEvent: (4 + i * 7) * 0.001 }),
    ),
    providerCostShare: [],
  }],
  [/^\/admin\/plans$/, { items: [{ key: 'pro', kind: 'plan', label: 'Pro', tokens: 7000, priceUsd: 19, priceQuarterUsd: 48, priceYearUsd: null, active: true, createdAt: null, updatedAt: null }], usdPerToken: 0.001 }],
  [/^\/admin\/credits\/report$/, { days: 30, usdPerToken: 0.002, features: [{ feature: 'extension.v3.turn', calls: 9, costUsd: 1.2, tokens: 600, tokensAtCostUsd: 1.2 }, { feature: 'career.chat', calls: 3, costUsd: 1, tokens: 0, tokensAtCostUsd: 0 }] }],
  [/^\/admin\/credits\/ledger$/, { items: [{ id: 'c1', user_id: ID, email: user.email, name: user.name, kind: 'consume', amount: -12, balance_after: 100, feature: 'chat', usage_event_id: null, settled_at: null, meta: null, created_at: iso }], total: 1, totals: [{ kind: 'consume', amount: -12, count: 1 }] }],
  [/^\/admin\/credits\/[^/]+\/ledger$/, emptyPage],
  [/^\/admin\/credits\/[^/]+$/, { account: { id: 'acc', user_id: ID, plan: 'pro', balance: 1200, topup: 0, period_start: iso, period_end: iso, paid_until: null, created_at: iso, updated_at: iso }, ledger: [] }],
  [/^\/admin\/users$/, { items: [user], total: 1 }],
  [/^\/admin\/users\/\w+\/analytics$/, {
    user: { ...user, blockedReason: null },
    activity: { lastActiveAt: iso, activeDays: 3, activeDaysByWeek: [], events: 4 },
    features: [{ feature: 'chat', events: 2, costUsd: 1 }],
    searches: { total: 1 },
    applications: { total: 1, byStatus: { SUBMITTED: 1 }, byEngine: { EXTENSION: 1 } },
    chat: { threads: 1, messages: 2 }, browsers: [{ label: 'Chrome on Windows', version: '3.1.0', lastUsedAt: iso }], mailbox: { provider: 'gmail', status: 'ACTIVE', lastSyncAt: iso }, spentTokens: 300, costUsd: 3, profile: {},
  }],
  [/^\/admin\/users\/\w+\/engagement$/, {
    user: { id: ID }, trackedSince: day,
    timeInApp: { seconds: 600, activeDays: 2, avgSecondsPerActiveDay: 300, byDay: [{ day, seconds: 600, views: 4 }] },
    pages: [{ page: '/jobs', views: 4, seconds: 600 }],
    planFit: { plan: 'pro', grant: 7000, priceUsd: 19, periodStart: iso, periodEnd: iso, used: 300, toppedUp: 0, balance: 1200, usedPct: 4.3, projected: 900, projectedPct: 12.9, ranOut: 0, daysLeft: 20, verdict: 'enough', advice: 'The plan covers them.' },
    errors: { web: 1 },
    cost: { costUsd: 3, avgActiveUserCostUsd: 3, vsAverage: 1 },
  }],
  [/^\/admin\/rate-limits$/, []],
  [/^\/admin\/payments$/, {
    mode: 'test', totals: { payments: 2, receivedUsd: 19, refundedUsd: 5, netUsd: 14 }, review: 1,
    subscriptions: { active: 1, failing: 0, ending: 0 },
    requests: [{ id: 'r1', userId: ID, email: user.email, kind: 'plan', label: 'Pro plan', priceUsd: 19, at: iso }],
    items: [{ id: 'p1', userId: ID, email: user.email, kind: 'topup', key: 'small', tokens: 500, amount: 5, refunded: 0, currency: 'usd', status: 'review', periodEnd: null, at: iso }],
    total: 1,
  }],
  [/^\/admin\/applications$/, {
    totals: { sent: 1, failed: 1, waiting: 0, working: 0, closed: 0 }, reasons: [{ reason: 'human_check', count: 1 }],
    items: [{ id: 'j1', userId: ID, email: user.email, title: 'Backend Engineer', company: 'Acme', url: 'https://example.com/job', engine: 'server', status: 'FAILED', reason: 'human_check', error: null, attempts: 1, createdAt: iso, sentAt: null }],
    total: 1,
  }],
  [/^\/admin\/health$/, {
    at: iso,
    jobs: [
      { key: 'digest', label: 'Weekly email', what: 'Sends the weekly email', state: 'failing', everySec: 3600, lastRunAt: iso, lastOkAt: null, tookSec: 2, fails: 3, note: 'mail server said no' },
      { key: 'apply', label: 'Apply worker', what: 'Sends queued applications', state: 'ok', everySec: 5, lastRunAt: iso, lastOkAt: iso, tookSec: 1, fails: 0, note: null },
      { key: 'board-backfill', label: 'Board backfill', what: 'Fills company boards', state: 'off', everySec: null, lastRunAt: null, lastOkAt: null, tookSec: null, fails: 0, note: 'Not switched on' },
    ],
    integrations: [
      { key: 'mongo', label: 'MongoDB', what: 'The main database', state: 'ok', note: 'Answers', ms: 4 },
      { key: 'sendgrid', label: 'SendGrid', what: 'All of Plato’s email', state: 'down', note: 'Key refused (401)', ms: 210 },
      { key: 'stripe', label: 'Stripe', what: 'Plans and top-ups', state: 'off', note: 'Not set up', lastAt: null },
    ],
    queues: { applications: { waiting: 3, oldestAt: iso, sending: 1 }, searches: { running: 1, stuck: 1 }, extension: { working: 2 } },
    server: { upSec: 7300, memoryMb: 412, diskFreeGb: 61.2, diskUsed: 0.38 },
  }],
  [/^\/admin\/logs\/groups$/, { startedAt: iso, items: [{ platform: 'web', module: 'chat', status: 502, code: null, message: 'Upstream failed', count: 3, firstAt: iso, lastAt: iso, isNew: true, sampleId: 'l1', method: 'POST', path: '/chat/x', explanation: 'An upstream provider failed.' }], total: 1 }],
  [/^\/admin\/logs\/facets$/, { modules: [{ module: 'chat', count: 3 }], statuses: [{ status: 502, count: 3 }] }],
  [/^\/admin\/logs\/extension\/users\/\w+$/, { user: { id: ID, email: user.email, name: user.name }, items: [], total: 0 }],
  [/^\/admin\/logs\/extension\/users$/, { items: [{ userId: ID, email: user.email, name: user.name, errors: 2, lastAt: iso, topCodes: [{ code: '429', count: 2 }] }], total: 1 }],
  [/^\/admin\/logs\/extension\/all$/, { items: [{ ...log, platform: 'extension', source: 'client' }], total: 1 }],
  [/^\/admin\/logs$/, { items: [log], total: 1 }],
  [/^\/admin\/admins$/, [{ id: 'a1', email: 'owner@example.com', isSuper: true, active: true, role: null, totpEnabled: true, createdAt: iso, lastLoginAt: iso }]],
  [/^\/admin\/roles$/, [{ id: 'r1', name: 'Support', pages: ['users'], adminCount: 0 }]],
  [/^\/admin\/invites$/, []],
  [/^\/admin\/pages$/, [{ key: 'users', label: 'Users' }]],
  [/^\/admin\/audit$/, { items: [{ id: 'au1', adminId: 'a1', adminEmail: 'owner@example.com', action: 'POST /admin/users/:id/block', target: { id: ID }, detail: { reason: 'x' }, ip: '1.2.3.4', createdAt: iso }], total: 1 }],
];

export const USER_ID = ID;
