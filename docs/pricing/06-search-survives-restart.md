# 6. A search survives a server restart

**Status:** decided 2 Dec 2026, to plan and build later.

## The problem

When the server restarts during a search (a deploy, a crash, or a code reload on local), the search is marked "Interrupted by a server restart". The Apify runs it had already started keep running and Apify bills them, but their jobs are thrown away.

Measured on local, 2 Dec 2026: one interrupted search, 6 Apify runs, $1.07 paid, 0 jobs kept. On production this happens at every deploy that lands during a search.

## The change (to plan)

- Each Apify run the search starts is saved with the search, before waiting for it.
- After a restart, an interrupted search is picked up again: runs that finished are read from Apify (their results stay there), runs still going are waited for, and the search finishes as usual.
- The seeker is charged for the results read, as today. A search that cannot be resumed charges nothing and says so.
