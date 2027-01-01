# Plato Admin — API contract

Single source of truth for the backend (`plato-native-be`) and the admin panel (`plato-admin`).
Change it only together on both sides.

All routes live under `/admin` on the existing API. JSON in, JSON out. Errors use Nest's
default shape: `{ statusCode, message, code? }`.

## Session

- Full session: httpOnly cookie `plato_admin` (JWT, `aud: "plato-admin"`, 12h, SameSite=Lax,
  Secure in production). Separate from the seeker cookie; the seeker guard must never accept it
  and the admin guard must never accept a seeker token.
- Half-way state (password OK, TOTP not done yet): httpOnly cookie `plato_admin_pending`
  (JWT, `aud: "plato-admin-pending"`, 10 min, claim `step: "totp" | "totp_setup"`). Max 5 wrong
  codes per pending token, then it is dead.
- The guard reloads the admin from the DB on every request (active, role pages, `sessions_valid_after`),
  so deactivation and role edits apply at once.
- CORS: origin `ADMIN_URL` with credentials, for `/admin/*` only.
- New env: `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_KEY`, `ADMIN_URL`. `ADMIN_REPORT_KEY` / `x-admin-key` is removed.

## Error wording (security rule from the owner)

Auth errors never tell the caller whether an email exists, whether the password was wrong,
or whether an invitation exists. One message for every auth failure:
`401 { message: "Something went wrong. Check your details and try again." }`.
Equal timing (compare against a dummy bcrypt hash when the email is unknown). Rate limit
signup/login/totp/super-reset by IP and by email.

The only distinct responses, and only after the password is proven:
- `403 { code: "INACTIVE", message: "Your account is not active yet. Ask an admin to activate it." }`
- `{ next: "totp" | "totp_setup" }`

## Pages (permission keys)

`GET /admin/pages` → `[{ key, label }]`

Keys: `dashboard`, `usage`, `plans`, `costs`, `credits`, `users`, `logs`, `health`.
`admin` (admins, roles, invites, Fantastic Jobs) is super-admin only and never grantable to a role.
Every admin endpoint declares its page with `@AdminPage('<key>')`; super admin passes all.

