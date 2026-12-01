# 3. Apply: give Claude the saved answers that fit this job

**Goal:** Plato asks the seeker less often, because Claude sees the saved answers that matter for this job, not just the newest ones.

## Today

The seeker's saved answers (up to 300) are kept, but Claude sees only the **newest 40** (`profile-summary.ts`, `slice(-40)`). An answer given 50 forms ago ("Notice period: 1 month") is invisible to Claude, so it asks the seeker again. Since item 0, the form then opens pre-filled with the old answer, but the seeker is still interrupted.

## The change

When an application starts, choose which 40 answers Claude sees:

1. **20 newest**, as today: recent facts stay in.
2. **20 most relevant to this job**: the saved questions closest in meaning to the job's title and posting (one vector search, the same store as item 0).
3. No duplicates between the two halves; the same "Answered before" lines and format Claude already reads, so the prompt rules do not change.

The list is fixed when the application starts, so Claude's prompt cache keeps working.

## Safety

- Same number of lines (40) and same format: Claude's prompt and the answer check (`review.ts`) do not change.
- Vector store off, or the search fails: the newest 40, exactly as today.
- Nothing is sent to the site without Claude's usual flow: this only changes what Claude can read.

## Cost and time

- One embedding of the job text, about **$0.00002** per application. Prompt size unchanged.
- Fewer questions to the seeker means fewer steps in some applications: a small saving, not the main point.

## Files

| File | Change |
| --- | --- |
| `extension/profile-summary.ts` | Takes the list of answer keys to show, instead of the newest 40 |
| `extension/candidate.service.ts` | Picks 20 newest + 20 closest to the job (`semantic.similarAnswers` by job text) |
| `semantic/semantic.service.ts` | `answersFor(seekerId, text, k)`: the k closest saved questions |

## Manual test

1. Have 50+ saved answers (each answer typed in a form is saved).
2. Apply to a job whose form asks something you answered long ago, worded differently.
3. Claude fills it without asking you; the review list shows the field with source "answer".
