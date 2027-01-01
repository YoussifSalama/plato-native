# Before a production deploy

## Mail (SendGrid): required

Without mail nobody can confirm an email address. An unconfirmed account gets no free tokens, so it cannot search or apply. Password resets fail too.

1. In SendGrid, verify the sending domain or the sender address, and create an API key with *Mail Send* access.
2. In `/opt/plato/.env` on the server, set `SENDGRID_API_KEY`, `MAIL_FROM` (the verified address) and, optionally, `MAIL_FROM_NAME`.
3. Deploy. The workflow stops before pulling new images if either variable is empty, and fails the smoke check if `GET /health` does not report `"mail":"on"`.
4. Test a real send once after every change to the key or sender:
   - Sign up with an address you can read and check that the confirmation email arrives. Open the link and check that the account shows its 1,000 free tokens.
   - On the login page, use *Forgot password* for the same address and check that the reset email arrives.

## Database backup: automatic, check it once

Every night after 00:00 UTC the API copies the main database to the file storage (R2), in the folder `db-backups/`. It keeps the last 31 days (`day-01.gz` to `day-31.gz`) and the first of each month for a year (`month-01.gz` to `month-12.gz`). New files replace old ones by name, so nothing has to be cleaned up. It uses the `CLOUDFLARE_*` settings that are already in `.env`.

- The first one runs about 30 minutes after the first deploy. Check it on the admin panel under *System health* (*Database backup*). A failed backup shows there and goes out with the alert emails.
- The bucket must stay private: the files hold everyone's data.
- To get a day back, run this in `/opt/plato/src` with the day you need:
  `docker compose -p plato exec api node dist/modules/backup/restore.js day-02`
  It loads the backup as a second database next to the live one and prints its name. The live one is not changed.

## Admin panel subdomain: required

The stack does not start without these values (compose stops with "set ADMIN_DOMAIN in .env" and the like).

1. DNS (GoDaddy): add an `A` record for the admin host (for example `admin`, giving `admin.platohiring.com`) pointing to the VPS IP, the same IP as the other records. Keep it under the same parent domain as `API_DOMAIN`, so the admin login cookie is same-site.
2. In `/opt/plato/.env` on the server, set:
   - `ADMIN_DOMAIN`: the admin host, without `https://` (for example `admin.platohiring.com`).
   - `SUPER_ADMIN_EMAIL`: the super admin emails, comma separated (for example `a@x.com,b@y.com`).
   - `SUPER_ADMIN_KEY`: one long random key per email, in the same order, comma separated (each from `openssl rand -hex 32`). Each super admin gets only their own key. Keep them only in `.env` and a password manager.
   - Remove `ADMIN_REPORT_KEY` if it is still there: the API no longer reads it.
3. Deploy. Caddy gets the certificate for the new host by itself once DNS points to the VPS.
4. Open `https://<ADMIN_DOMAIN>/signup`, sign up with your email from `SUPER_ADMIN_EMAIL`, enter your own key when asked, and scan the QR code with an authenticator app.

## Job index: required once, or searches find nothing

Searches read only the job index in the database (`SEARCH_OUTSIDE_SOURCES=off`). A server that never had it filled has no jobs to show. The jobs already paid for are in the backup folder `plato-native-be/ingest-backup` on the machine that pulled them; loading them costs nothing.

1. In `/opt/plato/.env`, set `FANTASTIC_JOBS_API_KEY` and keep `FANTASTIC_INGEST=off` for now.
2. Copy the backup folder to the server (for example to `/opt/plato/ingest-backup`), then into the API's volume:
   `docker cp /opt/plato/ingest-backup/. "$(docker ps -qf name=plato-api)":/app/ingest-backup/`
3. Signed in on the admin panel as a super admin, run this in the browser console with your API domain:
   `fetch('https://<API_DOMAIN>/admin/ingest/restore', { method: 'POST', credentials: 'include' })`
4. Search on the site and check that jobs appear.
5. Then set `FANTASTIC_INGEST=on` and restart the API: it pulls new jobs (paid, up to `FANTASTIC_MONTHLY_JOB_CAP`) and closes the expired ones every night. Only one machine may be `on` with the same key, or jobs are paid for twice.

## One-time steps for the 2026-11-26 work

- `npm run prisma:push` in `plato-native-be`, against the production database. It creates the unique index on `guests.token_hash` and the guest indexes. The other schema changes need no push.
- `SUPPORT_EMAIL`: a repository variable is optional. It defaults to the address in the deploy workflow and is shown where a seeker asks for a plan or top-up, since there is no payment provider yet.

## One-time steps for the extension v3 work (December 2026)

- `npm run prisma:push` in `plato-native-be`, against the production database: it creates the `form_maps` collection with its unique index on `job_id`, and the `apply_sessions` unique index on `item_id` if it is not there yet.
- `FORM_MAP_SECRET` (a long random secret) before ever setting `FORM_MAP_ENABLED=true`; without it the map stays off in production.

## One-time steps for the question bank (27 Dec 2026)

- Nothing to push by hand: the API container runs `prisma db push` at start (Dockerfile CMD), which creates the `apply_answer_bank` collection and its unique index.
- `VECTOR_DB_URL` set (it already is where semantic search runs): the API creates the `bank_vectors` table itself at boot. Without it `search_saved_answers` searches by words only.

## Known failing tests (before 2026-11-26, not caused by this work)

| Test | Failing case | Why |
|---|---|---|
| `src/modules/quizzes/quizzes.spec.ts` | "validation: drafts that would not work are dropped › work style needs two different statements and a preferred side" | The quiz question builder and its test disagree. No quiz file changed in this work. |
| `src/modules/chat/page-registry.spec.ts` | "every registry control exists in the frontend code" | The assistant's page registry lists controls (`jobs.top-ten`, `career.coach`, `library.search`, and others) that the frontend no longer renders. It was already failing at `68cd8ec`, after the Career redesign (`809fa30`). |

Fix or update them before relying on a green test run as a release gate.
