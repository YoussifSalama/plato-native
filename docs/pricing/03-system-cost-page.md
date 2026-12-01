# 3. Admin "System cost" page: what Plato costs, live, step by step

**Goal:** the pricing slides, inside the admin panel and always up to date. Raef reads what each step of a seeker's journey costs us, from real usage, and prices plans from it.

## Today

The numbers live in a slide deck written by hand. They go stale with every price or feature change, and the first version was wrong because it was not checked against the bills.

## The page

Last 30 days by default (date range picker). Sections in the order a seeker goes through Plato:

| Section | What it shows | From |
| --- | --- | --- |
| Sign-up | Reading the CV, setting preferences: cost each, cost per new account | AI usage rows (`onboarding.*`) |
| Search | Cost per search: average, median, 90th percentile, most expensive; AI part (titles, sentence, re-rank) | Each search's own usage rows (`discovery_run_id`) |
| Search platforms | Per platform: calls, $ per call, $ per 1,000 jobs | Apify rows, bill-accurate since item 1 |
| Apply (extension) | Cost per application: average, 90th percentile, most expensive; Claude steps per application; cost per application actually sent | `extension.v3.turn` rows grouped by application |
| Tailored resume | Cost per resume built | `resume.*` rows |
| Following | Company follows: LinkedIn calls, cost per call, total | Apify rows tagged `company-follow` |
| Monthly services | Hostinger, SendGrid, GoDaddy, Cloudflare R2... and the monthly total | Typed in by a super admin |

Every number says where it comes from: **measured** (and from how many events), or **price table** (Apify runs from before 31 Oct, which Apify no longer keeps).

## Monthly services

A small table on the page: name, USD per month, note. Only a super admin adds, edits or removes a row; every change lands in the admin audit log. The monthly total is what the Plans calculator starts from as "fixed monthly cost" (it can still be overridden there).

## Safety

- Read-only except the monthly services table.
- A section with no events in the range says "No data in this range", never $0.

## Files

| File | Change |
| --- | --- |
| `prisma/schema.prisma` | `MonthlyService` model |
| `costs/system-cost.service.ts` | New: the sections above |
| `costs/costs-admin.controller.ts` | New: `GET /admin/costs`, monthly services CRUD (writes super admin only) |
| `discovery/apify.service.ts`, `linkedin.adapter.ts` | Company-follow LinkedIn calls tagged `company-follow` |
| `credits/plans.service.ts` | Calculator data carries the monthly services total |
| admin `pages/SystemCost.tsx`, `Plans.tsx`, router, nav | The page; the calculator's fixed cost starts from the total |

## Manual test

1. Admin → System cost: every section shows numbers with "measured, N events".
2. Add "Hostinger VPS", $12.99: the monthly total updates; Plans → calculator's fixed monthly cost starts at the total.
3. Run a search: within a minute the search section's count goes up by one.
