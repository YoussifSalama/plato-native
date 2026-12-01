# 1. Re-rank the top results

**Goal:** the first jobs a seeker sees are the best fits, each with one line on why.

## Today

A search ends with one ranking: keywords (BM25) and meaning (embeddings) combined. That ranking reads words and vectors, not the job as a whole: a job can rank high because its words match, while its level, stack or role is off. The code already marks the spot: `discovery.service.ts`, "AI re-rank of the shortlist plugs in here".

## The change

After the current ranking, a small model reads the top 40 jobs against the seeker and puts them in order.

1. Take the 40 best shortlisted jobs of the run.
2. Send **gpt-4.1-mini** one request: the seeker (target roles, level, skills, recent work) and, per job, title, company, place and the first 600 characters of the posting.
3. It returns, per job: a fit score 0–100 and one short reason ("Your NestJS and payments work match; asks 5+ years, you have 3").
4. Save on each match: `ai_fit` (0–100) and `ai_reason` (text).
5. Results sort: re-ranked jobs first, by `ai_fit`; every other job after them, in today's order.
6. The result row shows `ai_reason` under the title, in place of the keyword line, when there is one.

## Safety

- The model only orders the jobs and explains them. It cannot add or remove jobs.
- If the call fails or times out (8 s), the search ends as today, with no re-rank.
- Off with `RERANK=off` in `.env`.
- A job id the model returns that is not in the 40 is ignored.

## Cost and time

- About 12,000 tokens in and 1,500 out per search: **≈ $0.007** on gpt-4.1-mini.
- Adds 3–6 seconds at the end of a search (the "ranking" step the user already sees).
- Added to the pricing slides under Search.

## Files

| File | Change |
| --- | --- |
| `prisma/schema.prisma` | `ai_fit Int?`, `ai_reason String?` on `JobSeekerJobMatch` |
| `discovery/rerank.ts` (new) | Builds the request, parses the answer, saves fit and reason |
| `discovery.service.ts` | Calls it after `rankMatches`, at the marked spot |
| `discovery.service.ts` `sortOrder('best')` | `ai_fit` first, then today's order |
| FE `results-view.tsx`, `lib/jobs/api.ts` | Shows `ai_reason` on the row |

## Manual test

1. Run a new search with a computer science CV.
2. The top results show a "why it fits" line under each title.
3. The order looks right to you: roles at your level and stack first.
4. With `RERANK=off` and a backend restart, the same search shows today's order with no reason lines.
