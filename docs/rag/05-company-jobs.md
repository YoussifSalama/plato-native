# 5. Jobs from the companies a seeker follows

**Goal:** following Orange, Google, Microsoft or Vodafone shows their open jobs, in the seeker's countries.

## Before

The company crawler read only free public boards (Greenhouse, Lever, Ashby, SmartRecruiters). Big companies run their own career sites, so it found nothing for them.

## Chosen: LinkedIn (1 Dec 2026)

Fantastic Jobs (by domain) was exact but costs $0.012 a job. LinkedIn costs $0.001 a job, so it was chosen.

1. A followed company whose free boards return nothing: one LinkedIn call with the company name as keywords and the follower's country (top 2 countries of its followers).
2. Up to 25 jobs a call. Only jobs whose company matches the followed company are kept (LinkedIn's keyword search also returns other companies).
3. Kept jobs are stored like search results, so they show on Following, in digests and in searches.
4. A new follow is visited at once; then on the crawler's normal rounds.

## Safety

- `COMPANY_LINKEDIN_DAILY_CAP` (default 200 calls a day). `COMPANY_LINKEDIN=off` turns it off.
- No Apify token or Apify down: free boards only, as before.

## Cost

$0.025 a call (25 jobs × $0.001), paid even when no job is kept. At most $5 a day with the cap. On the pricing slides under Following.

## Tried on local (1 Dec 2026)

- BlackStone eIT, Egypt: 25 returned, 1 its own, indexed.
- Jobgether (a job aggregator): 0 its own, nothing stored (correct).
- Earlier check: Orange 20 of 24 own, Vodafone 10 of 25.

## Files

| File | Change |
| --- | --- |
| `discovery/adapters/linkedin.adapter.ts` | `companyJobs(company, key, place)` |
| `insights/company-crawler.service.ts` | LinkedIn when free boards are empty; daily cap; `visitNow` |
| `insights/insights.service.ts` | Visits a company right after a new follow |

## Manual test

1. Set your country to Egypt and follow Orange and Vodafone.
2. Within a minute, their cards on Following show open roles.
3. Their jobs appear in the next digest and in a search for matching titles.
