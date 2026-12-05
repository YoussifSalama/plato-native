# 2. Apply: four fixes found in the live test (2 Dec 2026)

One real application on production (Full-Stack Engineer, 99brightminds, Workable) showed four problems. Order = priority.

## 1. Application costs are charged to the seeker

**Today:** every cost of an application made through the extension is recorded with no user: Claude's steps (`extension.v3.turn`), reading the CV (`extension.v3.cv`), and the tailored resume (`resume.analyze`, `resume.write`). So the seeker is charged **0 tokens** for applying, Plato pays it all, and per-user reports in the admin miss it. In the test: 12 Claude steps, $0.26, 0 tokens charged.

**Change:** extension requests carry the seeker's identity (device token → user). Every cost recorded during an application is tied to that user and charged like search costs: reserved before, settled on the real cost. Not enough tokens → the extension says so before starting, not mid-form.

**Check:** one application → the seeker's ledger shows the tokens, equal to the recorded cost; the admin user page shows the application cost.

## 2. The tailored resume works on the server

**Today:** turning the tailored resume into a PDF needs a browser (`resume/resume-render.ts`, Playwright). The production image (`plato-native-be/Dockerfile`, node:22-alpine) has none: "Chromium distribution 'chrome' is not found". So every tailored resume on production fails and the profile resume is sent instead (the fallback added on 1 Dec).

**Change:** the API image gets a headless Chromium that works on Alpine (the distro's `chromium` package), and the renderer uses it (path from env, e.g. `CHROMIUM_PATH`), falling back to Playwright's own browser on local machines. Image grows by roughly 300 MB.

**Check:** on production, a tailored resume renders; the application history says "tailored", not "profile resume (fallback)".

## 3. The page is locked while Plato works on it

**Today:** while Claude fills a form, the seeker can click on the page. In the test the seeker opened the uploaded CV preview just before Submit; the page changed under Claude, Submit was never pressed, and the application ended "easy apply unconfirmed".

**Change:** while Plato is working in a tab, a transparent layer covers the page and blocks clicks and typing, with a short line: "Plato is filling this form. Press Stop to take over." It is removed the moment Plato needs the seeker (a question, a sign-in, a human check) and when the application ends. Stop always works and removes it at once. Plato's own actions go through as today.

**Check:** during an application, clicking the page does nothing; when Plato asks for something, the page is usable; Stop unlocks.

## 4. "Check the page" finishes the job

**Today:** when Plato cannot confirm a submission it asks "It was sent / It was not / Check the page". Opening the page again and finding the form still filled, it still does not continue.

**Change:** on "Check the page", Plato reopens the page and reads it:
- a confirmation (thank-you page, "application received") → marked sent;
- the form still filled → quick check of the filled fields against the saved answers, then Submit, then confirm as usual;
- an empty form → start the form again.
It never submits twice: if the site shows the application already exists, it is marked sent.

**Check:** repeat the test (open the CV preview before Submit) → "Check the page" ends with the application sent.

## Not changed

Prices, the Claude model, the apply flow for sites that work today.
