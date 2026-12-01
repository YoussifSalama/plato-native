# 4. Following: role alerts match by meaning

**Goal:** a role a seeker follows ("Frontend Engineer") also catches the same role under other titles ("React Developer", "UI Engineer"), so the Following page and digests find more of the right jobs.

## Today

A followed role matches a new job only when the job title holds the role's words (`alert-rules.ts`, the same title rule as search: "Frontend Engineer" finds "Front-end Developer", but not "React Developer"). That is why the Following page shows "0 new this week" so often.

## The change

When new jobs arrive (the alert scan that already runs on every new job):

1. Title rule matches: the job matches, as today.
2. Title rule does not match: compare the role with the job **by meaning** (the role's vector against the job's vector, both already in the store). A cosine of **0.45 or more** counts as a match.
3. The place and remote-only rules apply after, exactly as today.
4. Company alerts do not change: they match by company name only.

## Safety

- Only adds matches; never removes one the title rule finds.
- 0.45 is set for a short role name against a whole job posting (not the 0.92 of item 2). Set with `ALERT_MIN_SIM`.
- Vector store off: the title rule only, as today.
- Digest rules (closed or stale jobs dropped, once per job) do not change.

## Cost and time

- New jobs are embedded once anyway (search and backfill). One vector per followed role, cached. **About $0.**
- One Postgres query per followed role per scan batch.

## Files

| File | Change |
| --- | --- |
| `insights/alert-matcher.service.ts` | Per scan batch: embed new jobs if needed; for role alerts the title rule rejected, check meaning |
| `semantic/semantic.service.ts` | Reuses `similarity(text, jobIds)` |

## Manual test

1. Follow a role, for example "Frontend Developer".
2. Run a search that finds a "React Developer" or "UI Engineer" job.
3. After the next alert scan (a few minutes), that job is under the role on the Following page and in the next digest.
