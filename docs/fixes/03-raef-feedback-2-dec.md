# Raef's feedback, 2 Dec 2026: to-do

Source: `~/Downloads/WhatsApp messages — Follow to settings (1).docx` (8 screenshots).

| # | Bug / ask | Status |
|---|-----------|--------|
| 11 | Onboarding: unverified account stuck on "Reading your experience…", Continue disabled | **done** (uncommitted): free tokens granted at sign-up (old unverified accounts get them on next read); CV read (`onboarding.extract`, also Replace CV) is free; a failed read says "Press Continue to try again" |
| 1 | Applications row **Open** did nothing | **done**: it scrolled to a "Needs you" column removed on 30 Nov; now opens the application page |
| 2 | "Your searches" showed chats (Score / Tailor / Build my resume) | **done**: job searches only |
| 5 | Remove "Plato suggests" from Profile | **done**: panel, its data calls and its tour steps removed |
| 8 | "Try again" as a real button | **done** |
| 10 | Settings like his screenshot | **done** (uncommitted, checked against his screenshot 4 Dec): Account (photo upload/change/remove, name, email, phone, language, password "Last changed …", Save changes, Sign out), Plan and tokens, Plato Apply in Chrome; Notifications + Privacy below. New User fields: `password_changed_at`, `avatar_key`, `language`; photo routes `POST/GET/DELETE /auth/me/photo` (bytes checked, 5 MB) |
| 9 | Stopped batch → job stays "In progress / In your browser" | **done** (uncommitted, owner OK 4 Dec): Stop cancels an armed job when Plato never pressed Submit and the form is still on the page (reason `stopped_before_submit`, server-checked); claim now sends a live event to the Applications page. Extension needs a rebuild + reload |
| 7 | **Try again** doesn't retry | **done via 9**: the stuck job no longer blocks a new batch |
| 3 | Apply didn't offer to tailor the resume | **done** (owner OK 4 Dec): Apply on the site never asked (it used the extension's saved choice, default profile CV). The Apply modal now asks "Resume to send: My profile resume / One built per job", last choice preselected and saved as the extension's default; Tailor & apply review keeps its per-job choice |
| 4 | Pricing & plans page per Raef's design | **done** (uncommitted): his screen was item 13 / image14 of `Plato – Raef's Feedback List (30 Nov).docx`. `/tokens` rebuilt to it: title "Plans and tokens" + "Your plan" pill; left: Tokens you can use now (month bar, bought bar), Used this month, Recent activity; right: Plans (with "At your usage" box) and Top up; 4 Dec simplified per owner ("lighter, simpler"): full History, FAQ and (i) tips removed; Recent activity "See all" opens the rest in place. Waiting for a screenshot |
| 6 | Option to remove the resume "like this" | **done** (4 Dec): his line came with the Profile screenshot (master resume row: Preview / Download only). Resumes tab now has **Remove** on the master CV, with the same confirm and delete as Documents & browser. Tailored versions have no delete (no server route) |

Not checked in a browser yet (no local FE running): 1, 2, 5, 8, 10, 11.

## Questions

**Q1. Pricing screen.** Found 4 Dec in the 30 Nov feedback doc (done).

**Q2. Stop on a job waiting at Review (bugs 9 + 7).** Answered 4 Dec: change the rule (done). Cause: in review mode the job is "armed" before the review list shows, even though Submit was never pressed. Stop skips armed jobs (`plato-extension/src/panel/main.ts:1285`), the server refuses armed → cancelled (`batch-state.ts:66`, a deliberate rule: "once armed, nothing can cancel"), and the heartbeat keeps it alive. So it stays "In your browser", the batch never ends, and Try again on that job is refused as "already in progress" (`batch.service.ts:186`) while the modal still says "queued".
Proposed: Stop may cancel an armed job **only when Plato never pressed Submit** (`executor.submitPressed()` false) and the page shows no confirmation; server accepts armed → cancelled only with reason `stopped_before_submit`. Also: the modal stops counting "already in progress" as queued; claim sends a live event so the page updates.
Risk: if the seeker pressed Submit on the page by hand, Plato would record "cancelled" for a sent application. OK to change the rule this way?

**Q3. Settings extras.** Answered 4 Dec: build all three (done).

**Q4. Tailor on Apply.** Answered 4 Dec: ask in the Apply modal, last choice preselected (done).

**Q5. Remove resume.** Read as: add Remove next to Preview / Download on the master resume (done 4 Dec).
