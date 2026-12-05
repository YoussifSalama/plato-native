# Fantastic.jobs reference (official documentation only)

Read on 2026-12-05. Every statement below comes from Fantastic.jobs' own published material. Each fact carries a source key; the keys map to URLs in the table below. Where the docs say nothing, this file says **not documented**. Where two official pages disagree, both are quoted and the conflict is listed in section 7.

Some notes are labelled **observed in official sample**. These come from Fantastic.jobs' own sample files, which the docs describe as "structured exactly the same as our API output" [SMP]. They show what one 100-row file contains. They are not general rates.

## Source keys

| Key | URL |
| --- | --- |
| HOME | https://developer.fantastic.jobs/home |
| HOW | https://developer.fantastic.jobs/documentation/how-fantastic-jobs-api-works |
| STRAT | https://developer.fantastic.jobs/documentation/recommended-strategy |
| TIME | https://developer.fantastic.jobs/documentation/time-fields |
| NEW | https://developer.fantastic.jobs/documentation/endpoints/new-jobs |
| EXP | https://developer.fantastic.jobs/documentation/endpoints/expired-jobs |
| MOD | https://developer.fantastic.jobs/documentation/endpoints/modified-jobs |
| CNT | https://developer.fantastic.jobs/documentation/endpoints/count-endpoints |
| ENR | https://developer.fantastic.jobs/documentation/enrichments |
| LOC | https://developer.fantastic.jobs/documentation/nuances-of-location-search |
| ADV | https://developer.fantastic.jobs/documentation/advanced-searching-guide |
| FIELDS | https://developer.fantastic.jobs/documentation/ats-vs-jb-fields |
| BETA | https://developer.fantastic.jobs/documentation/beta-output-fields |
| ATS | https://developer.fantastic.jobs/documentation/supported-ats-sources |
| MIG | https://developer.fantastic.jobs/documentation/field-changes-old-to-new |
| CRED | https://developer.fantastic.jobs/documentation/credit-usage |
| STATS | https://developer.fantastic.jobs/documentation/country-job-statistics |
| ORGS | https://developer.fantastic.jobs/documentation/endpoints/company-list |
| ORGADV | https://developer.fantastic.jobs/documentation/endpoints/advanced-company-details |
| AUTH | https://developer.fantastic.jobs/documentation/authentication |
| FIRST | https://developer.fantastic.jobs/documentation/your-first-api-call |
| FAQ | https://developer.fantastic.jobs/faq |
| CHG | https://developer.fantastic.jobs/changelog |
| SCH | https://developer.fantastic.jobs/api/~schemas (response schemas: types, required, nullability) |
| API | API reference pages https://developer.fantastic.jobs/api/new-jobs, /api/job-board-jobs, /api/modified-jobs, /api/expired, /api/expired-job-board, /api/counts. These pages render the OpenAPI spec at https://data.fantastic.jobs/openapi, and that spec was read directly. |
| SMP | https://developer.fantastic.jobs/sample-data, which links https://files.fantastic.jobs/sample-ats.json and https://files.fantastic.jobs/sample-jb.json |
| WEB | https://fantastic.jobs/api |
| APIFY | https://apify.com/fantastic-jobs/career-site-job-listing-api (README, input schema and changelog, read through Apify's public API at https://api.apify.com/v2/acts/fantastic-jobs~career-site-job-listing-api and its latest build) |
| APIFY-EXP | https://apify.com/fantastic-jobs/expired-jobs-api-for-career-site-job-listing-api (README and input schema, read the same way) |

---

## 1. How the product works

### 1.1 Sources and coverage

- **Primary source: ATS career pages.** The docs say "over 200,000 companies from 60 ATS plaforms" plus Google, Meta, Apple and Amazon, checked every hour [HOW]. The marketing pages say "275k+ career sites across 60 ATS platforms" [WEB][HOME].
- **Job boards:** LinkedIn, Wellfound and Y Combinator, served by a separate endpoint (`active-jb`) [HOW][NEW].
- **Volume:** "3M+ Career site jobs / month", "11M+ Job board jobs / month" [HOME]. The WEB page says "9M+ Job board jobs / month" [WEB].
- **Supported ATS list (60 `source` values):** `adp`, `applicantpro`, `ashby`, `avature`, `bamboohr`, `brassring`, `breezy`, `careerplug`, `comeet`, `csod`, `dayforce`, `deel`, `dover`, `eightfold`, `firststage`, `freshteam`, `gem`, `gohire`, `greenhouse`, `harri`, `hibob`, `hirebridge`, `hirehive`, `hireology`, `hiringthing`, `icims`, `isolved`, `jazzhr`, `jobvite`, `join.com`, `kula`, `lever.co`, `manatal`, `oraclecloud`, `pageup`, `paradox`, `paycom`, `paycor`, `paylocity`, `personio`, `phenompeople`, `pinpoint`, `polymer`, `recruitee`, `recooty`, `rippling`, `rival`, `smartrecruiters`, `softgarden`, `successfactors`, `talentreef`, `taleo`, `teamtailor`, `trakstar`, `trinet`, `ultipro`, `werecruit`, `workable`, `workday`, `zoho` [ATS][API]. New ATS sources are added regularly; Softgarden and Harri were added 2026-11-20 [CHG][ATS].
- **What `source` holds for Google, Meta, Apple and Amazon jobs** (companies with in-house systems): **not documented**. They are not in the `source` enum [ATS].
- **Role coverage:** "very good coverage of white collar roles globally", plus "a good number of blue collar roles" [WEB].
- **Country coverage, monthly new jobs (Low to High) [STATS]:** Egypt: ATS 3.8K–4.7K, Job Board 21K–26K. Saudi Arabia: ATS 4.7K–5.8K, JB 15K–18K. United Arab Emirates: ATS 13K–16K, JB 47K–57K. Qatar: ATS 2.3K–2.8K, JB 4.4K–5.4K. Morocco: ATS 1.5K–1.9K, JB 6.3K–7.7K. United States: ATS 1.8M–2.2M.
- **Country coverage, active jobs (ATS / JB / Combined) [STATS]:** Egypt 8.3K / 11K / 17K. Saudi Arabia 8.1K / 12K / 18K. UAE 19K / 26K / 40K. Qatar 3.3K / 3.5K / 6.3K. Morocco 3.0K / 4.7K / 6.9K. "Combined" means ATS plus JB after `exclude_ats_duplicate=true` [STATS].

### 1.2 Crawl cadence and ingestion delay

- Every ATS platform is polled hourly for new jobs [NEW][ATS].
- LinkedIn jobs are indexed hourly only for these countries: United States, United Kingdom, Canada, New Zealand, Australia, Singapore and Ireland. "Other major countries are checked every few hours, and remaining countries are updated less frequently." [NEW] HOW adds "Tech roles" to the hourly LinkedIn set, and says other LinkedIn countries, Wellfound and Y Combinator are indexed "with a couple hours of delay" [HOW]. Which tier Egypt or the Gulf countries fall into: **not documented**.
- "95% of jobs are discovered within 3 hours of posting." [HOME][WEB]
- There is a "**1 to 2 hour** ingestion delay between a job being published on the source site and appearing in this API" [TIME].
- The `1h` and `24h` windows serve jobs "with a one-hour enrichment delay (UTC)" [STRAT][TIME][NEW]. The `7d` and `6m` windows have about a 45-minute delay [STRAT][NEW].
- Before a job enters the `1h` or `24h` windows, these enrichments are applied: LLM field extraction, location normalisation, company data and company reviews [NEW].
- Expiry: "We re-check every job once per day until it is 6 months old, after which jobs are auto-expired" [EXP]. STATS repeats that ATS and LinkedIn jobs are re-checked daily and auto-expired at six months "even if the listing is still live at its source" [STATS].
- Modification checks are daily, ATS only [HOW][MOD].

### 1.3 Time fields: how a job enters the feed

| Field | Meaning (their words, shortened) | Notes |
| --- | --- | --- |
| `date_posted` | When the source site says the job was posted [TIME]. | Can be earlier than `date_created` [TIME]. The Apify README warns that "several ATS don't include time and default to 00:00" [APIFY]. The schema does not mark it required [SCH]. |
| `date_created` | When Fantastic.jobs first indexed the job. "Always populated, monotonically increasing." [TIME] | Required field [SCH]. They recommend it for incremental syncs and outage recovery [TIME][STRAT]. |
| `date_modified` | When a tracked field last changed upstream [TIME]. | Only on `modified-ats`, and on `active-ats` with `time_frame=6m` [TIME][FIELDS][CHG]. |
| `date_valid_through` | "Date & time of the future expiry date." [SCH] | Nullable [SCH]. The Apify README says "Null in most cases" [APIFY]. |

- All timestamps are UTC [TIME].
- `date_posted` and `date_created` diverge "during backfills or whenever a new source/ATS is added" [TIME].
- The time windows are based on indexing time (`date_created`), not on posted time. The `1h`, `24h` and `7d` windows contain jobs indexed in that window, and "These jobs can be older than 1 hour, for example a new ATS customer or a reposted job." [APIFY][STRAT]
- For `6m`, REST says "all jobs indexed in the last 6 months" [STRAT]. The Apify README says "jobs that have been posted during the last 6 months" [APIFY]. This conflict is listed in section 7.
- Sorting: the default order is `date_posted` descending. With `cursor` the order is `id` ascending. On `modified-ats` the default order is `date_modified` descending [STRAT][API].

### 1.4 `time_frame` windows (`active-ats` and `active-jb`)