## Auth

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/admin/auth/signup` | `{ email, password, superKey?, inviteToken? }` | see below |
| POST | `/admin/auth/login` | `{ email, password }` | `{ next: "totp" \| "totp_setup" }` + pending cookie, or 403 INACTIVE, or 401 generic |
| GET | `/admin/auth/totp/setup` | (pending cookie, step totp_setup) | `{ otpauthUrl, secret }` (secret kept as pending on the admin until verified) |
| POST | `/admin/auth/totp/verify` | `{ code }` (pending cookie) | sets `plato_admin`, clears pending, returns `Me` |
| POST | `/admin/auth/logout` | | `{ ok: true }` — clears the cookies **and** ends every session of this admin on the server (`sessions_valid_after`), so a copied token is dead too |
| GET | `/admin/auth/me` | | `Me` |
| POST | `/admin/auth/super-reset` | `{ email, superKey, newPassword? }` | `{ ok: true }` — clears the super admin's TOTP (and sets the password if given). Generic 401 on any mismatch. |

Signup rules:
1. `email === SUPER_ADMIN_EMAIL` (case-insensitive):
   - no `superKey` → `200 { next: "super_key" }` (the panel then shows a key field and resubmits).
   - key wrong (timing-safe compare) or a super admin already exists → generic 401.
   - key right → create the super admin, active, `is_super: true` → `{ next: "totp_setup" }` + pending cookie.
2. `inviteToken` given: token (stored as sha256) valid, unexpired (3h), unused, email matches →
   create admin `active: false`, role from invite, mark invite used → `{ next: "pending_activation" }`.
3. No token: newest unused invite for that email (expired or not — the owner wants the role kept) →
   same as 2.
4. Anything else → generic 401.

`Me = { id, email, isSuper, active, role: { id, name } | null, pages: string[] }` (`pages` = all keys + `admin` for super).

TOTP: RFC 6238, SHA-1, 6 digits, 30 s, ±1 step window, issuer `Plato Admin`. Mandatory for every admin. A code works once: its time step is claimed atomically on the admin (`totp_last_step`), so a replay is refused on every API instance.

## Admin section (super only)

| Method | Path | Body | Result |
|---|---|---|---|
| GET | `/admin/admins` | | `[{ id, email, isSuper, active, role, totpEnabled, createdAt, lastLoginAt }]` |
| PATCH | `/admin/admins/:id` | `{ active?, roleId? }` | admin row. Cannot change the super admin. |
| POST | `/admin/admins/:id/reset-2fa` | | `{ ok }` — next login re-runs QR setup; bumps `sessions_valid_after` |
| GET | `/admin/roles` | | `[{ id, name, pages, adminCount }]` |
| POST | `/admin/roles` | `{ name, pages }` | role |
| PATCH | `/admin/roles/:id` | `{ name?, pages? }` | role |
| DELETE | `/admin/roles/:id` | | `{ ok }` — 409 if admins still use it |
| GET | `/admin/invites` | | `[{ id, email, role, status: "pending"\|"used"\|"expired", expiresAt, createdAt }]` |
| POST | `/admin/invites` | `{ email, roleId }` | invite; emails `${ADMIN_URL}/signup?invite=<token>` |
| POST | `/admin/invites/:id/resend` | | invite — new token, new 3h window |
| DELETE | `/admin/invites/:id` | | `{ ok }` revoke |

## Dashboard — page `dashboard`

Days everywhere in the panel are calendar days in `ADMIN_TZ` (default `Africa/Cairo`, summer time included): a
bare `from`/`to` date is that whole day there, and every `byDay` / `day` is bucketed there.

`GET /admin/overview?from&to` →
```
{ users: { total, new, verified, blocked, activeInRange },
  revenue: { plansMonthlyUsd, paidUsers, mode, netUsd, payments },   // netUsd = money received through Stripe, refunds off; plansMonthlyUsd = list price of the plans accounts are on (hand-set ones too)
  costUsd, costMonthlyRunRateUsd,                               // the range's cost, and scaled to 30 days
  byProvider: [{ provider, costUsd }],
  applications: { total, submitted, failed },
  errors: { server, outOfTokens, client, extension },           // 5xx (ours) | 402 | other 4xx | extension client reports
  perActiveUser: { costUsd, tokens },
  searches: { total, avgCostUsd, avgTokens, avgDurationSec },
  previous: { from, to, signups, active, costUsd, applications, errors, searches, perActiveUser },  // same length, just before
  changes: { signups, active, costUsd, searches, avgSearchCostUsd, avgSearchSec, costPerActiveUser, applications, serverErrors },  // 0.12 = +12%, null = nothing to compare
  byDay: [{ day, signups, active, costUsd, searches }],
  funnel: [{ key, label, count, ofSignups, ofPrevious }],      // signup → verified → onboarded → searched → applied → interview, for signups in the range
  topUsers: [{ userId, email, name, plan, costUsd, priceUsd, cost30dUsd, loss }] }
                                                                // cost30dUsd: last 30 days whatever the range; loss: cost30dUsd > max(priceUsd, 1)
                                                                // (panel falls back to costUsd > max(priceUsd, 1) when a server does not send them)
