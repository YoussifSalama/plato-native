# 1. Fix the Apify costs already recorded

**Goal:** every Apify cost the admin panel shows (Usage pages, the Plans calculator) is what Apify actually billed, so Raef prices plans on real numbers.

## Today

- Until 1 Dec 2026, each Apify run's cost was saved the moment the run ended. Apify adds its pay-per-event charges a few seconds later, so the saved cost was too low. Example: LinkedIn saved $0.005 for a run Apify billed $0.025.
- Since 1 Dec the cost is read again after one minute, so new runs are right. The old rows are still wrong.
- Local database: 809 Apify rows. The 687 rows since 31 Oct are saved as $6.30 in total. Apify billed far more over the same days (local and production together: $29.40 from 14 Nov to 1 Dec).
- The admin Usage pages and the Plans calculator add up these rows, so today they show Apify as much cheaper than it is.

## The change

1. **A cost check inside the app.** It runs when the server starts, then every 6 hours. It goes through Apify rows not yet checked:
   - It finds the same run in Apify's own run list: same actor, same number of jobs, and the run ended up to 2 minutes before the row was saved.
   - It writes Apify's final billed cost into the row (`apify_usd`, `cost_usd`) and marks the row `cost_source: "apify"`.
2. **Runs Apify no longer keeps.** Apify keeps run history from 31 Oct only. For older rows (122 locally), the cost is rebuilt from the price table, which now matches the bill (start fee + price per job × jobs). Those rows are marked `cost_source: "price-table"`.
3. **New runs keep Apify's run id** in the row, so later checks match them exactly instead of by time.
4. **The admin Usage page says how sure each number is:** "N Apify costs read from Apify's bill, M estimated from the price table (runs before 31 Oct)".

## Safety

- **No seeker is charged again.** Only our cost record changes. Seekers' token balances and history do not change.
- It runs once per row. A row already marked is never touched again, so a restart repeats nothing.
- It only reads from Apify (its run list and run details), never starts a run.
- Production: the same check fixes production's rows after the next deploy. Nothing is run by hand on production.
- If Apify cannot be reached, it does nothing and tries again in 6 hours.

## Check that it is right

After it runs, the total of the checked rows for 14 Nov to 1 Dec (local and production together) must equal Apify's bill for that period ($29.40), to the cent. I will report that comparison before anything is sent to Raef.

## Cost and time

- $0: Apify's API is free to read. About 1,000 detail reads the first time, a few each day after.
- First run: a few minutes, in the background.

## Files

| File | Change |
| --- | --- |
| `usage/apify-cost-check.service.ts` | New: finds unchecked rows, matches them to Apify runs, writes the billed cost |
| `discovery/apify.service.ts` | Saves Apify's run id on each new row |
| `usage/admin-usage.controller.ts` + admin `UsageOverview.tsx` | The "read from bill / estimated" line |

## Manual test

1. Start the backend. The log shows "Apify cost check: N rows read from Apify, M from the price table".
2. Admin, Usage → Apify: the total goes up to the real figure, and the new line shows how many rows were checked.
3. Admin, Plans → calculator: the cost per plan rises to match.
