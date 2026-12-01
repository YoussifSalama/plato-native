# 2. Merge the same job posted on several boards

**Goal:** one job shows once in a seeker's results, with the boards it was found on, and Plato never applies to it twice.

## Today

Two postings are the same job only when company, title and country match letter for letter (`dedupe.ts`). "Senior Backend Engineer (Node.js)" on LinkedIn and "Sr. Backend Developer – Node" on Bayt, same company, show as two jobs, and the seeker can apply to both.

## The change

At the end of each search, after ranking (the job vectors already exist then):

1. Group the run's matches by company (the normalized company key) and country.
2. In each group of 2 or more, compare the jobs' vectors in Postgres. Two jobs with a cosine of **0.92 or more** are the same job.
3. Keep one: the one on the company's own ATS (Greenhouse, Lever, Ashby, Workable), else the one with the longer description, the same rule as today's merge.
4. Mark the others on their match: `duplicate_of` = the kept job's id, and take them off the shortlist. They stay in the database; nothing is deleted.
5. The kept job's row shows **"Also on LinkedIn, Bayt"** with the other boards' names.
6. Apply: a job marked `duplicate_of` a job the seeker already applied to is refused as "already sent", like today's exact duplicates.

## Safety

- Only jobs at the **same company and country** are ever compared: two companies' similar jobs never merge.
- 0.92 is strict: a Junior and a Senior role at the same company stay apart. Set with `DEDUPE_MIN_SIM`.
- Vector store off: today's exact merge only, as now.
- A seeker's own action on a job (saved, hidden, applied) is never changed: an applied or saved job is always the one kept.

## Cost and time

- No AI call: vectors already exist, the comparison is one Postgres query per company group. **$0.**
- Under a second per search.

## Files

| File | Change |
| --- | --- |
| `prisma/schema.prisma` | `duplicate_of String?` on `JobSeekerJobMatch` |
| `discovery/dedupe-semantic.ts` (new) | Groups, compares in Postgres, picks the kept job, marks the others |
| `semantic/semantic.service.ts` | `pairs(ids)`: cosine of every pair in a small group |
| `discovery.service.ts` | Calls it after the re-rank; list responses carry `also_on` |
| `extension/batch.service.ts` | Refuses a duplicate of an applied job as `applied` |
| FE `results-view.tsx` | "Also on …" under the kept job |

## Manual test

1. Run a search that covers LinkedIn and another board (for example Egypt: LinkedIn and Bayt).
2. A job posted on both shows once, with "Also on Bayt" (or LinkedIn).
3. Apply to it, then try to pick its other copy in the extension: it is refused as already sent.