```
"Active" = did anything that day: usage events, chat, applications, searches, page visits (one definition everywhere).

| Method | Path | Result |
|---|---|---|
| GET | `/admin/attention` | `[{ kind, severity: "high"\|"medium", title, detail, link }]` — 5xx spike (24 h vs the week before), searches stuck > 15 min, a provider's 24 h spend > 2× its daily average, seekers costing more than their plan (30 days), seekers who ran out of tokens this week and bought nothing |
| GET | `/admin/retention?weeks=8` | `[{ week, users, weeks: [share \| null] }]` — signup-week cohorts (Monday, `ADMIN_TZ`) and the share active in each week after |

Heavy reads (overview periods, activity, retention, attention, searches) are cached in memory for 60 s per process.

Costs for finished days come from `usage_daily` (usage-rollup.service.ts: summed with `$merge` an hour after each
`ADMIN_TZ` day ends, hourly, only ever adding new days); today and partial days at a range's edges are read from
`usage_events`. A day not rolled up yet is read raw, so the answer is the same either way. `USAGE_ROLLUP=off` turns it off.

Alerts: hourly, whatever `/admin/attention` returns is emailed to `SUPER_ADMIN_EMAIL`, each kind at most once per
day (`admin_alerts`, unique `kind + day`, so restarts and other instances never resend; a failed email frees the
day for the next pass). `ADMIN_ALERTS=off` turns it off; needs SendGrid.

## Usage — page `usage`

Providers come from `UsageEvent`: `anthropic` (model `claude-*`), `openai` (model `gpt-*`, `o*`,
`text-embedding-*`, realtime/voice), `fantastic` (feature `discovery.ingest`: jobs pulled from Fantastic Jobs ×
the plan's price per job; the plan itself is a fixed monthly bill, so this is the value of the jobs pulled, never
added on top of the subscription), `other`. Apify is gone: old `discovery.apify` rows stay in the data and the
totals, and the panel leaves them out of "By feature" lists.

| Method | Path | Result |
|---|---|---|
| GET | `/admin/usage/overview?from&to` | `{ totalCostUsd, events, byProvider: [{ provider, costUsd, events }], byFeature: [{ feature, costUsd, events }], byDay: [{ day, costUsd, byProvider: { [p]: usd } }] }` |
| GET | `/admin/usage/providers/:provider?from&to` | `{ provider, totalCostUsd, events, byModel: [{ model, costUsd, inputTokens, outputTokens, events }], byFeature: [...], byDay: [{ day, costUsd }], topUsers: [{ userId, email, costUsd, events }] }` |
| GET | `/admin/usage/users?from&to&q&page&sort` | `{ items: [{ userId, email, name, plan, costUsd, events, tokensSpent }], total }` |
| GET | `/admin/usage/users/:userId?from&to` | per-user version of overview |
| GET | `/admin/usage/searches?from&to&userId&status=done\|failed\|running&sort&page` | `{ summary, items: SearchRow[], total }` (below) |

Searches: every job search (DiscoveryRun) in the range, **counts and money only, never the query**.
`SearchRow = { id, userId, email, name, plan, startedAt, finishedAt, durationSec, status: "DONE"|"FAILED"|"RUNNING", fetched, shortlisted, costUsd, tokens, events, byProvider: { [p]: usd }, attribution: "exact"|"estimated"|"none" }`.
Cost = the usage events tagged with the run (`UsageEvent.discovery_run_id`, set by `withDiscoveryRun`); tokens = their
`consume` ledger rows. Runs from before tagging: their `discovery.*` events matched by user and time window ("estimated").
`summary = { searches, done, failed, running, searchers, searchesPerSearcher, totalCostUsd, totalTokens, avgCostUsd, p50CostUsd, p90CostUsd, avgTokens, avgDurationSec, p50DurationSec, p90DurationSec, avgFetched, avgShortlisted, costPerShortlistedUsd, estimated }`
(averages over finished searches, all statuses, whatever `status` filters the list to). `sort` = `[-]startedAt` (default `-startedAt`), `costUsd`, `tokens`, `durationSec`, `shortlisted`.

## Fantastic Jobs — page `admin` (super only)

The panel page `/fantastic` (it replaced Platforms; the `/admin/platforms` endpoints have no page and are super admin only).

| Method | Path | Result |
|---|---|---|
| GET | `/admin/ingest/status` | below. Reads our database only, never calls Fantastic |
| GET | `/admin/ingest/preview` | calls the paid Fantastic API (two requests a pull): the panel never opens it on its own |
| POST | `/admin/ingest/backfill` `{ pull?, feed?, maxJobs?, force? }`, `/admin/ingest/nightly`, `/admin/ingest/restore` | `202 { started: true }`; 409 while a run is going or the engine is off (not used by the panel) |

```
{ mode: "off"|"manual"|"on", running, locked,
  subscriptionUsd,                                              // the plan's price this month (new; panel shows "—" until sent)
  usage: { jobsThisRequest, jobsRemaining, jobsLimit, requestsRemaining, requestsLimit, nextBillingDate, at } | null,  // Fantastic's own headers, last answer
  budget: { left, monthlyCap, safetyMargin, fetchedThisCycle },
  cycle: { start, end },
  backfills: [{ pull, feed: "ATS"|"JB", state: "RUNNING"|"DONE"|"FAILED"|"CAPPED"|"NOT_STARTED", cursor, lastRunAt, watermark }],
  jobs: [{ feed, open, expired }],
  runs: [{ id, kind: "BACKFILL"|"NIGHTLY"|"EXPIRED"|"MODIFIED", pull, feed, status, requests, fetched, created, updated, skipped, expired, error, started_at, finished_at }] }   // last 30
