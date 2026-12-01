# 1. Apply: the tailored resume never blocks an application, and is kept

**Goal:** when a seeker applies with "tailored resume" from the extension, the resume is always made (true facts only), saved with the job, and shown to the seeker, so no application stops on it and none is paid for twice.

## Today

- The extension asks for the resume through `extension/resume-file.service.ts`. With no approved resume for that job, it calls the resume engine directly (`engine.build`, mode `auto`).
- The engine stops when the job asks for a skill the profile does not show (`resume-engine.service.ts:176`, "skill gaps"). The service turns that into an error, the upload fails, and Claude is told to stop: the application ends **BLOCKED**. Claude's steps up to that point are paid for. Most jobs ask for at least one skill a profile does not list, so this hits most tailored applications.
- A resume that does get built is uploaded and thrown away: it is not saved, so the seeker never sees what was sent in their name, and applying again to the same job builds it again (2 OpenAI calls and a render).
- The Tailor screen (`career/career-resumes.service.ts`, `forJob`) already does this right: it builds once per job, saves it as a job resume (`CareerResume` with `job_id`), and can build past the gaps (`ignoreGaps`). The extension does not use it.

## The change

1. **The extension uses the same path as the Tailor screen** (`forJob` logic), in this order:
   - a resume for this job the seeker approved → that exact file (as today);
   - else the latest resume already made for this job → that file, no new build;
   - else build one **past the gaps** (`ignoreGaps: true`), save it as the job's resume, and upload it.
2. **Gaps never become false claims.** Building past the gaps only means the missing skills are left out; the claims check still drops any line not backed by the seeker's real facts.
3. **The seeker sees it.** The application's history (the apply history on each job, added on 29 Nov) links to the resume that was sent. It also shows on the job's Tailor screen, where the seeker can edit and approve it for next time.
4. If the build itself fails (OpenAI down), fall back to the profile resume rather than stopping, and note it in the history.

## Safety

- No invented skills: same claims check as every tailored resume.
- An approved resume always wins; Plato never overwrites what the seeker approved.
- A resume is built once per job: no repeat cost.

## Cost

- Fewer BLOCKED applications: the Claude steps already spent on them are no longer wasted.
- One tailoring per job instead of one per attempt (about $0.004 each on gpt-4.1-mini).

## Files

| File | Change |
| --- | --- |
| `extension/resume-file.service.ts` | Reuse a saved job resume; else build past gaps and save it; fallback to the profile resume |
| `career/career-resumes.service.ts` | `forJob` usable by the extension with a seeker id (not only a user id) |
| apply history (batch item detail) | Records which resume was sent; the FE links to it |

## Manual test

1. Pick a job that asks for a skill your profile does not list. In the extension choose "tailored resume" and apply (dry run).
2. The application is not blocked; the uploaded resume is saved with the job.
3. The job's apply history links to the resume; the Tailor screen shows it.
4. Apply to the same job again: the same file is used, no new build (no new OpenAI calls in Usage).