| Value | Intended use | Window (their wording) | Delay | Source |
| --- | --- | --- | --- | --- |
| `1h` | Hourly polling | "Rolling 1-hour window". If you call at 09:15 you get jobs indexed 07:00–08:00. | 1 hour | [NEW][STRAT][TIME] |
| `24h` | Daily polling | "Rolling 24-hour window". A call on 2026-01-02 at 09:15 returns jobs indexed from 2026-01-01 07:00 to 2026-01-02 08:00. | 1 hour | [NEW][STRAT][TIME] |
| `7d` | Weekly batch or short backfill | Rolling 7-day window, refreshed every 1–3 minutes | ~45 min | [NEW][STRAT] |
| `6m` | Full backfill | Rolling 6-month window, refreshed every 1–3 minutes. The deepest window offered. | ~45 min | [NEW][STRAT] |

- `time_frame` is required. The schema default is `24h`. A missing or invalid value returns 400 [API].
- Expired jobs are removed automatically from the `7d` and `6m` windows [EXP]. The count docs say `1h`, `24h`, `7d` and `6m` contain "currently active listings only" [CNT].
- `date_modified` and `modified_fields` are returned on `active-ats` only when `time_frame=6m` [FIELDS][CHG][SCH].

### 1.5 Recommended ingestion pattern (their own advice)

- "This API is designed for recurring requests where the results are stored in your own database." [HOW]
- They recommend moving from on-demand queries to recurring ingestion "as soon as possible, preferably once you move past the MVP stage" [HOW]. Their reasons [HOW]:
  - Search is a "regular" keyword search with no synonyms, semantic search or similarity matching.
  - Complex searches can take several seconds.
  - Overlapping on-demand results become expensive in credits.
- Start with `active-ats` or `active-jb` and a `1h` or `24h` `time_frame` [STRAT]:
  - `1h`: "make your requests every hour" [STRAT].
  - `24h`: "make your request during the same hour every day. For example, every day between 2 and 3 AM." [STRAT]
  - Result: "This way you will never receive duplicate jobs in your database." [STRAT]
- The same rule appears under credits: match the polling cadence to `time_frame` to "avoid consuming duplicate credits" [NEW][CRED].
- `description_format` must be set to receive a description. `text` is "a clean text version"; `html` is "the raw original HTML description" [STRAT]. `html` is "unsanitized scraped markup" [NEW]. If omitted, no description field is returned [STRAT][API].
- Set up the expired endpoints "on the same day", and use the `1h` expired window "if possible" [STRAT].
- Use `include_basic_organization_details=true` for inline company fields. It is not needed if you use `ats-organizations-advanced` [STRAT][NEW].
- WEB FAQ: call "Weekly, Daily, or preferably hourly", then use the expired and modified endpoints to stay current [WEB].
- Overlap between windows: the advice is to avoid overlap by keeping a fixed cadence. Deliberately overlapping windows and then deduplicating by `id` is **not documented** as a pattern.

### 1.6 Pagination

- **Offset** (for `1h`, `24h` and `7d`): set `limit` between 100 and 1,000, then increase `offset` by `limit` "until the response returns fewer rows than `limit`" [STRAT][NEW].
- **Cursor** (recommended for `6m`): send `cursor=<last id of previous batch>`, starting from `cursor=1`. Stop when fewer rows than `limit` come back [STRAT][NEW].
  - Cursor ordering is `id` ascending, not the default `date_posted` descending.
  - "Pick one strategy per ingestion job and stick with it". Don't mix the two, and don't resume an offset run with a cursor [STRAT].
  - If both `cursor` and `offset` are passed, `cursor` wins [STRAT][API].
- `limit`: default 100, minimum 1, maximum 1000 [NEW][API].
- Don't call a count endpoint to plan pagination. Just page until a short page comes back [CNT].
- The response body is a plain JSON array of job objects. There is no envelope and no total count [API].

### 1.7 Backfill procedure

- Use `time_frame=7d` (the last 7 days) or `6m` (the last 6 months) on `active-ats` or `active-jb` [STRAT].
- Slice large windows with `date_posted_gte`/`date_posted_lt` or `date_created_gte`/`date_created_lt` [STRAT].
- Use offset pagination on `7d` and cursor pagination on `6m` [STRAT].
- On `active-jb`, `description` and `description_advanced` are not supported with `6m` and return 400. On `active-ats` they are allowed with `6m` but "can be slow" [STRAT][API].
- Keep polling the expired feed during a backfill: "A `6m` backfill can take several hours". Use `1m` for wider reconciliation [STRAT].
- Size the backfill first with `active-ats-count` or `active-jb-count` and `time_frame=6m`. That count "maps directly onto the Jobs credits the backfill will consume" [CNT].
- The pricing page lists "6-month backfill" of "historical ATS & Job Board jobs" as available in all plans [WEB].

### 1.8 Recovery after an outage (their recipe) [STRAT]

1. Find `T_last`, the most recent `date_created` you ingested.
2. If the outage was shorter than 7 days, use `time_frame=7d`. Otherwise use `6m`.
3. Add `date_created_gte=T_last`, plus an optional `date_created_lt=<cutoff>` so the run hands off cleanly to the normal sync.
4. Page to completion: offset on `7d`, cursor on `6m`.
5. Resume the `1h`/`24h` polling.

Their worked example: an hourly sync last finished at 14:00 UTC and recovered at 16:30. Run `time_frame=7d&date_created_gte=2026-04-27T14:00:00&date_created_lt=2026-04-27T16:00:00`, then resume hourly polling at 17:00 [STRAT].

### 1.9 Modified jobs (`GET /v1/modified-ats`)

- Requires a Pro plan [MOD][STRAT]. Per CRED it is in "Each Pro plan (Starting at $175)"; per WEB it is in "Pro-50k & up" [CRED][WEB].
- ATS only: "There is no `modified-jb`" [MOD].
- The window is fixed to the last 24 hours and there is no `time_frame` parameter. It typically returns 100,000–150,000 jobs per day [MOD].
- It accepts the same parameters as `active-ats`, plus `date_modified_gte` and `date_modified_lt` [MOD][API].
- Call it "once per day at the same time"; with a fixed cadence "you will never receive duplicate modifications" [MOD].
- **What counts as modified:** a change to tracked fields "(title, description, location, salary, employment type, …)" [MOD]. The current list of values that can appear in `modified_fields` is in section 2.7 [CHG].
- **Posted-date bumps:** a posted-date change only counts as a modification "if the new `date_posted` is older than 14 or 30 days (depending on the ATS)" [MOD][STRAT]. TIME says 14 days; see section 7.
- **How to apply updates:** each row is a full `ActiveAtsJob` plus `date_modified` and `modified_fields`. Use `modified_fields` "to apply targeted updates instead of overwriting whole rows" [MOD].
- Credits: `modified-ats` does not consume Jobs credits [NEW][CRED]. Each call still uses one API Request [CRED].
- Does a modified job keep the same `id`? The docs imply yes (match by `id`), but say so only implicitly [API]. A modification on a job you never stored: **not documented**.

### 1.10 Expired jobs (`GET /v1/expired-ats`, `GET /v1/expired-jb`)

- Plans from $95 (Starter-20k) and up [CRED][WEB].
- The response is a JSON array of integer job IDs. Match each one against your stored `id` [EXP][API].
- Coverage:
  - `expired-ats` covers all ATS sources [EXP].
  - `expired-jb` covers LinkedIn only. Wellfound and Y Combinator "will never appear in this feed", so you need "your own freshness logic (e.g. age-out anything older than N days)" [EXP][STRAT][NEW].
- Re-check policy: every job is re-checked once per day until it is 6 months old, then auto-expired and returned in this feed [EXP].

| `time_frame` | Type | Meaning | Source |
| --- | --- | --- | --- |
| `1h` | Rolling | Listings that expired in the last hour, refreshed continuously. They recommend this one. | [EXP][STRAT] |
| `1d` | Daily snapshot | The previous UTC day, refreshed once a day at 01:00 UTC. "not a rolling 24-hour window". Run after 01:00 UTC. | [EXP] |
| `1m` | Monthly window | Expired during the last 31 days. For reconciliation, or outages longer than a day. | [EXP] |
| `6m` | Full backfill | All expirations in the last 6 months in one response. "returns tens of millions of IDs". Only for outages. | [EXP][STRAT] |

- The schema default is `1d` [API]. The `1m` and `6m` feeds "are very large" [API].
- Pagination on the expired endpoints: **not documented**. `time_frame` is their only parameter [API].
- A job that expires and later reappears ("reopened"): **not documented**.

### 1.11 Count endpoints (`/v1/active-ats-count`, `/v1/active-jb-count`)

- They return only the number of matching jobs [CNT].
- They accept `1h`, `24h`, `7d`, `1m` (the default) and `6m`. `1m` counts everything indexed in the last 31 days, "**including jobs that have since expired**". The other windows count active listings only [CNT].
- Each call costs 1 API Request and 0 Jobs credits, and times out after 60 seconds. They are "not designed for frequent use" [CNT].
- `description` and `description_advanced` are not allowed with `6m` [CNT].
- They are included in the free trial [STATS][WEB].

### 1.12 Organization endpoints (for context)

- `GET /v1/ats-organizations` lists every tracked ATS organization: `organization`, `domain_derived`, `org_linkedin_slug`, `org_linkedin_name`, `org_linkedin_industry`, `org_linkedin_headcount` and `org_linkedin_headquarters` [ORGS].
  - No pagination and no filters. About 50 MB, with CSV available (`?format=csv&apiKey=`).
  - Refreshed daily at 02:00 UTC [ORGS].
- `GET /v1/ats-organizations-advanced` (beta) returns deep company profiles [ORGADV][CRED]:
  - Fixed at 100 per page with `offset`. Refreshed monthly on the 1st at 02:00 UTC.
  - Join to jobs on `org_linkedin_slug`.
  - Pro-100k and up.

### 1.13 Access, auth and errors

- Base URL is `https://data.fantastic.jobs`, with paths under `/v1/` [API]. Auth is `Authorization: Bearer <API_KEY>` [AUTH].
- CORS is not enabled, and they discourage calling the API from a front end [FAQ].
- Errors use `application/problem+json` (RFC 7807) [API]:
  - 400 for a missing `time_frame`, an unknown parameter (with a "Did you mean" hint), or a malformed `_advanced` expression.
  - 429 for rate limiting, with a `retry-after` header in seconds.
  - 504 when the query exceeds the server timeout: "Try narrowing your filters or reducing the limit."
