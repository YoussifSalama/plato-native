# 2. Admin "Platforms" page: switch search platforms on and off, see and approve their prices

**Goal:** from the admin panel, Raef can see every platform a search uses, what each one costs us, and switch any of them on or off. When Apify changes a price, he sees it and approves it before seekers pay the new price.

## Today

- Which platforms a search uses is set in the server's `.env` (`DISABLED_BOARDS=DICE,TALENT,GOOGLE_JOBS:EG,ARC,NODESK`). Changing it means editing the server and restarting.
- Prices are written in the code (`credits/credit-prices.ts`, checked against Apify's bill on 1 Dec 2026). Changing one means a code change and a deploy.
- The search estimate shown to seekers ("a search can cost up to…") is worked out from the dearest platform, even one that is switched off. That is why it says 8,000 tokens today.

## The page

One row per platform, 31 in all: 23 on Apify, plus LinkedIn's and the company career sites' feeds, plus 8 free ones (Greenhouse, Lever, Ashby, Workable, Remotive, Himalayas, RemoteOK, Jobicy).

| Column | What it shows |
| --- | --- |
| On / off | A switch. Off = no search calls this platform from the next search on. |
| Countries off | Optional: off in some countries only (today Google Jobs is off in Egypt). |
| Our price | Start fee + price per job: what seekers pay (in tokens) and what we use for estimates. |
| Apify's price now | Read from Apify once a day for our plan. Shown in red when it differs from ours. |
| Billed, last 30 days | From real runs (item 1): calls, jobs, $ per call, $ per 1,000 jobs. |
| Jobs that fit | From real searches: how many of its jobs matched and were shortlisted, so a platform that costs a lot and finds nothing stands out (like Arc.dev and NoDesk). |

Two actions:

1. **Switch on / off**, with a short reason.
2. **Approve new price**: when Apify's price changed, one click copies it into "Our price". Nothing changes for seekers until Raef clicks.

## Who can do what

- Admins with the "Platforms" page can see it.
- Only a super admin can switch platforms or approve prices.
- Every switch and approval goes into the existing admin audit log: who, when, before and after.

## How it works

- A new `SearchPlatform` table holds each platform's switch, countries off and price.
- On first start it is filled from today's values: the code price table and `DISABLED_BOARDS`. After that the table is the only source, and `DISABLED_BOARDS` is no longer read.
- The search reads the table from memory, refreshed every minute, so a switch applies to the next search without a restart. This is the same way plans already work.
- The seeker's search estimate uses only the platforms that are on. With Arc.dev and NoDesk off, it goes back down to a realistic number.

## Safety

- A platform switched off mid-search finishes that one call; the next search skips it.
- If the table cannot be read, the last known state stays in use. If it was never read, the code price table and `DISABLED_BOARDS` are used, as today.
- Apify's price is only shown, never applied by itself.
- For actors whose bill differs from their list price (NoDesk counts its start fee 4 times, Google Jobs bills 2 search pages a run), the page shows both. The "Billed" column is the one to trust.

## Not in this item

- AI model prices (OpenAI, Claude) are still in the code (`usage/pricing.ts`) and marked there as estimates. They need the same check against the OpenAI and Anthropic bills: that is a separate item.

## Cost and time

$0 to run: one Apify price read per platform per day (free API).

## Files

| File | Change |
| --- | --- |
| `prisma/schema.prisma` | `SearchPlatform` model |
| `discovery/platforms.service.ts` | New: the table, its memory copy, first fill, daily Apify price read |
| `discovery/platforms-admin.controller.ts` | New: list, switch, approve price (super admin), audit log |
| `discovery/adapters/boards.adapter.ts`, `ats-aggregator.adapter.ts`, `linkedin.adapter.ts`, free sources | Ask the service whether they are on |
| `credits/credit-prices.ts` | Prices and the "dearest" for estimates come from the service, enabled platforms only |
| admin `pages/Platforms.tsx`, router, roles | The page |

## Manual test

1. Admin → Platforms: 31 rows. Arc.dev, NoDesk, Dice and Talent.com are off; Google Jobs is off in Egypt.
2. Switch Bayt off, run a search: Bayt is not called (its card is not in the search's progress; a switched-off LinkedIn, career sites or free source shows 0 jobs). Switch it on again.
3. The seeker's search estimate is no longer 8,000 tokens.
4. The audit log shows the two switches with your name.
