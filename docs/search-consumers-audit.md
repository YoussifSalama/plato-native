# Search consumers audit (14 Dec 2026)

This audit lists every place in the five apps that searches, lists, counts, shows, filters or depends on jobs. It was done after the search was moved onto the job index. Since that change:

- jobs come only from the ingest engine: feed `ATS` (source `FANTASTIC_JOBS`, real ATS in `ats_source`) and feed `JB` (source `LINKEDIN`);
- a search reads only `local-index.adapter.ts`;
- outside sources run only when `SEARCH_OUTSIDE_SOURCES=on`.

The status column uses these values:

- **OK**: works with the new search as it is.
- **fixed**: changed in this pass. Nothing is committed.
- **needs owner**: a decision or redesign that is not a logic fix.
- **guest agent**: handled by the guest agent (not edited here).
- **Following agent**: the Following page is being rebuilt by the Following agent (not edited here).
- **ingest**: inside `be/src/modules/ingest` (not edited here).

The seeker-facing source rule is applied everywhere below. Users never see "Fantastic" or `FANTASTIC_JOBS`. They see the ATS name (Greenhouse, Lever, Workday…), "Company site" or "LinkedIn". The backend helper is `plato-native-be/src/modules/discovery/source-label.ts`, and every API that shows a source now sends `source_label`.

Paths are relative to each app's folder: `be` = plato-native-be/src/modules, `fe` = plato-job-seeker-native-fe, `admin` = plato-admin, `ext` = plato-extension, `landing` = plato-landing.

## Backend