- Requests time out after 60 seconds [FAQ].
- The full request must be under 10,000 characters [FAQ].

### 1.14 REST API vs the Apify actor

The Apify actor "Career Site Job Listing API" covers **ATS jobs only** and returns `source_type` 'ats' [APIFY]. LinkedIn jobs come from a separate actor that is not covered here [APIFY].

**Limits and behaviour**

| Topic | REST API | Apify actor |
| --- | --- | --- |
| Window parameter | `time_frame` = `1h`, `24h`, `7d`, `6m`. Required, default `24h` [API]. | `timeRange` = `1h`, `24h`, `7d`, `6m`. Default `7d` [APIFY]. |
| Page or run size | `limit` 1–1000 per request, with offset or cursor paging [API]. | `limit` 10–5,000 jobs per run, no paging. "The maximum number of jobs per run is 5,000." [APIFY] |
| Memory note | n/a | The README says 512 MB above 2,000 jobs; the input schema says 1 GB above 2,000 jobs [APIFY]. |
| Description | Omitted unless `description_format` is set [API]. | `descriptionType` = `text` or `html`, default `text` [APIFY]. |
| Cadence advice | Match cadence to window [STRAT]. | "running the Actor at the same time every hour/day/week" [APIFY]. |
| Expired jobs | `expired-ats`: `1h`, `1d`, `1m`, `6m` [EXP]. | A separate actor gives the previous UTC day only. Run once a day after 01:00 UTC, every day; "If you skip a day, the IDs from that day are gone" [APIFY-EXP]. |
| Expired output | JSON array of ints [API]. | `{"id": [..]}` in one dataset item when `returnAsArray=true` (the default) [APIFY-EXP]. |
| Modified jobs | `modified-ats` [MOD]. | Not available; the changelog lists it as REST-only [APIFY]. |
| Count endpoints | Yes [CNT]. | "Not at the moment" [APIFY]. |
| Boolean `_advanced` search | Yes [ADV]. | Arrays of terms with `:*` prefix matching. Listed as REST-only in the Apify changelog [APIFY]. |
| Pricing | Plan quotas [CRED]. | Per job: $0.012 on Free/Bronze, $0.006 on Silver, $0.004 on Gold and up, plus a small actor-start fee. The expired actor charges per run ($0.75 actor-start event) [APIFY][APIFY-EXP] (prices from Apify's public actor metadata). |

**Input mapping (Apify input → REST parameter)** [APIFY][API]

| Apify input | REST equivalent | Differences |
| --- | --- | --- |
| `titleSearch`, `titleExclusionSearch` | `title` / `title_advanced` | Arrays of terms with `:*` prefix. How array items combine (OR or AND) is **not documented**. |
| `locationSearch`, `locationExclusionSearch` | `location` / `location_advanced` | "phrase matching"; exact 'City, State/Region, Country' format; English names. |
| `descriptionSearch`, `descriptionExclusionSearch` | `description` / `description_advanced` | Covers title and description. Warned as "VERY intensive". |
| `organizationSearch`, `organizationExclusionSearch` | `organization_advanced` / `organization` | Prefix `:*` supported. |
| `domainFilter`, `domainExclusionFilter` | `domain`, `exclude_domain` | Exact match. |
| `ats`, `atsExclusionFilter` | `source`, `exclude_source` | Same values. |
| `aiEmploymentTypeFilter`, `aiWorkArrangementFilter`, `aiExperienceLevelFilter` | `ai_employment_type`, `ai_work_arrangement`, `ai_experience_level` | Same enums. |
| `aiTaxonomiesFilter`, `aiTaxonomiesPrimaryFilter`, `aiTaxonomiesExclusionFilter` | `ai_taxonomies_a`, `ai_taxonomies_a_primary`, `exclude_ai_taxonomies_a` | Same enums. |
| `aiLanguageFilter` | `ai_language` | |
| `aiVisaSponsorshipFilter` (boolean) | `ai_visa_sponsorship=only` | Apify has no "exclude" option. |
| `hasSalary` (alias `aiHasSalary`) | `has_salary` | |
| `hasNoLocation` | `has_no_location` | |
| `removeAgency` (boolean) | `organization_agency=exclude` | Apify has no "only" option. |
| `includeCompanyDetails` (alias `includeLinkedIn`) | `include_basic_organization_details` | |
| `liIndustryFilter`, `liIndustryExclusionFilter` | `organization_industry`, `exclude_organization_industry` | |
| `liOrganizationEmployeesGte` / `liOrganizationEmployeesLte` | `organization_headcount_gte` / `organization_headcount_lt` | Apify `Lte` is inclusive; REST `_lt` is exclusive [CHG]. |
| `liOrganizationSizeFilter` | `organization_size` | |
| `datePostedAfter` | `date_posted_gte` | They "don't recommend" it with recurring 1h/24h/7d runs [APIFY]. |
| `remoteOnlyLegacy` (deprecated) | `ai_work_arrangement=Remote OK,Remote Solely` | |
| `populateAiRemoteLocation`, `populateAiRemoteLocationDerived` | none (Apify only) | Copies `locations_derived` into the empty AI remote fields. |
| none | `date_created_*`, `cursor`, `offset`, `id`, `ai_education`, `organization_funding_*`, `organization_slug`, `include_beta` | Not in the Apify input schema. The README mentions "liOrganizationSlugFilter" in a tip, but the input schema does not define it [APIFY]. |

**Output:** the Apify output uses the same v1 field names as REST (`date_valid_through`, `ai_salary_min_value`, `org_linkedin_*`, integer `id`) [APIFY]. Beta classification fields are not listed in the Apify output table [APIFY].

---

## 2. The job object

### 2.1 Naming convention

- A bare name is the value as the ATS or job board supplied it [MIG].
- `_derived` means normalized by Fantastic.jobs [MIG].
- `ai_*` means extracted by an LLM [MIG].
- `org_*` means organization context [MIG].

Field counts: `active-ats` has 74 fields and `active-jb` has 73; 65 are shared [FIELDS]. Required fields on both are `id`, `title`, `url`, `source`, `source_type` and `date_created` [SCH][API]. `modified-ats` additionally requires `date_modified` and `modified_fields` [SCH].

Types below are as written in [SCH] ("X or null" means nullable). The example column uses values from the official sample files [SMP] unless another source is cited.

### 2.2 Core, source and description fields

| Field | Type | On | Meaning [SCH/API] | Example / notes |
| --- | --- | --- | --- | --- |
| `id` | integer (int64), required | ATS, JB | "The job's internal ID. Used for expiration." | `2503870793`. It was a string in the old API and is an integer in v1 [MIG]. |
| `title` | string, required | both | Job title. | `"Courier "` (the trailing space is in the sample) [SMP] |
| `organization` | string | both | Name of the hiring organization, as the source supplied it. | `"RLS Radiopharmacies"` |
| `organization_url` | string or null | both | URL to the organization's page. | On JB the sample holds a LinkedIn company URL; null in all 100 ATS sample rows [SMP]. |
| `organization_logo` | string or null | both | **Deprecated on ATS**: the ATS-supplied URL "can break or expire". Use `org_logo_permalink`. Still the primary logo field on JB [FIELDS][MIG]. | |
| `date_posted` | string (date-time) | both | Date and time of posting. | `"2026-12-05T01:12:30"` |
| `date_created` | string (date-time), required | both | Date and time of indexing. | `"2026-12-05T01:24:41.377688"` |
| `date_valid_through` | string or null | both | "Date & time of the future expiry date." (old name `date_validthrough`) [MIG] | `"2027-01-04T01:34:52"` (JB sample) |
| `date_modified` | string | ATS (6m), modified | Most recent modification. | |
| `modified_fields` | string[] | ATS (6m), modified | Names of the fields that changed. | `["title","salary"]` [MOD] |
| `url` | string, required | both | "The URL of the job." Apify: "can be used to direct traffic to apply for the job" [APIFY]. | `https://job-boards.greenhouse.io/rlsbio/jobs/4734151006` |
| `source` | string, required | both | Source ATS or job board. | `greenhouse`; JB: `linkedin`, `wellfound`, `ycombinator` |
| `source_type` | string enum, required | both | `ats` or `jobboard`. Always `ats` on ATS rows and `jobboard` on JB rows. | |
| `source_domain` | string | both | Domain of the career site or job board. "Not present for all ATS; use `domain_derived` instead." | `job-boards.greenhouse.io`, `pe.linkedin.com` |
| `source_slug` | string or null | ATS | The employer's slug on the ATS. "Currently populated for `greenhouse` only". | `"rlsbio"` |
| `domain_derived` | string | ATS | Employer website domain found by AI. About 96% filled, about 98% accurate on the filled ones; least accurate for non-US companies and generic names [ENR]. | `"rls.bio"` |
| `description_text` | string | both | Plain text, when `description_format=text`. | |
| `description_html` | string | both | Raw scraped HTML, when `description_format=html`. Sanitize it before rendering [API]. | |
| `employment_type` | string[] or null | both | Raw source values "like 'Full Time', 'Contract', 'Internship'". Use `ai_employment_type` instead. | ATS sample: `"Full-time"`, `"Full time"`, `"Contract: Full-Time"`; JB sample: `"FULL_TIME"` [SMP] |
| `salary` | object or null | both | Source salary object per the Google JobPosting schema. "Often partial or missing." | See 2.6. |

**URL vs apply URL:**
- There is one `url` field. The old JB `external_apply_url` was removed because LinkedIn no longer exposes it; "Use the job's `url` as the apply entry point" [MIG][CHG].
- `direct_apply` (JB) marks in-platform apply such as LinkedIn Easy Apply [FIELDS].
- A separate ATS apply URL: **not documented**. ATS jobs let users "directly apply with the employer" [APIFY].

### 2.3 Location fields

| Field | Type | On | Meaning | Example |
| --- | --- | --- | --- | --- |
| `locations` | object[] | both | Source-supplied objects per the Google JobPosting `jobLocation` schema [SCH][LOC]. | `[{"@type":"Place","address":{"@type":"PostalAddress","addressCountry":"","addressLocality":"Miramar"}}]` |
| `locations_alt` | string[] or null | ATS | Fallback location strings: scraped from HTML, or AI-structured for "~4 of 54" ATS. "Null when the schema-supplied `locations` is sufficient." | `["Palo Alto, CA, United States","San Francisco, CA, United States"]` |
| `location_requirements` | object[] or null | both | JobPosting `applicantLocationRequirements`. Where staff may be located for a work-from-home job. Captured only when it is present in that exact format [LOC]. | `[{"@type":"Country","name":"United Kingdom"}]` [HOME] |
| `location_type` | string or null | both | `'TELECOMMUTE'` per the JobPosting schema, to identify remote jobs. | `"TELECOMMUTE"` |
| `locations_derived` | string[] or null | both | Normalized, geocoded strings. "This is the field used for location search." Format is "City/County, Region, Country", always in English [LOC]. | `["London, England, United Kingdom"]` [HOME] |
| `cities_derived` | string[] or null | both | All cities from `locations_derived`. | `["London"]` |
| `counties_derived` | string[] or null | both | All counties. Described as "Only present when `cities_derived` is not". LOC says it is set when a county exists in addition to a city. See section 7. | `["Greater London"]` |
| `regions_derived` | string[] or null | both | All regions, states and provinces. | `["England"]` |
| `countries_derived` | string[] or null | both | All countries. | `["United Kingdom"]` |
| `timezones_derived` | string[] or null | both | Timezones for `locations_derived`. | `["Europe/London"]` |
| `lats_derived`, `lngs_derived` | number[] or null | both | Latitudes and longitudes for `locations_derived`. | `[51.5074456]`, `[-0.1277653]` |
| `locations_derived_structured` | StructuredLocation[] or null | both, **beta** | Per-location objects from geocode.earth/Pelias, returned only with `include_beta=true` [BETA]. | See 2.5. |

How `locations_derived` is built [LOC]:
- It uses Geoapify (OpenStreetMap data).
- Three inputs (`locations`, `locations_alt`, `location_requirements`) each go through a 14-step matching process.
- The first match in this priority order is used:
  1. `locations_alt` with a city
  2. `locations` with a city
  3. `locations_alt` with a region
  4. `locations` with a region
  5. `locations_alt` with any location
  6. `locations` with any location
  7. `location_requirements`

Country-specific rules [LOC]:
- UK regions are the constituent countries: `London, England, United Kingdom`.
- Berlin and Hamburg have no region: `Berlin, Germany`.
- Where a country uses municipalities, the municipality is stored as County or City. "A county set with Municipality is not searchable at the moment".

### 2.4 AI fields (`ai_*`)

An LLM reads the description, title, location and other page elements. It covers "roughly 99.9% of all jobs" and uses no outside information [ENR]. They warn: "While it can make mistakes, we've finetuned our process to make this very minimal" [ENR]. On Apify: "derived from the text with an LLM and might contain mistakes" [APIFY].

| Field | Type [SCH] | Meaning | Allowed values / example |
| --- | --- | --- | --- |
| `ai_salary_currency` | string or null | Currency, ISO 4217. | `"GBP"`, `"USD"`. A closed list is **not documented**. |
| `ai_salary_value` | number or null | Used when there is "a single salary with no range". | `19` |
| `ai_salary_min_value` | number or null | Minimum of a range. | `325000` |
| `ai_salary_max_value` | number or null | Maximum of a range. | `390000` |
| `ai_salary_unit_text` | string or null, enum | Salary period. | `HOUR`, `DAY`, `WEEK`, `MONTH`, `YEAR` |
| `ai_benefits` | string[] or null | Non-salary benefits. | `["Parental leave", ...]` |
| `ai_experience_level` | string, enum | Years of experience required. | `0-2`, `2-5`, `5-10`, `10+` |
| `ai_work_arrangement` | string, enum | "Remote Solely (no office), Remote OK (optional office), Hybrid, or On-site". | `Remote Solely`, `Remote OK`, `Hybrid`, `On-site` |
| `ai_work_arrangement_office_days` | integer or null | Office days per week, when Hybrid. | `1` |
| `ai_remote_location` | string[] or null | "When remote but restricted to a certain location, returns that location." | `["Sao Paulo, Brazil"]` [SMP]. The HOME example shows the string `"null"`, which contradicts the type [HOME]. |
| `ai_remote_location_derived` | string[] or null | `ai_remote_location` matched to the same location database as `locations_derived`. | `["São Paulo, São Paulo, Brazil"]` [SMP] |
| `ai_key_skills` | string[] | Key skills. | `["Kubernetes", ...]` |
| `ai_hiring_manager_name` | string or null | Hiring manager name, if present. | |
| `ai_hiring_manager_email_address` | string or null | Hiring manager email, if present. | |
| `ai_core_responsibilities` | string | A two-sentence summary. | |
| `ai_requirements_summary` | string | A two-sentence summary. | |
| `ai_working_hours` | integer | Required hours; "Defaults to 40 if not mentioned". | `40` |
| `ai_employment_type` | string[], enum | Employment type taken from the description. | `FULL_TIME`, `PART_TIME`, `CONTRACTOR`, `TEMPORARY`, `INTERN`, `VOLUNTEER`, `PER_DIEM`, `OTHER` |
| `ai_job_language` | string | Language of the description. | See 2.8 for the list. |
| `ai_visa_sponsorship` | boolean | "True if the job description mentions visa sponsorship opportunities." | |
| `ai_taxonomies_a` | string[], enum items | "Up to 5 taxonomies per job ordered by relevancy". The first item is the primary taxonomy. | See 2.8. |
| `ai_keywords` | string[] | Technologies, tools, skills, certifications and similar terms. | |
| `ai_education` | string[] or null, enum | Education explicitly mentioned. The LLM flags education that is "required, preferred, or desired" [API]. (Old name `ai_education_requirements` [MIG].) | `high school`, `associate degree`, `bachelor degree`, `professional certificate`, `postgraduate degree` |

`remote_derived` was **removed** in v1. Use `ai_work_arrangement` [MIG][CHG].

### 2.5 Organization fields

- On ATS these are opt-in with `include_basic_organization_details=true`. They are matched by domain or name lookup [SCH][FIELDS].
- On JB they are always returned, read directly from the job board [FIELDS].
- The LinkedIn mapping covers ">99% of jobs at roughly 99.4% accuracy" [ENR]. The Apify README says "Over 95% of jobs include LinkedIn Company data", with accuracy "99%" [APIFY].

| Field | Type | On | Meaning / example |
| --- | --- | --- | --- |
| `org_linkedin_slug` | string or null | both, **always returned** | LinkedIn URL slug, e.g. `tesla-motors`. The join key to `ats-organizations-advanced`. |
| `org_linkedin_id` | integer or null | both | LinkedIn's numeric company ID. This is not the job's `linkedin_id`. |
| `org_linkedin_name` | string or null | ATS only | The canonical LinkedIn name. JB exposes only `organization` [FIELDS]. |
| `org_linkedin_headcount` | integer or null | both | Employees on LinkedIn. |
| `org_linkedin_website` | string or null | both | The company website (not the LinkedIn URL) [MIG]. |
| `org_linkedin_size` | string or null | both | Employee range. Sample value format is `"201-500 employees"` [SMP]; the `organization_size` filter takes `201-500` [API]. |
| `org_linkedin_slogan` | string or null | both | |
| `org_linkedin_industry` | string or null | both | From LinkedIn's fixed list of about 400 industries [API]. Apify: "in the language of the company's HQ" [APIFY]. |
| `org_linkedin_followers` | integer or null | both | "Not populated for all companies." |
| `org_linkedin_headquarters` | string or null | both | e.g. `"Lake Mary, Florida"` |
| `org_linkedin_type` | string or null | both | e.g. `Privately Held`, `Public Company` [SMP]. A closed list is **not documented**. |
| `org_linkedin_founded_date` | string or null | both | Observed as an empty string `""` in samples [SMP]. |
| `org_linkedin_specialties` | string[] or null | both | |
| `org_linkedin_locations` | string[] or null | both | Full addresses. |
| `org_linkedin_description` | string or null | both | |
| `org_linkedin_recruitment_agency_derived` | boolean or null | both | "True if the company is a recruitment agency or job board (AI-identified)". Apify: "The accuracy may vary." |
| `org_crunchbase_categories` | string[] or null | ATS only | |
| `org_crunchbase_total_investment` | integer or null | ATS only | Total funding raised, in USD. |
| `org_logo_permalink` | string or null | ATS only | A stable hosted logo URL. |

### 2.6 Job-board-only fields (`active-jb`) [FIELDS][SCH]

| Field | Type | Meaning |
| --- | --- | --- |
| `linkedin_id` | integer (int64) | LinkedIn's public job ID (`linkedin.com/jobs/view/{linkedin_id}`). This is not `id`. |
| `direct_apply` | boolean | In-platform apply, such as Easy Apply. |
| `seniority` | string | Seniority as the job board lists it. Values can be localized (sample: `Intermedio`, `Pleno-sênior`, `其他`) [SMP][API]. |
| `recruiter_name`, `recruiter_title`, `recruiter_url` | string | The recruiter who posted the job. Drop them with `exclude_recruiter_fields=true`. |
| `ats_duplicate` | boolean or null | `true` = likely a duplicate of an ATS job; `false` = unique; `null` = not checked. Direct-apply rows are not checked [ENR][API]. |
| `no_jb_schema` | boolean | True when the listing has no structured schema data. "most AI-derived fields will be sparse or missing for these" [FIELDS]. |

**`salary` object** (Google JobPosting `MonetaryAmount`), as shown in the docs [HOME]:
```json
{"@type":"MonetaryAmount","currency":"GBP","value":{"@type":"QuantitativeValue","minValue":325000,"maxValue":390000,"unitText":"YEAR"}}
```

### 2.7 Values that can appear in `modified_fields` [CHG] (as of 2026-09-27)

These names can appear: `title`, `organization`, `date_posted`, `date_created`, `url`, `location_type`, `employment_type`, `source`, `source_type`, `description_text`, `description_html`, `date_valid_through`, `locations`, `locations_alt`, `location_requirements`, `salary`, `cities_derived`, `counties_derived`, `regions_derived`, `countries_derived`, `locations_derived`, `timezones_derived`, `lats_derived` and `lngs_derived`.

These are **no longer** tracked: `source_domain`, `organization_url`, `organization_logo` and `remote_derived`.

Whether `ai_*` fields are re-extracted after a modification: **not documented**. They do not appear in the list.

### 2.8 Full enum lists

- **`ai_taxonomies_a` / `ai_taxonomies_a_primary` / `exclude_ai_taxonomies_a`** (33 values) [API][NEW]: Technology, Healthcare, Management & Leadership, Finance & Accounting, Human Resources, Sales, Marketing, Customer Service & Support, Education, Legal, Engineering, Science & Research, Trades, Construction, Manufacturing, Logistics, Creative & Media, Hospitality, Environmental & Sustainability, Retail, Data & Analytics, Software, Energy, Agriculture, Social Services, Administrative, Government & Public Sector, Art & Design, Food & Beverage, Transportation, Consulting, Sports & Recreation, Security & Safety.
- **`ai_language` filter / `ai_job_language` values** (75 values) [API]: English, French, German, Spanish, Portuguese, Dutch, Italian, Swedish, Polish, Traditional Chinese, Chinese, Finnish, Japanese, Norwegian, Danish, Hungarian, Czech, Lithuanian, Greek, Romanian, Ukrainian, Korean, Indonesian, Turkish, Catalan, Hebrew, Slovak, Thai, Georgian, Latvian, Russian, Croatian, Vietnamese, Bulgarian, Slovenian, Serbian, Estonian, Azerbaijani, Arabic, Bosnian, Armenian, Malay, Icelandic, Afrikaans, Macedonian, Kazakh, Lao, Welsh, Mongolian, Tamil, Basque, Irish, Bengali, Albanian, Luxembourgish, Hindi, Kannada, Filipino, Odia, Burmese, Persian, Khmer, Urdu, Galician, Kurdish, Maltese, Marathi, Punjabi, Sinhala, Telugu, Tigrinya, Uzbek, Gujarati, Nepali, Inuvialuktun.
- **`ai_employment_type`:** `FULL_TIME`, `PART_TIME`, `CONTRACTOR`, `TEMPORARY`, `INTERN`, `VOLUNTEER`, `PER_DIEM`, `OTHER` [API].
- **`ai_work_arrangement`:** `On-site` ("no remote at all"), `Hybrid`, `Remote OK` ("fully remote, but an office is available"), `Remote Solely` ("fully remote, no office") [API].
- **`ai_experience_level`:** `0-2`, `2-5`, `5-10`, `10+` [API].
- **`ai_education`:** `high school`, `associate degree`, `bachelor degree`, `professional certificate`, `postgraduate degree` [API].
- **`ai_salary_unit_text`:** `HOUR`, `DAY`, `WEEK`, `MONTH`, `YEAR` [API].
- **`ai_visa_sponsorship`:** boolean. The filter takes `only` or `exclude` [API].
- **`organization_size`:** `1`, `2-10`, `11-50`, `51-200`, `201-500`, `501-1000`, `1001-5000`, `5001-10000`, `10001+` [API].
- **`seniority` (JB, English):** `Internship`, `Entry level`, `Associate`, `Mid-Senior level`, `Director`, `Executive`, `Not Applicable`. Values are case-sensitive and can be localized [API].
- **`source_type`:** `ats`, `jobboard` [API].
- **JB `source`:** `linkedin`, `wellfound`, `ycombinator` [API].

### 2.9 Beta fields (`include_beta=true`) [BETA]

- ATS only:
  - `classification_isco`, `classification_onet` and `classification_soc` are `{id, name}`.
  - `classification_lightcast_occupation` and `classification_lightcast_title` are `{id, name, confidence}`.
  - `classification_lightcast_skills` is `[{id, name, confidence}]`.
- ATS and JB: `locations_derived_structured`. Each entry has `lat` and `lon`, plus `borough`, `locality`, `localadmin`, `county`, `macrocounty`, `region`, `macroregion`, `dependency`, `country` and `continent`.
  - Each level carries its name, an `_a` abbreviation and a `_gid`.
  - `country` also carries `country_code` (ISO alpha-2) and `country_a` (alpha-3).
  - Every key is always present; null means unresolved.
- Beta fields are absent (not null) unless you opt in, and "may change without notice" [BETA].
- "We intend to replace the current version of locations_derived" with the structured data [BETA]. The two pipelines "may not always agree entry-for-entry" [BETA].

### 2.10 Complete sample job, exactly as in the official ATS sample file

This is record `id` 2503870793 from https://files.fantastic.jobs/sample-ats.json [SMP]. That file was generated with `description_format=html`, `include_basic_organization_details=true` and `include_beta=true` (inferred from which fields are present).

Note: in this official record `locations: "Miramar"` became `locations_derived: "Miramas, ... France"` (Geoapify). The beta `locations_derived_structured` resolved it to Miramar, Florida, United States.

```json
{
  "id": 2503870793,
  "date_posted": "2026-12-05T01:12:30",
  "date_created": "2026-12-05T01:24:41.377688",
  "title": "Courier ",
  "organization": "RLS Radiopharmacies",
  "organization_url": null,
  "date_valid_through": null,
  "locations": [
    {
      "@type": "Place",
      "address": {
        "@type": "PostalAddress",
        "addressCountry": "",
        "addressLocality": "Miramar"
      }
    }
  ],
  "locations_alt": null,
  "location_type": null,
  "location_requirements": null,
  "salary": null,
  "employment_type": null,
  "url": "https://job-boards.greenhouse.io/rlsbio/jobs/4734151006",
  "source_type": "ats",
  "source": "greenhouse",
  "source_domain": "job-boards.greenhouse.io",
  "source_slug": "rlsbio",
  "organization_logo": null,
  "cities_derived": [
    "Miramas"
  ],
  "counties_derived": [
    "Bouches-du-Rhône"
  ],
  "regions_derived": [
    "Provence-Alpes-Côte d'Azur"
  ],
  "countries_derived": [
    "France"
  ],
  "locations_derived": [
    "Miramas, Provence-Alpes-Côte d'Azur, France"
  ],
  "timezones_derived": [
    "Europe/Paris"
  ],
  "lats_derived": [
    43.582733
  ],
  "lngs_derived": [
    5.0025809
  ],
  "domain_derived": "rls.bio",
  "org_linkedin_slug": "rlsgroup",
  "ai_salary_currency": "USD",
  "ai_salary_value": 19,
  "ai_salary_min_value": null,
  "ai_salary_max_value": null,
  "ai_salary_unit_text": "HOUR",
  "ai_benefits": null,
  "ai_experience_level": "0-2",
  "ai_work_arrangement": "On-site",
  "ai_work_arrangement_office_days": null,
  "ai_remote_location": null,
  "ai_remote_location_derived": null,
  "ai_key_skills": [
    "Delivery driving",
    "Radiopharmaceutical handling",
    "Packaging",
    "DOT paperwork",
    "Vehicle maintenance",
    "Communication",
    "Computer skills",
    "Time management"
  ],
  "ai_hiring_manager_name": null,
  "ai_hiring_manager_email_address": null,
  "ai_core_responsibilities": "The courier is responsible for the safe packaging and timely delivery of radiopharmaceuticals to hospitals and healthcare facilities. They must also maintain delivery vehicles and complete all necessary Department of Transportation paperwork.",
  "ai_requirements_summary": "Candidates must possess a high school diploma or GED and a valid driver's license with a clean driving record. The role requires the ability to lift 60 pounds and a willingness to undergo drug testing and background checks.",
  "ai_working_hours": 40,
  "ai_employment_type": [
    "FULL_TIME"
  ],
  "ai_job_language": "English",
  "ai_visa_sponsorship": false,
  "ai_keywords": [
    "Radiopharmaceuticals",
    "Delivery",
    "Pharmacy operations",
    "DOT",
    "Logistics",
    "Healthcare",
    "Transportation",
    "Packaging",
    "Driving record",
    "Compliance",
    "Full-time"
  ],
  "ai_taxonomies_a": [
    "Logistics",
    "Healthcare",
    "Transportation"
  ],
  "ai_education": [
    "high school"
  ],
  "description_html": "<p><strong>Shift: Full-Time | Monday-Friday 2:30a-10:30a</strong></p>\n<p><strong>Pay starting at $19hr</strong></p>\n<p><strong>Job Summary</strong></p>\n<p>Support pharmacy operations by handling, packaging and delivering radiopharmaceuticals within regulatory guidelines to authorized recipients, such as hospitals, imaging facilities &amp; healthcare clinics within a 24-hour healthcare business environment.</p>\n<p>Couriers drive RLS company owned cars, not personal vehicles for deliveries.</p>\n<p><strong>Key Accountabilities:</strong></p>\n<ul>\n<li>Package and deliver radiopharmaceuticals, compliantly</li>\n<li>Process returns from customers</li>\n<li>Ensure timely delivery of the correct package to the customer</li>\n<li>Completes Department of Transportation (DOT) paperwork for deliveries</li>\n<li>Maintain cleanliness of delivery vehicles</li>\n<li>Other duties as assigned</li>\n</ul>\n<p><strong>Education and Experience:</strong></p>\n<ul>\n<li>Willingness to submit to a drug test and background check</li>\n<li>High School Diploma, GED, or equivalent experience</li>\n<li>Valid driver’s license to operate in necessary delivery area and clean driving record</li>\n<li>Ability to accommodate shift changes based on business needs.</li>\n<li>Willingness to work on an on-call basis, with the expectation that you can arrive to the pharmacy within 45 minutes.</li>\n<li>Proof of vaccination for Covid 19 to meet compliance obligations for Customer mandated on-site requirements</li>\n<li>Must be able to lift 60 pounds.</li>\n</ul>\n<p><strong>Desired Capabilities:</strong></p>\n<ul>\n<li>Previous delivery driving experience. &nbsp;</li>\n<li>Previous experience handling/transporting radiopharmaceuticals &nbsp;</li>\n<li>Ability to take direction to perform duties &nbsp;</li>\n<li>Ability to effectively communicate. &nbsp;</li>\n<li>Basic computer skills.</li>\n</ul>",
  "org_linkedin_id": 14811912,
  "org_linkedin_headcount": 458,
  "org_linkedin_website": "http://www.rls.bio",
  "org_linkedin_size": "201-500 employees",
  "org_linkedin_slogan": null,
  "org_linkedin_industry": "Pharmaceutical Manufacturing",
  "org_linkedin_followers": 12252,
  "org_linkedin_headquarters": "Lake Mary, Florida",
  "org_linkedin_type": "Privately Held",
  "org_linkedin_founded_date": "",
  "org_linkedin_specialties": [],
  "org_linkedin_locations": [
    "255 Primera Blvd, Suite 440, Lake Mary, Florida 32746, US"
  ],
  "org_linkedin_description": "At RLS Radiopharmacies, we harness the power of radiopharmaceuticals to deliver precise doses of radiation to targeted tissues and organs, aiding physicians in the diagnosis and treatment of potentially life-threatening conditions. As the only nationwide radiopharmacy network in the United States accredited by the Joint Commission, we set the standard for excellence in our field. Our dedicated in-house couriers and delivery fleet guarantee that your orders arrive exactly when and where they are needed. Our tailored compounding solutions offer unparalleled flexibility. \n",
  "org_linkedin_recruitment_agency_derived": false,
  "org_linkedin_name": "RLS Radiopharmacies",
  "org_crunchbase_categories": [
    "Health Care",
    "Pharmaceutical",
    "Health Care Products Manufacturing",
    "Manufacturing"
  ],
  "org_crunchbase_total_investment": 0,
  "org_logo_permalink": "https://crustdata-media.s3.us-east-2.amazonaws.com/company/298562efd647ec06ecfba4f6c54b4f156d5b41c576178ad4cd29ae4c7462d982.jpg",
  "classification_isco": {
    "id": "9621",
    "name": "Messengers, Package Deliverers and Luggage Porters"
  },
  "classification_onet": {
    "id": "43-5021.00",
    "name": "Couriers and Messengers"
  },
  "classification_soc": {
    "id": "43-5021",
    "name": "Couriers and Messengers"
  },
  "classification_lightcast_occupation": {
    "id": "36111010",
    "name": "Courier / Messenger",
    "confidence": 1
  },
  "classification_lightcast_title": {
    "id": "ETF39FEBDCBE9BB09D",
    "name": "Courier",
    "confidence": 1
  },
  "classification_lightcast_skills": [
    { "id": "KS1227P6FBK34WLH6X8Z", "name": "Computer Literacy", "confidence": 0.7733645439147949 },
    { "id": "ESE495A4017EB9404B8C", "name": "Valid Driver's License", "confidence": 1 },
    { "id": "KS121YT721BY2F3M5YDR", "name": "Cleanliness", "confidence": 0.551496148109436 },
    { "id": "KS124046TRJDP25WFPYC", "name": "Packaging And Labeling", "confidence": 0.9901960492134094 },
    { "id": "ESA2046B83319C31C349", "name": "Lifting Ability", "confidence": 1 },
    { "id": "ES76EAFFCB7FAE2C51CD", "name": "Good Driving Record", "confidence": 1 },
    { "id": "ES6A7D291D9512E8EAF5", "name": "Merchandise Returns", "confidence": 1 },
    { "id": "ES30385E45104DAD5234", "name": "Pharmacy Operations", "confidence": 1 },
    { "id": "KS128CC6QNQSM89DN54G", "name": "Radiopharmacology", "confidence": 1 }
  ],
  "locations_derived_structured": [
    {
      "lat": 25.97516,
      "lon": -80.335731,
      "borough": null,
      "borough_a": null,
      "borough_gid": null,
      "locality": "Miramar",
      "locality_a": null,
      "locality_gid": 85932323,
      "localadmin": null,
      "localadmin_a": null,
      "localadmin_gid": null,
      "county": "Broward County",
      "county_a": "BO",
      "county_gid": 102084727,
      "macrocounty": null,
      "macrocounty_a": null,
      "macrocounty_gid": null,
      "region": "Florida",
      "region_a": "FL",
      "region_gid": 85688651,
      "macroregion": null,
      "macroregion_a": null,
      "macroregion_gid": null,
      "dependency": null,
      "dependency_a": null,
      "dependency_gid": null,
      "country": "United States",
      "country_a": "USA",
      "country_code": "US",
      "country_gid": 85633793,
      "continent": "North America",
      "continent_gid": 102191575
    }
  ]
}
```

(The `classification_lightcast_skills` items are reformatted onto single lines. The values are unchanged.)

A shorter "Example ATS response" without a description also appears in the docs source [HOME]. Its `id` is 2117296904 (Anthropic, London).

**Job-board excerpt** (JB-only fields from https://files.fantastic.jobs/sample-jb.json, `id` 2503896813; recruiter values replaced with placeholders here) [SMP]:
```json
{
  "id": 2503896813,
  "linkedin_id": 4496145881,
  "title": "Desarrollador Senior de Aplicaciones Web (10 años exp)",
  "organization_url": "https://www.linkedin.com/company/lainds",
  "locations": [{"@type": "Place", "address": {"@type": "PostalAddress", "addressRegion": "", "addressCountry": "", "addressLocality": "Perú"}}],
  "locations_derived": ["Peru"],
  "url": "https://pe.linkedin.com/jobs/view/desarrollador-senior-de-aplicaciones-web-10-a%C3%B1os-exp-at-lain-ds-4496145881",
  "source": "linkedin",
  "source_type": "jobboard",
  "source_domain": "pe.linkedin.com",
  "employment_type": null,
  "seniority": "Intermedio",
  "direct_apply": true,
  "ats_duplicate": null,
  "no_jb_schema": true,
  "recruiter_name": "<string>",
  "recruiter_title": "",
  "recruiter_url": "<string>",
  "ai_job_language": "Spanish"
}
```

### 2.11 Observed in the official sample files (100 ATS rows, 100 JB rows) [SMP]

These counts describe these two files only. They are not documented rates.

- **ATS file:** 90 greenhouse, 6 lever.co, 4 workday. `source_slug` is filled only for greenhouse.
- **Always filled in both files:** `ai_experience_level`, `ai_work_arrangement`, `ai_employment_type`, `ai_job_language`, `ai_taxonomies_a`, `ai_key_skills`, `ai_keywords`, `ai_core_responsibilities` and `ai_requirements_summary`.
- **Salary:** `ai_salary_unit_text` was null in 24/100 ATS and 61/100 JB rows. Raw `salary` was null in 100/100 ATS and 90/100 JB rows.
- **Location:** `locations_derived` was null in 3/100 ATS rows. In those rows the raw locality was `"Remote"`, and two of them had `ai_remote_location` set. JB: 0/100 null.
- **Multiple locations:** ATS rows had 1 location (82), 2 (8), 3 (2) and 5 (5). All JB rows had 1.
- **`ats_duplicate` (JB):** true 30, false 45, null 25. Every null was a row with `direct_apply=true`.
- **`no_jb_schema`:** true in 38 rows and null (not false) in 62.
- **`date_valid_through`:** null in 98/100 ATS and 38/100 JB rows.
- **`ai_job_language` (JB):** English 88, Italian 5, Spanish 4, Portuguese 3.

---

## 3. Filters available on their side (for ingestion)

All list parameters take comma-separated values. "Input a comma-separated list." [API] The table covers every parameter of `active-ats` (46) and `active-jb` (47) [API][NEW].

### 3.1 Response shape and paging

| Parameter | Applies to | Notes |
| --- | --- | --- |
| `time_frame` | both | Required. `1h`, `24h`, `7d`, `6m`. |
| `limit` / `offset` / `cursor` | both | See 1.6. |
| `description_format` | both | `text` or `html`; omit it to get no description. |
| `include_basic_organization_details` | ATS | Adds the `org_*` fields (2.5). |
| `exclude_recruiter_fields` | JB | Drops the three recruiter fields. |
| `include_beta` | both | Adds the beta fields (2.9). |

### 3.2 Text search

| Parameter | Searches | Syntax |
| --- | --- | --- |
| `title` | Title | Google-style [API]: `software engineer` = both words; `"software engineer"` = exact phrase; `software OR engineer` = either; `-engineer` = exclude. |
| `description` | Title **and** description combined, in one index | Same syntax as `title`. Not available on JB with `6m`. |
| `location` | `locations_derived` | Full English names, no abbreviations: `United States`, not `US`. US states need the country: `California, United States`. UK cities need the constituent country: `Birmingham, England, United Kingdom`. Several locations: `"United States" OR "United Kingdom"` [API][LOC]. |
| `organization` / `exclude_organization` | Source organization name | **Exact, case-sensitive** list. Double-quote any value that contains a comma or parentheses: `organization="4imprint, Inc."` [API]. |
| `title_advanced`, `description_advanced`, `location_advanced`, `organization_advanced` | as above | Boolean operators [ADV]: `&` AND, `\|` OR, `!` NOT, `<->` followed-by, `<N>` within distance, `'phrase'`, `( )`, `:*` prefix. They override the bare parameter. They "require an explicit operator between every pair of terms"; `title_advanced=software engineer` returns 400. `&` binds tighter than `\|`, and `!` binds tightest. Case-insensitive. Different `_advanced` parameters are ANDed together. |

More search rules:
- `OpenAI` and `Open AI` are matched differently, so list both [ADV].
- Single-quoted phrases don't support `:*`. Use `<->` instead [ADV].
- Special characters are not searchable "literally or reliably". `C++`, `C#` and `.NET` may reduce to their alphanumeric part. "Search for the meaningful alphanumeric term, then filter the returned field" [FAQ].
- URL-encode `&` as `%26`. It is "the most common pitfall" [ADV].
- Location examples:
  - `'United States' & !California` [ADV]
  - `Germany & !(Berlin | Munich)` [ADV]
  - `England & !London`, the stricter form of "UK excluding London" [ADV]
- Multi-word places like "New York" match as separate words unless quoted or joined with `<->` [ADV].
- Ambiguous cities: `Birmingham OR London` can match the US or Canada. Use `"Birmingham, England, United Kingdom"` [LOC].
- Use the Geoapify playground to find the correct place names [LOC].

### 3.3 Dates

| Parameter | Applies to | Notes |
| --- | --- | --- |
| `date_posted_gte`, `date_posted_lt` | both | ISO 8601, UTC. |
| `date_created_gte`, `date_created_lt` | both | The indexing time; recommended for syncs [TIME]. |
| `date_modified_gte`, `date_modified_lt` | modified-ats | |

All ranges use `_gte` for an inclusive lower bound and `_lt` for an exclusive upper bound [CHG].

### 3.4 Source and organization

| Parameter | Applies to | Values / notes |
| --- | --- | --- |
| `source`, `exclude_source` | both | ATS values (1.1); JB values `linkedin`, `wellfound`, `ycombinator`. |
| `domain`, `exclude_domain` | ATS | Employer domain(s), e.g. `nvidia.com`. Matches `domain_derived` ("LLM agent with 99% accuracy"). Useful for employers that use several ATS [API]. |
| `organization_slug`, `exclude_organization_slug` | both | LinkedIn slug, exact. "Generally more reliable than `organization`". The only way to filter names with parentheses [API]. |
| `organization_industry`, `exclude_organization_industry` | both | The exact LinkedIn industry name, case-sensitive. Quote values that contain commas [API]. |
| `organization_headcount_gte` / `organization_headcount_lt` | both | LinkedIn headcount. |
| `organization_size` | both | Bucket enum (2.8). |
| `organization_funding_gte` / `organization_funding_lt` | ATS | Crunchbase total funding, USD. |
| `organization_agency` | both | `only` or `exclude`. Recruitment and staffing agencies. |
| `id` | both | Internal IDs. "useful for refreshing rows you already store" [API]. |
| `linkedin_id` | JB | LinkedIn job IDs. |

### 3.5 AI-derived and other filters

| Parameter | Applies to | Match semantics |
| --- | --- | --- |
| `ai_experience_level` | both | Any of the listed values. |
| `ai_work_arrangement` | both | Any of the listed values. For any remote flexibility use `Hybrid,Remote OK,Remote Solely` [API]. |
| `ai_employment_type` | both | Overlap match. |
| `ai_language` | both | Matches `ai_job_language`. |
| `ai_education` | both | Overlap match; `bachelor degree` does not also match high-school-only jobs [API]. |
| `ai_taxonomies_a` | both | Any assigned taxonomy (broad). |
| `ai_taxonomies_a_primary` | both | The first taxonomy only. |
| `exclude_ai_taxonomies_a` | both | Excludes a job if **any** of its taxonomies is listed. |
| `ai_visa_sponsorship` | both | `only` or `exclude`. |
| `has_salary` | both | `true` means raw or AI salary is present. |
| `has_no_location` | both | `true` means `locations_derived` is null. Never combine it with `location`; that always returns zero rows [API]. |
| `seniority` | JB | Case-sensitive, localized strings. |
| `employment_type` | JB | **Deprecated** raw values. |
| `direct_apply` | JB | `only` or `exclude`. "almost no overlap with the ATS feed" [API]. |
| `exclude_ats_duplicate` | JB | Drops `ats_duplicate=true` rows [API][ENR]. |

### 3.6 Reliability notes the docs give

| Filter | Their warning |
| --- | --- |
| `description` / `description_advanced` | "expensive on time_frame=6m"; can time out; returns 400 on JB with `6m`. Apify: "VERY intensive and at risk of time-out" [ADV][APIFY]. |
| `organization` | Exact and case-sensitive. Prefer `organization_slug` [API]. |
| `seniority` | "many employers default to `Not Applicable`"; localized values. Prefer `ai_experience_level` [API]. |
| `ai_visa_sponsorship` | "not all companies are very clear about their requirements" [API]. |
| `exclude_ai_taxonomies_a` (Apify `aiTaxonomiesExclusionFilter`) | "very broad"; "'Healthcare' might exclude Software Engineer job in Healthcare" [APIFY]. |
| `datePostedAfter` (Apify) / `date_posted_*` | Several ATS default the time to 00:00; "be wary of duplicate jobs". Not recommended with recurring windows [APIFY]. |
| `domain` | "Please report any mistakes" (LLM-mapped, 99%) [API]. |
| `location` (municipality counties) | "A county set with Municipality is not searchable at the moment" [LOC]. |
| `employment_type` (JB) | Deprecated, country-specific values [API]. |
| `exclude_ats_duplicate` | Beta; "precision over recall"; some duplicates slip through [ENR]. |

---

## 4. Their recommendations and warnings (short quotes)

| Topic | Quote | Source |
| --- | --- | --- |
| Usage model | "designed for recurring requests where the results are stored in your own database" | [HOW] |
| No semantic search | "we don't provide keyword expansion, semantic search, synonyms, or similarity" | [HOW] |
| 24h cadence | "make your request during the same hour every day" | [STRAT] |
| Duplicates | "This way you will never receive duplicate jobs in your database." | [STRAT] |
| Incremental key | "Use this for incremental syncs." (about `date_created`) | [TIME] |
| Recovery | "use **`date_created_gte`** (rather than `date_posted_gte`)" | [STRAT] |
| Pagination | "Pick one strategy per ingestion job and stick with it" | [STRAT] |
| Backfill | "We strongly recommend using `cursor` instead." (for `6m`) | [STRAT] |
| Expired during backfill | "Don't pause `expired-ats` / `expired-jb` polling while the backfill runs" | [STRAT] |
| Expired 6m | "Avoid `time_frame=6m` for routine polling" | [STRAT] |
| JB freshness | "you'll need your own freshness logic (e.g. age-out anything older than N days)" | [EXP] |
| AI fields | "LLM Extractions are performed by a probabilistic llm model." | [ENR] |
| AI fields (Apify) | "derived from the text with an LLM and might contain mistakes" | [APIFY] |
| Enrichment (Apify) | "a simple one-shot prompt on each job description, so there might be some errors" | [APIFY] |
| Dedupe (cross-feed) | "we recommend layering a fuzzy deduplication pass on top of this flag" | [ENR] |
| Dedupe (Apify) | "we recommend further deduplication on title + organization" | [APIFY] |
| Same job, many cities | "create the same job listing for multiple cities or states" | [APIFY] |
| Agency flag | "If the company is a recruitment agency or job board" … "The accuracy may vary." | [APIFY] |
| HTML | "sanitize before rendering on a web page" | [API] |
| Description timeouts | "If a query times out, simplify it, lower `limit`, or shrink the window" | [ADV] |
| Location format | "Use **full names**, abbreviations are not supported." | [API] |
| Location precision | "we recommend including the country and using double quotes" | [LOC] |
| Location spelling | "always in English. For example `Munich` and not `Muenchen`" | [LOC] |
| Own normalizer | "you can use the raw `locations` and `locations_alt` fields" | [ENR] |
| Special chars | "filter the returned field for the exact spelling in your application" | [FAQ] |
| Front-end calls | "we discourage calling this API from the front-end" | [FAQ] |
| Count endpoints | "not designed for frequent use" | [CNT] |
| Quota headers | "rely on the `x-api-jobs-this-request` header" for exact usage | [CRED] |
| Org advanced | "cache results by `org_linkedin_slug` and only refresh after the 1st of the month" | [ORGADV] |
| Expired actor | "You must run this Actor every single day." | [APIFY-EXP] |
| Beta | "their shape or availability may change without notice" | [BETA] |

---

## 5. Known gaps and edge cases (from the docs only)

| # | Case | Status | What the docs say |
| --- | --- | --- | --- |
| 1 | One job with several locations | **documented** | `locations_derived` and the other `*_derived` fields are arrays [SCH]. ATS content dedupe keeps "separate versions of a job for different locations" [FAQ]. Apify says organizations often post "the same job listing for multiple cities or states" [APIFY]. The sample has rows with 5 derived locations [SMP]. How lats, lngs and timezones line up index-by-index with `locations_derived`: **not documented**. |
| 2 | Remote job with no location | **documented** | `has_no_location=true` finds rows with null `locations_derived` [API]. `ai_remote_location` and `ai_remote_location_derived` hold remote restrictions [SCH]. `location_type='TELECOMMUTE'` and `location_requirements` follow the JobPosting schema [SCH][LOC]. Sample rows whose raw locality is "Remote" have null `locations_derived` [SMP]. Apify's `populateAiRemoteLocation*` copies `locations_derived` into empty AI remote fields [APIFY]. |
| 3 | Missing AI fields | **documented** | Coverage is "roughly 99.9%" [ENR]. Many `ai_*` fields are nullable [SCH]. JB rows with `no_jb_schema=true` have "sparse or missing" AI fields [FIELDS]. |
| 4 | Wrong AI values | **documented** | LLM output "can make mistakes" [ENR]. Visa detection depends on the wording of the description [API]. |
| 5 | Salary ranges and units | **documented** | A single value goes in `ai_salary_value`; a range goes in `_min_value`/`_max_value`; the unit is HOUR, DAY, WEEK, MONTH or YEAR; the currency is ISO 4217 [SCH]. Raw `salary` is "Often partial or missing" [SCH]. Currency conversion or annualization: **not documented**. |
| 6 | Duplicates inside ATS | **documented** | Unique by URL. Since 2026-07-16, ATS rows matching on title + organization + description + locations + location_requirements are suppressed even with different URLs [FAQ][CHG]. "organizations occasionally create duplicates themselves" [APIFY]. |
| 7 | Duplicates between ATS and LinkedIn | **documented** | `ats_duplicate` and `exclude_ats_duplicate` use title + org name + country, or title + LinkedIn company + country, as exact matches. Known misses [ENR]: the JB job indexed before the ATS job; ATS jobs older than 6 months; programmatic re-posts (Appcast, Adzuna) with small edits; different titles or names. Direct-apply rows are not checked (`null`) [API]. |
| 8 | Repost of the same job | **partly documented** | Reposted jobs can show up in new `1h`/`24h`/`7d` windows ("a reposted job") [APIFY]. Whether a repost gets a new `id`: **not documented**. Jobs are unique by URL [FAQ]; same-URL repost behaviour is **not documented**. |
| 9 | Posted date bumped for "freshness" | **documented** | Only counted as a modification if the new `date_posted` is older than 14 or 30 days [MOD]. |
| 10 | Expired, then reopened | **not covered by docs** | Nothing about a job ID leaving the expired list or coming back. |
| 11 | Jobs older than 6 months still live | **documented** | Auto-expired at 6 months "even if the listing is still live at its source" [STATS][EXP]. |
| 12 | Wellfound and Y Combinator expiry | **documented** | Never expired by Fantastic.jobs; you need your own age-out rule [EXP]. |
| 13 | LinkedIn field changes | **documented** | There is no `modified-jb`, so JB rows are never re-checked for field changes [MOD]. |
| 14 | Language of postings | **documented** | `ai_job_language` and the `ai_language` filter (75 languages, including Arabic) [API]. LinkedIn `seniority` strings can be localized [API]. `org_linkedin_industry` may be "in the language of the company's HQ" [APIFY]. Whether `ai_*` summaries are written in English or in the posting's language: **not documented**. |
| 15 | Arabic or non-English place names | **partly documented** | `locations_derived` is always English, and searches must use English names [LOC]. How Arabic-script raw locations (e.g. "القاهرة") are normalized: **not documented**. The structured beta location data may disagree with `locations_derived` [BETA]. The official sample keeps diacritics in derived names (e.g. "São Paulo, São Paulo, Brazil") [SMP]. |
| 16 | Region naming in Egypt and the Gulf (e.g. "Cairo, Cairo Governorate, Egypt"?) | **not covered by docs** | Only the US, UK, Netherlands and Germany conventions are documented [LOC]. Their advice is to check the Geoapify playground [LOC]. |
| 17 | Wrong geocoding | **observed in official sample** | "Miramar" became Miramas, France in `locations_derived`, while the beta structured field gave Miramar, Florida (2.10) [SMP]. The docs say the two pipelines "may not always agree" [BETA]. |
| 18 | Ambiguous short location text ("CA") | **documented** | "is it Canada or California?" is given as an example of difficulty [LOC]. |
| 19 | Same employer under many names or ATS | **documented** | Use `domain` or `organization_slug` instead of `organization` [API]. |
| 20 | `date_posted` with no time | **documented (Apify)** | "several ATS don't include time and default to 00:00" [APIFY]. |
| 21 | Agency postings | **documented** | `org_linkedin_recruitment_agency_derived` is AI-identified [SCH]; filter with `organization_agency` [API]. |
| 22 | Hiring-manager and recruiter personal data | **documented as fields** | `ai_hiring_manager_name` and `_email_address` appear "if present" [SCH]; JB recruiter fields can be excluded [API]. Guidance on handling this data: **not documented**. |
| 23 | Wrong company mapping | **documented** | About 99.4% accurate; "please report it" [ENR]. |
| 24 | Org fields missing on older rows | **documented** | Four basic org fields were filled for newly indexed jobs only, with the `6m` backfill "in progress" (v1 changelog) [CHG]. |
| 25 | `id` type | **documented** | An integer in v1 (it was a string before) [MIG]. |

---

## 6. Credits, limits and plans

### 6.1 What consumes what [CRED][NEW][CNT]

| Item | Jobs credits | API Requests |
| --- | --- | --- |
| `active-ats` / `active-jb` | **1 per job returned** (5 jobs = 5 credits) | 1 per call |
| `modified-ats` | 0 | 1 per call |
| `expired-ats` / `expired-jb` | 0 | 1 per call |
| `ats-organizations` / `ats-organizations-advanced` | 0 | 1 per call |
| `active-ats-count` / `active-jb-count` | 0 | 1 per call |

- "Most plans have half the number of 'API Requests' compared to the number of 'Jobs'." [CRED]
- API Requests have a **hard limit on all plans**. Jobs overages are allowed on some plans [CRED].
- Rate limit: "Each plan is limited to 600 requests per minute" [CRED]. Exceeding it returns 429 with `retry-after` [API].
- Max per request: `limit` ≤ 1000 [API]. Request timeout: 60 s [FAQ]. Request length: under 10,000 characters [FAQ].
- Response headers [CRED]: `x-api-jobs-this-request` (exact), `x-api-jobs-remaining`, `x-api-jobs-limit`, `x-api-requests-remaining`, `x-api-requests-limit`, `x-api-next-billing-date`.
  - The `remaining` values are cached for a few seconds.
  - Over quota, `remaining` goes negative [CHG].
- Upgrades are prorated. The credit is based on the largest of three shares: time elapsed, Jobs used or Requests used [CRED].

### 6.2 Plans (prices exclude tax) [WEB][CRED]

| Plan (price/month) | Jobs/month | API requests/month | Overage per job | Expired API | Modified API | Org enrichment |
| --- | --- | --- | --- | --- | --- | --- |
| Free trial, 14 days, no card | 500 | 100 | — | no | no | — |
| $45 | 5,000 | 2,500 | — | no | no | Basic |
| $95 (Starter-20k) | 20,000 | 10,000 | — | yes | no | Basic |
| $175 (Pro-50k) | 50,000 | 25,000 | — | yes | yes | Basic |
| $250 (Pro-100k) | 100,000 | 50,000 | $0.0025 | yes | yes | Advanced |
| $500 | 250,000 | 125,000 | $0.0020 | yes | yes | Advanced |
| $900 | 500,000 | 250,000 | $0.0018 | yes | yes | Advanced |
| $1,600 | 1,000,000 | 500,000 | $0.0016 | yes | yes | Advanced |
| $2,800 | 2,000,000 | 1,000,000 | $0.0014 | yes | yes | Advanced |
| Custom | 2M–15M | Custom | Volume pricing | yes | yes | Advanced |

Notes on the table:
- The yes/no values come from the WEB comparison table (rendered as icons) and from CRED: Expired from $95, Modified from $175 ("Each Pro plan"), Advanced org from Pro-100k ($250) [CRED][WEB].
- The plan names Starter-20k, Pro 50k and Pro-100k come from CRED. The names of the other tiers are **not documented** in the pages read.
- The "—" overage cells for $45–$175 mean no overage is listed. Whether requests are blocked at the quota on those plans: **not documented** explicitly.

### 6.3 Volume references for sizing

- `modified-ats` returns about 100k–150k jobs per day; these cost no Jobs credits [MOD].
- The `expired` `6m` window returns "tens of millions of IDs" [STRAT].
- Use the count endpoints with `time_frame=1m` for monthly volume, or `6m` for backfill size [CNT].

---

## 7. Inconsistencies between official pages (for engineers to watch)

1. **What the `6m` window is based on.** REST says jobs "indexed in the last 6 months" [STRAT]. The Apify README says jobs "posted during the last 6 months" [APIFY].
2. **Posted-date threshold for modifications.** MOD and STRAT say "older than 14 or 30 days (depending on the ATS)". TIME says "older than 14 days".
3. **`7d`/`6m` refresh rate.** The time-frame table says "every 1–3 minutes"; the same page also says "roughly every minute" [NEW]. STRAT says 1–3 minutes.
4. **`counties_derived`.** The schema says "Only present when `cities_derived` is not" [SCH]. LOC says `counties_derived` "will be set if a county is present in addition to a city". The official sample has both set in the same row [SMP].
5. **`ai_remote_location` type.** The schema says string[] or null [SCH]. The HOME example shows the string `"null"` [HOME].
6. **ATS count.** Docs say 60 [ATS]. The Apify actor description and the expired-actor README say 58 [APIFY][APIFY-EXP].
7. **JB monthly volume.** "11M+" [HOME]; "9M+" [WEB].
8. **Hourly LinkedIn scope.** NEW lists seven countries. HOW says English-speaking countries "and Tech roles".
9. **Apify memory above 2,000 jobs.** The README says 512 MB; the input schema says 1 GB [APIFY].
10. **Apify expired actor price.** The main actor README says "$20 per month". The expired actor README says "charged per run", and Apify metadata shows a $0.75 actor-start event [APIFY][APIFY-EXP].
11. **Company mapping coverage.** ">99% of jobs at roughly 99.4% accuracy" [ENR]; "Over 95% of jobs include LinkedIn Company data", "99%" [APIFY].
12. **Rolling vs hour-aligned windows.** `1h` and `24h` are called "Rolling", but the examples show hour-aligned windows (a 09:15 call returns 07:00–08:00) [NEW][STRAT].
