# 5. AI bill check: our OpenAI and Claude costs against their bills

**Goal:** every AI cost the admin panel shows (System cost, Usage, the Plans calculator) is proven against what OpenAI and Anthropic actually billed, day by day and model by model, the same way item 1 did for Apify.

## Today

- An AI call's cost is worked out the moment it ends: tokens × our price table (`usage/pricing.ts` for OpenAI, `PRICE` in `extension/v3/v3-session.service.ts` for Claude). The price table was never compared with a bill.
- Found on 1 Dec 2026 by comparing with the official price pages:
  - Claude Sonnet 5.5 cache reads were priced at $0.20 per million tokens; the real price is $0.10. Fixed for new calls the same day. Old apply rows still carry the old price.
  - OpenAI bills cached input at a quarter of the input price (gpt-4.1 family). We do not record cached tokens, so we charge them at the full price.

## The change

1. **Live pull from the providers, once a day** (and on demand from the admin page):
   - OpenAI, with `OPENAI_ADMIN_KEY`: the organization Costs API (daily USD per line item) and Usage API (tokens per model, cached input included).
   - Anthropic, with `ANTHROPIC_ADMIN_KEY`: the Usage and Cost Analytics API (daily USD and tokens per model, cache reads and writes included). Raef's Claude account is an individual one, which has no admin keys: this stays off until he turns it into a team organization.
   - Days are stored as the bill reports them (UTC), per provider and model, in a small `ProviderBillDay` table.
2. **Upload, until the keys exist:** a super admin uploads the usage or billing export from the OpenAI or Claude dashboard (CSV or JSON). The page shows what it read before saving. Uploaded days are marked "upload"; a live pull for the same day replaces them.
3. **Comparison page ("AI bills")**, per provider, day and model: our recorded cost against the bill, the difference in $ and %, flagged red when more than 2% off. Tokens side by side where the bill has them, so a wrong price per token shows (same tokens, different $ = wrong price; different tokens = calls not recorded).
4. **Fixes in our recording:**
   - OpenAI calls record their cached input tokens and are priced with the cached rate.
   - Claude apply rows recorded before the Sonnet cache fix are corrected once (cache reads × $0.10 less), marked, and the admin's daily totals rebuilt for those days.

## Safety

- Read only against OpenAI and Anthropic. The admin keys stay on the server: never sent to the browser, never logged.
- Seekers' balances never change; only our cost record.
- Upload and "pull now" are super admin only and go into the audit log.
- A missing key turns that provider's pull off; nothing else changes.

## Limits to know

- The bills cover the whole OpenAI organization / Claude account. Other projects or keys there add cost we did not record: optional `OPENAI_BILL_PROJECT_IDS` limits the OpenAI pull to Plato's projects.
- Providers' data lands within a few hours, up to a day: the latest day is compared only once the bill has it.

## Files

| File | Change |
| --- | --- |
| `prisma/schema.prisma` | `ProviderBillDay` |
| `costs/ai-bills.ts` | Pull clients (OpenAI, Anthropic), file parser, comparison |
| `costs/ai-bill.service.ts` | Daily pull, upload, one-time Claude cache-price fix |
| `costs/costs-admin.controller.ts` | `GET bills`, `POST bills/pull`, `POST bills/upload` (preview, then save) |
| `usage/usage.ts`, `usage/pricing.ts`, `discovery/rerank.ts` | Cached input recorded and priced |
| admin `pages/AiBills.tsx`, nav, router | The page |

## Manual test

1. With `OPENAI_ADMIN_KEY` set, start the backend: the log shows "AI bill pull: openai N day(s)".
2. Admin → AI bills: OpenAI, 14 Nov – 1 Dec: each day's bill next to our recorded cost; differences over 2% in red.
3. Upload a CSV export from the Claude Console usage page: the preview lists days, models and $; save, and Anthropic rows appear marked "upload".