```
`pull` is the country pull's key (`egypt`, `saudi-arabia`, `united-arab-emirates`); `ATS` = company career sites,
`JB` = LinkedIn. The page's "value of jobs pulled" comes from `/admin/usage/providers/fantastic?from=<cycle.start>`.

## Plans — page `plans`

Plans and top-ups move from the constants in `credit-prices.ts` to a DB collection. The constants
stay as the defaults used when the collection has no row for a key (no seed script).

`Plan = { key, kind: "plan" | "topup", label, tokens, priceUsd, priceQuarterUsd, priceYearUsd, active, description, badge, createdAt, updatedAt }`
(`priceQuarterUsd` / `priceYearUsd`: the whole price of a plan paid for 3 months / a year at once, `null` = not sold that way; tokens still come monthly)
(`createdAt`/`updatedAt` are `null` for a default that has no stored row)
(`tokens` = monthly grant for a plan, pack size for a top-up). `free` cannot be deleted or priced.

| Method | Path | Result |
|---|---|---|
| GET | `/admin/plans` | `{ items: Plan[], usdPerToken }` — page `plans` **or** `credits` (the Credits page's plan / pack pickers) |
| POST | `/admin/plans` | `Plan` (key: `^[a-z0-9_]{2,20}$`, unique) |
| PATCH | `/admin/plans/:key` | `Plan` |
| DELETE | `/admin/plans/:key` | `{ ok }` → sets `active: false` (accounts on it keep working) |
| GET | `/admin/plans/calculator?from&to` | `{ usdPerToken, plans: [{ key, users, avgTokensUsed, p50TokensUsed, p90TokensUsed, avgCostUsd }], perFeature: [{ feature, avgTokensPerEvent, avgCostUsdPerEvent }], providerCostShare: [{ provider, share }] }` |

The panel computes the live calculator from this: for a price P and grant T →
cost if fully used `T × usdPerToken`, expected cost at avg/p90 usage, margin, break-even users,
and "what T buys" = `T / avgTokensPerEvent` per feature.

## Credits — page `credits`

Existing endpoints keep their paths, switch guard to the admin session:
`GET /admin/credits/report`, `GET /admin/credits/:user`, `POST /admin/credits/:user/adjust`,
`POST /admin/credits/:user/plan`, `POST /admin/credits/:user/topup`.
New: `GET /admin/credits/:user/ledger?page` → `{ items: CreditLedger[], total }`.
`GET /admin/credits/ledger?kind&manual=1&q&from&to&page` → `{ items: (CreditLedger & { email, name })[], total, totals: [{ kind, amount, count }] }`
— every movement across seekers (the Credits page); `kind` = comma list, `manual=1` = only what an admin did, `q` = seeker
email or name. One seeker's account and the adjust / plan / top-up actions are on their user page.
Every write records the acting admin id in the ledger `meta.admin`.

## Users — page `users`

Schema: `User.blocked_at DateTime?`, `User.blocked_reason String?`. A blocked seeker cannot log in
and every existing session is refused (`403 { code: "BLOCKED", message: "Your account is blocked. Contact support." }`).

| Method | Path | Result |
|---|---|---|
| GET | `/admin/users?q&status=all\|verified\|unverified\|blocked&plan&joined=<days>&active=1&loss=1&page&sort` | `{ items: [{ id, name, email, createdAt, verified, blocked, plan, balance, lastActiveAt, costUsd }], total }` |
| GET | `/admin/users/:id/analytics?from&to` | `{ user: { id, name, email, createdAt, verified, blocked, blockedReason, plan, balance }, activity: { lastActiveAt, activeDays, activeDaysByWeek: [{ week, days }], events }, features: [{ feature, events, costUsd }], searches: { total }, applications: { total, byStatus: {...}, byEngine: {...} }, chat: { threads, messages }, browsers: [{ label, version, lastUsedAt }], mailbox: { provider, status, lastSyncAt } \| null, spentTokens, costUsd, profile: { headline?, yearsExperience?, cvFile? } }` |
| GET | `/admin/users/:id/engagement?from&to` | `{ user: { id }, trackedSince, timeInApp: { seconds, activeDays, avgSecondsPerActiveDay, byDay: [{ day, seconds, views }] }, pages: [{ page, views, seconds }], planFit: PlanFit \| null, cost: { costUsd, avgActiveUserCostUsd, vsAverage } }` |
| POST | `/admin/users/:id/block` | `{ reason }` → user row |
| POST | `/admin/users/:id/unblock` | user row |
| POST | `/admin/users/:id/verify-email` | user row |
| POST | `/admin/users/:id/logout-all` | `{ ok }` |
| GET | `/admin/rate-limits?q` | `[{ limiter, key, hits, resetAt }]` — current limits (IP / user / email keys, shared by every API instance). **Super admin only** (page `admin`): it holds the panel's own sign-in limits |
| DELETE | `/admin/rate-limits?limiter&key` | `{ ok }` — super admin only |
| POST | `/admin/users/:id/clear-rate-limits` | `{ cleared: n }` — every limiter key tied to that user, email or last IPs |
| POST | `/admin/users/:id/reset` | user row — deletes all the seeker's data and files, keeps the sign-in; next login starts onboarding |
| DELETE | `/admin/users/:id` | `{ ok }` — the account, its data and files, gone as if it never signed up |

"Visits" = distinct days with any activity (usage events, chat messages, applications, searches).

Time in app and pages: the seeker web app posts `POST /activity { page, view?, seconds? }` (seeker session) on each
navigation and every 60 s while the tab is visible and the person was active in the last 5 min. Stored per user,
UTC day and page shape (`PageActivity`, "/applications/:id": no ids or query strings).
`PlanFit = { plan, grant, priceUsd, periodStart, periodEnd, used, toppedUp, balance, usedPct, projected, projectedPct, ranOut, daysLeft, verdict: "unused"|"enough"|"tight"|"short", advice }`
for the current billing period: `used` = consume tokens since `periodStart`, `projected` = that pace to `periodEnd`,
`ranOut` = 402 answers this period; short = ran out, bought a top-up, or projected > 100%; tight = projected ≥ 80%.

## System health — page `health`

`GET /admin/health` → `{ at, jobs, integrations, queues, server }` (types `SystemHealth` in `src/lib/types.ts`).
`jobs`: every background loop of the API with `state` `ok|running|waiting|failing|late|off`, problems first
(heartbeats in `job_heartbeats`; the list is `plato-native-be/src/modules/health/jobs.ts`).
`integrations`: `state` `ok|warning|down|off`. Checks are free and read-only, cached 60 s; Fantastic is read from
our own runs and never called.

## Logs — page `logs`

`ErrorLog = { id, platform: "web" | "extension" | "api", module, page?, method, path, status, code?, message, explanation?, data?, userId?, userEmail?, ip?, userAgent?, createdAt }`

- `platform`: `extension` for `/extension/*` routes and extension client reports, `web` when the
  request carries `x-plato-page` (the seeker web app sends it), else `api`.
- `module`: Nest controller's module (e.g. `chat`, `credits`, `extension`).
- `explanation`: a short plain sentence from the backend on why it happened (a known-cause map
  by status / exception / Prisma code, falling back to the message).
- `data`: query + redacted body (no password/token/secret/key/authorization/cookie fields, max 8 KB).
- Every response with status ≥ 400 is recorded, plus uncaught errors. Writing a log must never throw.

Extension client errors: `POST /extension/v1/errors` (extension auth) body
`{ message, code?, page?, stack?, data? }` → stored with `platform: "extension"`.
Apply stops already stored in `ApplyBatchItem.detail.stops` are shown in the extension views too
(`source: "apply"`).

| Method | Path | Result |
|---|---|---|
| GET | `/admin/logs?user&platform&module&status&q&from&to&sort=newest\|oldest&page` | `{ items: ErrorLog[], total }` |
| GET | `/admin/logs/groups?platform&module&status&q&from&to&sort=count\|last&page` | `{ startedAt, items: [{ platform, module, status, code, message, count, firstAt, lastAt, isNew, sampleId, method, path, explanation }], total }` — identical errors collapsed; `isNew` = first seen after this server started (a deploy) |
| GET | `/admin/logs/facets?platform` | `{ modules: [{ module, count }], statuses: [{ status, count }] }` |
| GET | `/admin/logs/:id` | `ErrorLog` |
| GET | `/admin/logs/extension/all?q&from&to&page` | `{ items: (ErrorLog & { source: "client" \| "server" \| "apply" })[], total }` |
| GET | `/admin/logs/extension/users?q&from&to&page` | `{ items: [{ userId, email, name, errors, lastAt, topCodes: [{ code, count }] }], total }` |
| GET | `/admin/logs/extension/users/:userId?from&to&page` | `{ user, items: [...same as extension/all] , total }` |

Retention: error logs expire after `ERROR_LOG_RETENTION_DAYS` (default 90, `0` = keep) through a Mongo TTL index
`error_logs_ttl` the API creates at boot (`prisma db push` drops it; the next start puts it back).

## Audit log — page `admin` (super only)

Every successful admin write (`POST`/`PATCH`/`PUT`/`DELETE` under `/admin`, not the sign-in steps), plus each finished
sign-in (`/admin/auth/totp/verify`) and super-key reset, is stored in `admin_audit_logs`: admin, route pattern
(`POST /admin/users/:id/block`), route ids, the body without secrets, IP, time.

| Method | Path | Result |
|---|---|---|
| GET | `/admin/audit?q&page` | `{ items: [{ id, adminId, adminEmail, action, target, detail, ip, createdAt }], total }` — `q` matches the admin's email or the action |

Pagination everywhere: `page` 1-based, 50 per page.

`sort` on list routes = a field name (ascending) or `-field` (descending), as the panel's tables send it:
`/admin/users` → `createdAt` (default `-createdAt`), `email`, `name`, `balance`, `costUsd`, `lastActiveAt`;
`/admin/usage/users` → `costUsd` (default `-costUsd`), `events`, `tokensSpent`, `email`.
`/admin/logs` keeps `sort=newest|oldest`.

## Cost math 26 Dec

Backend branch `admin-cost-be`. Only fields added or whose meaning changed. All USD.

**Fantastic counted once.** The Fantastic Jobs plan is a fixed monthly price (`fantasticSubscriptionUsd`, default 250).
Its share of a range = subscription × days / 30. `discovery.ingest` usage rows are the *value of the jobs pulled*
(fetched × $0.0025): shown apart, never added to a total that already has the subscription.
Apify rows (`discovery.apify`) are filtered out of every admin view (kept in the data).

Shared object `fantastic` = `{ subscriptionUsd, inRangeUsd, jobsPulledValueUsd, pulls }` (`inRangeUsd` is in the
total; `jobsPulledValueUsd` is not).

| Route | Change |
|---|---|
| `GET /admin/overview` | `costUsd` = AI/metered cost + Fantastic `inRangeUsd` (so `costMonthlyRunRateUsd` carries the full subscription, and `perActiveUser.costUsd` includes it). `byProvider` has a `fantastic` row (= `inRangeUsd`). New `fantastic`, `unpricedModels: [{ model, events, features[] }]`. `byDay[].costUsd` includes an even daily part of the subscription. `previous` has the same fields. |
| `GET /admin/overview` → `topUsers[]` | + `cost30dUsd` (last 30 days to now, whatever the range), `loss` = `cost30dUsd > max(priceUsd, 1)` (same rule as the Users `loss` filter and the attention item). `costUsd` stays the range's cost. |
| `GET /admin/attention` | spend item for provider `fantastic` reads "Fantastic Jobs pulled $X of jobs…" with link `/usage/fantastic`. Loss item uses the rule above. |
| `GET /admin/usage/overview` | `byProvider` + `byDay[].byProvider` carry `fantastic` (the subscription share); `byFeature` no longer lists `discovery.ingest`; new `fantastic`. |
| `GET /admin/usage/providers/:provider` | `provider` may be `fantastic` (`anthropic`, `openai`, `fantastic`, `other`). For `fantastic`: `totalCostUsd` = subscription share of the range, `byDay` / `byFeature` = value of jobs pulled per day / feature, `byModel: []`, `topUsers: []`, plus `fantastic` and `byDayIs: 'jobsPulledValue'`. |
| `GET /admin/ingest/status` | + `subscriptionUsd`, `subscriptionIsDefault` (true = nobody set it yet), `jobUsd` (0.0025, value per job pulled). |
| `GET /admin/costs/settings` | `{ fantasticSubscriptionUsd, paymentFeePct, paymentFeeFixedUsd, defaults: [keys still on default] }`. Page `costs`. |
| `PATCH /admin/costs/settings` | body: any of the three keys (numbers) → same shape. Page `admin` (super). Defaults: 250, 2.9, 0.30 (fee = assumption until the owner sets the real one). |
| `GET /admin/costs` | `signup.missing: string[]` (steps with no rows; `perAccountUsd` is the sum of the others, null only when none has data). `search.ai` adds `semantic.query`. `apply.stepsPerApplication` = Claude steps only; + `apply.scriptedStepsPerApplication { avg, max }`; + `apply.full { sent, perSentUsd, parts: [{ feature, n, totalUsd, perSentUsd }] }` (v3 steps + v3 CV + answer check + tailored CV + cover letter, over the applications sent). `apply.server` = the server apply worker (`apply.answers`, `apply.doctor`); `apply.olderEngine` = extension engines before v3. `resume` = resume-v2 and the template engine (`cv_template.*`): `features`, `made` (tailored CVs built), `perResumeUsd` (total ÷ made), `coverLetter { feature, n, avgUsd, totalUsd }`, `edits` (resume.analyze/write: "Suggest" in the CV editor). New `features: [{ key, label, totalUsd, features: [{ feature, n, avgUsd, totalUsd }] }]` for chat, guest, semantic, other. New `fantastic`, `settings`, `unpricedModels`. `monthly` + `fixedMonthlyUsd` (services + subscription; a service named like "Fantastic" is left out) + `fantasticListedAsService`. |
| `GET /admin/plans/calculator` | `fixedMonthlyUsd` = services + Fantastic subscription + free users' cost + no-seeker work (range scaled to 30 days); + `fixed { servicesUsd, fantasticSubscriptionUsd, freeUsersUsd, platformUsd }`, `fantasticListedAsService`, `paymentFee { pct, fixedUsd, assumed }`, `rangeDays`. `plans[]` + `avgCostUsdMonthly`, `p90CostUsdMonthly`, `usdPerTokenSpent` (recorded USD ÷ tokens charged). + `bundles: [{ key: 'application' | 'search', label, n, tokensEach, costUsdEach }]` (what tokens buy: whole sent applications incl. failed attempts, whole searches). `perFeature` no longer lists Fantastic rows. |
| `GET /admin/credits/report` | no 50,000-row cap: summed and ordered in Mongo. `features` leave out Apify and Fantastic rows; + `fantastic { subscriptionUsd, jobsPulledValueUsd, pulls }`. `users` = top 50 by cost. |

**Unpriced models.** One AI price table (`plato-native-be/src/modules/usage/pricing.ts`, OpenAI + Claude). A model not
in it is recorded with `cost_usd: null` (never another model's price, never a silent $0) and appears in
`unpricedModels` until a price row is added.

## Payments, applications and the closed Career (1 Jan 2027)

| Endpoint | What |
|---|---|
| `GET /admin/payments?status&kind&q&from&to&page` | Permission `credits`. `{ mode: off\|test\|live, totals: { payments, receivedUsd, refundedUsd, netUsd }, review, subscriptions: { active, failing, ending }, requests: [{ id, userId, email, kind, label, priceUsd, at }], items: [{ id, userId, email, kind, key, tokens, amount, refunded, currency, status, periodEnd, at }], total }`. `status` = applied, review (any date), refunded; `kind` = plan, topup. Read only. |
| `GET /admin/applications?status&engine&reason&q&userId&from&to&page` | Permission `users`. `{ totals: { sent, failed, waiting, working, closed }, reasons: [{ reason, count }], items: [{ id, userId, email, title, company, url, engine, status, reason, error, attempts, createdAt, sentAt }], total }`. `status` = one of the totals' keys; `engine` = extension, server. Never the answers or the files. |
| `GET /admin/overview` | `revenue: { plansMonthlyUsd, paidUsers, mode, netUsd, payments }` (`paymentsConnected` is gone). |
| `GET /admin/ingest/status` | `budget.perNight`: average jobs a night, last 7 nights. |

Career (`career.*`, `interview.*`, `quiz.*`, `assessments.*`) is closed: its old rows stay in the data and are left out of every number here, except the AI bills comparison, which must match what the providers billed.