| App | file:line | What it does | Status | Note |
|---|---|---|---|---|
| be | discovery/adapters/local-index.adapter.ts:229 | `indexFilter`: the one Mongo filter a search runs on the index | OK | Feeds ATS/JB, open, title, place, type, level, avoid words, visa |
| be | discovery/adapters/local-index.adapter.ts:21 | `shownJobsWhere()`: the jobs a search can show | fixed | New. Index feeds only. Not MANUAL when outside sources are on. Used by alerts and insights |
| be | discovery/countries.ts:449 | `countryPattern` (moved here from local-index) | fixed | Shared by eligibility. Re-exported from local-index |
| be | discovery/adapters/public-boards.adapter.ts:289 | Outside boards | OK | Runs only with `SEARCH_OUTSIDE_SOURCES=on` |
| be | discovery/discovery.service.ts:1224 | `getMatches`: the seeker's matched jobs (web list, board, extension, Home, Career) | fixed | Takes `jobWhere[]` and `discoveredSince`. Temporary debug count removed. Each row gets `source_label` |
| be | discovery/discovery.service.ts:1195 | `matchWhere` | fixed | Pushes `jobWhere` into the job filter, so the board filters run in the database |
| be | discovery/discovery.service.ts:1341 | `countMatches` | fixed | New. Exact count for the Following tab counts |
| be | discovery/discovery.service.ts:1371 | `withCountryFilter` ("Only jobs I can apply to from X") | fixed | Uses the index's `remote_locations` / `location_requirements` through `jobEligibility` when present |
| be | discovery/discovery.service.ts:1332 | `also_on` | fixed | Now labels, never raw sources |
| be | discovery/discovery.service.ts:1014 | `statsForSeeker` (`bySource`, `newThisWeek`, `saved`) | fixed | `bySource` is keyed by label |
| be | discovery/discovery.service.ts:1698 | `listApplications` | fixed | Adds `source_label` |
| be | discovery/discovery.service.ts:692 | `previewSearch` (/jobs/new live count and "relocate" count) | fixed | Exact `$count` for titles and titles+place. The 2,000-row sample is used only for split ratios |
| be | discovery/search-preview.ts:12 | Preview job shape | fixed | `feed` added. Stale "checks every job site" comment fixed |
| be | discovery/job-eligibility.ts:19 | Open / restricted / relocation / unknown per job | fixed | Reads `country_codes`, `remote_locations`, `location_requirements` |
| be | discovery/company.ts:90 | Company logo and domain | fixed | Uses `org_logo` / `org_domain` (index fields) first |
| be | discovery/source-label.ts:74 | `sourceLabel()` | fixed | New, with a spec. Maps ATS names, LinkedIn, "Company site". Never "Fantastic" |
| be | discovery/company-spellings.ts:9 | `companySpellings()`: every stored spelling of a company | fixed | New. Lets company follows match in the database |
| be | discovery/match-export.ts:68 | CSV export "Source" column | fixed | Label, not the raw enum |
| be | discovery/job-freshness.service.ts:84 | Still-open checker (probes job pages) | fixed | Skips rows with a feed: never hits outside sites for index jobs. The ingest's expired list closes them |
| be | discovery/agent/ranking.agent.ts:7 | Ranking prompt copy | fixed | "Plato's own job index (company career sites and LinkedIn)" |
| be | discovery (dedupe) | Duplicate merging | ingest | The ingest merges duplicates. The search adds no merging of its own |
| be | job-list/job-list.service.ts:32 | `/job-list`: board 2b list | fixed | The filters go into the DB query. The 2,000-row pool cap and in-memory pass are gone. Paging is exact |
| be | job-list/job-list.service.ts:66 | `/job-list/following-counts` | fixed | Exact counts via `countMatches`. Follows matched through `companySpellings` |
| be | job-list/job-list.filters.ts:253 | `boardWhere`: level, type, place, style, easy apply as Prisma filters | fixed | Title words decide the level first, then the index's `experience_level` band. 11 tests |
| be | insights/alert-matcher.service.ts:117 | Alert matcher `scan` (walks new jobs) | fixed | The cursor walks `(created_at, id)` with `last_id` and a 60 s settle, so equal timestamps no longer skip rows. Only `shownJobsWhere` jobs |
| be | insights/alert-matcher.service.ts:171 | `seed` for a new alert | fixed | COMPANY alerts: `company in spellings`. FIELD alerts: title words in the DB plus the newest 1,000 for meaning matches. Last 3 days, open, shown jobs |
| be | prisma/schema/insights.prisma | `InsightsCursor.last_id` | fixed | New optional field. Only `prisma generate` was run (no db push) |
| be | insights/alert-rules.ts:79 | `matchesAlert` place rules | fixed | Uses `country_codes`, `cities`, `remote_locations`, `location_requirements` |
| be | insights/alert-rules.ts:180 | Digest `verdict` | fixed | Index jobs are sent without a live probe (open means open). Outside-site jobs still get probed |
| be | insights/alert-rules.ts:31 | `MAX_AGE_DAYS = 21` | needs owner | A job posted more than 21 days ago that the ingest adds today is never alerted. The search itself shows open jobs whatever their age |
| be | insights/insights.service.ts:410 | Company reach ("N open jobs Plato knows") | fixed | Counts all spellings of the company, shown jobs only |
| be | insights/insights.service.ts:448 | Suggested companies | fixed | `shownJobsWhere` instead of "not MANUAL" (crawler rows no longer leak in) |
| be | insights/insights.service.ts:500 | Company search / "hiring most now" | fixed | `shownJobsWhere` |
| be | insights/insights.service.ts:500 | `companies('')` "hiring most now" sample | needs owner | Ranks from the newest 2,000 rows, not the whole index |
| be | insights/insights.service.ts:345 | Company marks (logo, domain) | fixed | Reads `org_logo` / `org_domain` |
| be | insights/company-crawler.service.ts:41 | Company crawler (wrote 1,440 GREENHOUSE/LEVER/ASHBY rows today without a feed) | fixed | Runs only with outside sources on |
| be | insights/company-catalog.service.ts:84 | Catalog of crawlable boards from crawler rows | OK | Used only by the gated crawler |
| be | insights/digest.service.ts:94 | Digest builds its job list from held matches | OK | Covered by the verdict change. 6 digest tests, plus a new index-only test |
| be | extension/batch.service.ts:132 | Apply batch: rejects closed jobs | fixed | `expired_at` set → `closed` |
| be | extension/batch.service.ts:224 | Batch probe loop | fixed | Skips index rows (no outside probe) |
| be | extension/searches.service.ts:242 | Extension search job rows | fixed | `source_label` sent. The panel shows it |
| be | extension/searches.service.ts:288 | `sourcesOf` (filter options) | fixed | Counted by label. The extension never shows these options |
| be | extension/searches.service.ts:44 | `jobsQuerySchema.source` enum filter | needs owner | Not used by the extension UI. If a source filter is built, it should filter by label/ATS, not the raw enum |
| be | extension/queue.service.ts:32, extension/progress.ts:24 | Job titles for queue / progress cards | OK | By id |
| be | apply/apply.service.ts:299 | `parkUnsupported` message | fixed | Was "Plato can't apply on Fantastic_jobs". Now the ATS / "Company site" label |
| be | apply/apply.service.ts:1661 | Application detail job | fixed | Adds `source_label` and `ats_source` |
| be | chat/orchestrator.tools.ts:76 | `start_job_search` tool copy and latency notes | fixed | "Plato's own job index… no outside site is called" |
| be | chat/orchestrator.tools.ts:345 | `navigate` tab enum | fixed | discover/saved/following (board 2b tabs) |
| be | chat/chat-thread.controller.ts:37 | UI context tab enum | fixed | Accepts `following` |
| be | chat/orchestrator.agent.ts:58, chat/orchestrator.context.ts:54 | Tab type | fixed | Includes `following` |
| be | chat/chat.agent.ts:40 | Chat agent copy | fixed | "search its job index" |
| be | chat/page-registry.ts:151 | Page registry for the jobs page / results | fixed | Purposes rewritten for board 2b |
| be | chat/page-registry.ts (controls) | Click ids `jobs.*`, `results.*`, `home.*` | needs owner | Board 2b and Home 2a carry no `data-ai` ids, so the assistant can't click them (page-registry.spec fails on this; it was failing before) |
| be | credits/credit-prices.ts:198 | Token history labels | fixed | `discovery.fantastic` / `discovery.apify` → "Searching jobs". `discovery.rerank` labelled |
| be | credits/estimates.ts:102 | `deep_search` estimate | OK | Search cost = AI rerank only |
| be | costs/system-cost.service.ts:68 | "AI in a search" | fixed | Old `discovery.apify` events no longer counted as AI |
| be | platforms/platforms.service.ts:191 | `/admin/platforms` | fixed | Adds `outsideSourcesOn` and index open counts per feed |
| be | preferences/preferences.controller.ts:421 | `/preferences/estimate` ("Plato sees about N jobs") | fixed | Same `indexFilter` with level, type, avoid words, visa, residence |
| be | preferences/preferences.schema.ts:114 | Estimate schema | fixed | Optional level / type / avoid / visa |
| be | preferences/preferences.controller.ts:154 | PATCH `/preferences` with old single `seniority` (jobs/new "save as preferences", profile editor) | fixed | Also sets `seniority_levels` when it isn't already there |
| be | skills/skills.service.ts:50 | Skill gap across open jobs | fixed | Its `expired_at: null` filter missed every index row (key never written) |
| be | semantic/semantic.service.ts:284 | Vector backfill of open jobs | OK | Walks all open jobs by id. Embeds only with the vector store on |
| be | career/career.service.ts:394, usage/usage.controller.ts:132, interview, quizzes | Read jobs by id | OK | By id, no search |
| be | guest/* | Guest search | guest agent | Not edited |
| be | ingest/* | Ingest engine, dedupe, expiry | ingest | Not edited |
| be | notifications | `run` kind = a search finished | OK | |

## Job-seeker web app

| App | file:line | What it does | Status | Note |
|---|---|---|---|---|
| fe | lib/jobs/api.ts:27 | `SOURCE_LABEL` | fixed | `FANTASTIC_JOBS` → "Company site". Old boards kept for old rows |
| fe | lib/jobs/api.ts:70 | `OWN_PAGE` / `attributionLabel` | fixed | FANTASTIC_JOBS counts as own page (unused helper) |
| fe | lib/jobs/api.ts:160 | `JobMatch.job` / `also_on` types | fixed | `source_label` added. `also_on` = labels |
| fe | lib/jobs/api.ts:126, 293 | `navigate` event tab / `ChatUiContext.tab` | fixed | `BoardTab` |
| fe | lib/jobs/api.ts:121-134 | `FilterKey`, `apply_filter` with old discovered-jobs keys | needs owner | Board 2b ignores assistant filter / open_job / remove_filter commands ("Only remote jobs" does nothing) |
| fe | lib/jobs/api.ts:76-115, 287-367, 395-453 | Endpoint list, run types, `getMatches`, stats, facets/export (unused) | OK | Same engine as `/job-list` |
| fe | lib/jobs/api.ts:369 | `getJobList`, `getFollowingCounts` | OK | Matches the backend |
| fe | lib/jobs/api.ts:455-540 | Applications endpoints, `worker.sources` | OK | ApplySource values (ATS), never FANTASTIC_JOBS |
| fe | lib/jobs/links.ts:285 | Run titles / summaries | OK | |
| fe | lib/jobs/guest.ts | Guest API | guest agent | |
| fe | lib/preferences/api.ts:25 | `estimatePreferences` | fixed | Accepts level / type / avoid / visa |
| fe | lib/preferences/schema.ts, lib/preference-format.ts, lib/preference-options.ts | Old preference fields (seniority, salary_*, availability…) | OK | Preference model, not search. The backend still stores them. The PATCH seniority mirror covers the search |
| fe | lib/credits/api.ts:3 | Comment "job-board searches" | fixed | |
| fe | lib/insights/api.ts, lib/notifications/api.ts, lib/assistant/api.ts, lib/live-source.ts | Insights, notifications, threads | OK | |
| fe | lib/career-hub/snapshot.ts:58 | `getMatches` for skills | OK | |
| fe | lib/assistant/search-host.ts:143 | List events to the search page | needs owner | Same as the board's ignored commands |
| fe | lib/tours.ts:36, 103, 233, 305 | Tour copy (job boards, "and source") | fixed | |
| fe | lib/tours.ts:65-322 | /jobs and search tours' targets | needs owner | Board 2b has no `data-tour` / `data-ai` targets for them. The tours need rewriting for 2a/2b |
| fe | lib/tours.ts:590, 619, 1251 | Tokens, profile and onboarding tours | OK | |
| fe | app/(app)/jobs/components/jobs-board.tsx:32-192 | Board 2b: filters, list, counts, assistant hooks | OK | No source shown. Filters now exact in the DB |
| fe | app/(app)/jobs/components/jobs-board.tsx:176 | Assistant commands on the board | needs owner | See above |
| fe | app/(app)/jobs/components/job-text.ts:6 | `whereLabel` | OK | "Remote OK" shows as "Remote" |
| fe | app/(app)/jobs/components/apply-choose.tsx:37 | Apply choose (2c) → extension | OK | |
| fe | app/(app)/jobs/page.tsx | /jobs → board | OK | |
| fe | app/(app)/jobs/[threadId]/page.tsx:35 | Tabs for `?tab=` | fixed | discover/saved/following, same as the board (`?tab=following` was dropped) |
| fe | app/(app)/jobs/[threadId]/page.tsx:261 | Header copy "searching every board" | fixed | |
| fe | app/(app)/jobs/[threadId]/page.tsx:181 | Assistant cursor selectors (`#job-row-N`, `results.*`) | needs owner | Missing on board 2b |
| fe | app/(app)/jobs/[threadId]/page.tsx:42 | Journey (SHOW_JOURNEY=false) | OK | Dead UI |
| fe | app/(app)/jobs/new/page.tsx:563, 877, 939 | Copy: "every job site", "paid job boards" | fixed | |
| fe | app/(app)/jobs/new/page.tsx:29-544 | Levels, parse, preview, check, start, save prefs | OK | Lead / director can't be picked here (3 bands). Saving prefs mirrors seniority via the BE fix |
| fe | app/(app)/jobs/components/search-progress-card.tsx:13 | Stage "Searching every job site" | fixed | "Searching the job index" |
| fe | app/(app)/jobs/components/journey/* , searching-view.tsx, chat-hero.tsx | Journey cards / old chat hero | OK | Dead UI. Comment marked |
| fe | app/(app)/jobs/components/question-card.tsx, plato-dock.tsx | Intake card, dock prompts | OK | |
| fe | app/(app)/jobs/review/page.tsx:27 | Job ids must be 24-hex | OK | Index rows are ObjectIds |
| fe | app/(app)/page.tsx:66-275 | Home 2a: stats, top matches, apps, followed companies | OK | `getMatches` = same engine as the board |
| fe | app/(app)/career/*, career/interviews/*, career/quizzes/new | Job pickers via `getMatches` | OK | |
| fe | app/(app)/extension/page.tsx:232-236 | Search list | fixed | Guards `query.locations` / `titles` that newer runs may leave out |
| fe | app/(app)/applications/page.tsx:143 | `?source=` filter | fixed | Compares the ATS (`effective_ats_source`), so index jobs on Greenhouse match |
| fe | app/(app)/applications/page.tsx:232 | Hold banner | fixed | Label, not the raw enum ("Career_site") |
| fe | app/(app)/applications/page.tsx:335 | Row logo / link | OK | |
| fe | app/(app)/applications/[id]/page.tsx:138 | `atsSource` for worker / paused | OK | `effective_ats_source` comes from the BE |
| fe | app/(app)/applications/[id]/sections.tsx:514 | "Found on" | fixed | `source_label` (was "Fantastic.jobs") |
| fe | app/(app)/applications/[id]/sections.tsx:553, application-review.tsx | Open posting links | OK | |
| fe | components/source-tile.tsx:28, 77 | Source tiles | fixed | FANTASTIC_JOBS → "Company site" tile. Unknown sources no longer show the Lever logo |
| fe | components/auth/auth-shell.tsx:65, auth-showcase.tsx:44,143,268 | Auth copy and tiles | fixed | Career sites + LinkedIn |
| fe | components/app-shell.tsx | Jobs "N new" badge | OK | |
| fe | components/global-assistant.tsx:170 | `navigate` with tab | fixed | `BoardTab` type |
| fe | components/global-assistant.tsx:64 | "Only remote jobs" prompt | needs owner | Board ignores it |
| fe | components/next-steps.tsx:57 | Copy "every board" | fixed | Dead component |
| fe | components/command-palette.tsx, board-ui.tsx, company-avatar.tsx, extension-apply-modal.tsx, plato-tokens.tsx | Misc. | OK | |
| fe | app/(app)/following/page.tsx | Following page | Following agent | Backend counts and matching fixed in insights (above) |
| fe | app/(app)/insights/digest-settings.tsx:71 | Copy "from every search on the platform" | fixed | |
| fe | app/(app)/insights/digests.tsx, notifications/page.tsx | Digests, notifications | OK | |
| fe | app/(app)/profile/* | Profile prefs display / editor | OK | Not search |
| fe | app/onboarding/profile/page.tsx:49 | Onboarding "about N jobs" | fixed | Sends level, type, avoid words, visa |
| fe | app/onboarding/profile/questions.ts | Onboarding options | OK | |
| fe | app/(app)/tokens/plans.tsx:17 | "deep searches across paid boards" | fixed | |
| fe | app/(app)/tokens/page.tsx, token-ui.tsx | "Job searches" category | OK | A search still costs (rerank) |
| fe | app/layout.tsx:19 | Meta description | fixed | |
| fe | app/welcome/page.tsx:15, 33, 104 | Welcome meta, hero, search card | fixed | |
| fe | app/welcome/page.tsx:43, 69; _lp/sections.tsx:75 | Guest copy "first search runs on LinkedIn" | guest agent | |
| fe | app/welcome/_lp/links.ts:20 | `SOURCES` marquee | fixed | ATS names + LinkedIn |
| fe | app/welcome/_lp/sections.tsx:26, 76 | Marquee label, FAQ "Which job boards" | fixed | |
| fe | app/welcome/_lp/sections.tsx:78 | FAQ apply sites | OK | |
| fe | app/welcome/_lp/mocks.tsx:45 | Mock "from 11 sources" | fixed | Tabs mock left |
| fe | app/search/* | Guest search page | guest agent | |

## Admin

| App | file:line | What it does | Status | Note |
|---|---|---|---|---|
| admin | src/pages/Platforms.tsx:64 | Header copy | fixed | |
| admin | src/pages/Platforms.tsx:66 | Index banner | fixed | Open jobs per feed, 30-day use, and a line when outside sources are off |
| admin | src/pages/Platforms.tsx:103 | "found → kept → shortlisted" | OK | 0 while outside sources are off (said in the banner) |
| admin | src/pages/Platforms.tsx:173 | Switch dialog copy | fixed | |
| admin | src/lib/types.ts:371 | `PlatformsResponse` | fixed | `outsideSourcesOn`, `index` |
| admin | src/lib/guide.ts:228 | /platforms tour | fixed | |
| admin | src/components/SearchesTable.tsx:90 | Tooltip "from every source" | fixed | |
| admin | src/pages/SystemCost.tsx | Search cost | fixed | Via BE `notAi` |
| admin | Dashboard, usage/*, users/*, Plans, Credits, AiBills, logs, CommandPalette | Search counts, costs, features | OK | |
| admin | (missing) | Ingest status page | needs owner | No admin page calls `/admin/ingest/*`: no feed health or Fantastic spend view |
| admin | e2e/smoke.spec.ts:9, e2e/fixtures.ts | Apify fixtures | OK | Stale test data only |
| admin | API_CONTRACT.md, HANDOFF.md, ROADMAP.md | Apify mentions | OK | Docs |

## Extension

| App | file:line | What it does | Status | Note |
|---|---|---|---|---|
| ext | src/panel/jobs-view.ts:12 | `label()` | fixed | LinkedIn casing, FANTASTIC_JOBS / GENERIC / CAREER_SITE → "Company site" |
| ext | src/panel/jobs-view.ts:141 | Job row "via" | fixed | `source_label` (was "via Fantastic jobs → Greenhouse") |
| ext | src/panel/jobs-view.ts:13-33, 115-124 | Site chips, `pickMeta` | fixed | Through `label()` |
| ext | src/core/types.ts:90 | `SearchJob.source_label` | fixed | Stale comment fixed |
| ext | src/core/types.ts:145-160 | `JobFilters.source/level`, `sources` | OK | Unused by the UI |
| ext | src/core/api.ts, panel/main.ts | Search and job endpoints, batches | OK | |
| ext | src/panel/main.ts:1870, core/auto-link.ts | `plato:open-search` bridge | needs owner | No sender left (results-view was removed). Dead or to be re-wired |
| ext | src/providers/* | Apply sites | OK | |
| ext | test/view.spec.ts:316 | Chip label test | fixed | "LinkedIn" |

## Landing

| App | file:line | What it does | Status | Note |
|---|---|---|---|---|
| landing | app/privacy/page.tsx:26, 9 | Privacy "Job sources" line, date | fixed | True while outside sources are off. Update again if `SEARCH_OUTSIDE_SOURCES=on` |
| landing | app/layout.tsx, footer, sections, security, terms | General copy | OK | No board names |
