# Onboarding today: code map (14 Dec 2026, read-only survey)

Condensed from a read-only survey. Paths: `FE` = `plato-job-seeker-native-fe/`, `BE` = `plato-native-be/src/modules/`, `SCHEMA` = `plato-native-be/prisma/schema/`.

## How it works today

- One route: `FE/app/onboarding/page.tsx`, steps by `?step=1|2|connect` (3 and 4 are legacy aliases). `?return=` = edit mode.
- Steps: `FE/app/onboarding/steps/build-profile.tsx` (documents), `preferences.tsx`, `connect.tsx`. Layout and stepper: `FE/app/onboarding/components/onboarding-layout.tsx`. `coming-soon.tsx` is dead.
- "Completed" = `JobSeekerPreference.source === 'USER_CONFIRMED'` (`BE/auth/auth.controller.ts:172-176`). No middleware check. Redirects only at `FE/app/(app)/page.tsx:94` and `FE/components/auth-form.tsx:131,143,261`.
- Components imported from the onboarding folder elsewhere (moving them breaks these): `FormSelect` (`steps/preferences.tsx:502`) used by settings, profile documents tab, extension apply modal; `components/option-combobox.tsx` used by `app/search/page.tsx`; `components/tag-input.tsx` used by `components/skills-editor.tsx`; `components/required-mark.tsx` used by `components/auth-form.tsx`.
- Tour anchors: `FE/lib/tours.ts:1232-1286`.

## API used by onboarding

- Documents: `POST/GET /job-seeker/documents`, `PUT /job-seeker/documents/:id/replace`, `GET /job-seeker/documents/status` (`FE/lib/documents/api.ts`; `BE/documents/documents.controller.ts`, 10 MB, 3 replacements).
- Profile: `POST /job-seeker/profile/analyze`, `GET/PATCH /job-seeker/profile`, `PATCH /job-seeker/profile/location` (`BE/profile-extraction/profile-extraction.controller.ts`).
- Preferences: `GET/PATCH /job-seeker/preferences`, `POST /job-seeker/preferences/estimate` (`BE/preferences/preferences.controller.ts`, schema in `preferences.schema.ts:53-106`).
- Form answers bank: `GET/POST /job-seeker/applications/intake` (`BE/apply/apply.controller.ts:105-111`, `BE/apply/intake.ts:21-212`, stored in `JobSeeker.apply_facts` Json).
- Extension: `POST /extension/pairing/start`, `GET /extension/progress`.
- Account: `GET/PATCH /auth/me`, `POST /auth/me/photo`.

## Models

- `JobSeekerPreference` (`SCHEMA/user.prisma:229-277`): roles, preferred_job_types, preferred_industries, preferred_locations, work_setup, salary_min/max/currency/period, things_to_avoid, avoid_companies, avoid_words, source, seniority, years_experience, availability, employment_status, willing_to_relocate, visa_sponsorship_required, relocation_note, sponsorship_note, linkedin_url, work_authorization, auto_apply_consent, github_url, portfolio_url, email/push notifications, ai_recommendations.
- `JobSeeker` (`user.prisma:29-80`): bio, avatar_url, location Json {city,country}, website, birth_date (no writer), skills, apply_answers, apply_facts, extension_settings.
- Profile tables: JobSeekerExperience, JobSeekerEducation (no GPA), JobSeekerCertification, JobSeekerLanguage (proficiency free text), JobSeekerSocialLink, JobSeekerDocument (+Version).
- `User.gender` (no writer), `User.avatar_key`.

## The design's keys against today's fields

| key | today | gap |
|---|---|---|
| titles | `preferences.roles` string[] | none |
| level | `preferences.seniority`, single value (internship…executive) | design is multi, 5 options |
| type | `preferred_job_types` | none |
| style | `work_setup` (remote, hybrid, onsite, any) | none |
| places | `preferred_locations` string[] | free text today |
| when | none | new |
| pay | `salary_min/max/currency/period` | design is one free-text amount |
| neg | `apply_facts.salary_negotiable` | not a preference |
| size | none | new |
| lang | none | new |
| inds | `preferred_industries` (35 values) | option list differs |
| wish | none (partial: JobAlert kind COMPANY) | new |
| avoid | `avoid_words` (+ `avoid_companies`) | design has words only |
| dob | `JobSeeker.birth_date` (unused), `apply_facts.date_of_birth` | pick one |
| gender | `User.gender` (unused), `apply_facts.gender` | pick one |
| marital | `apply_facts.marital_status` | none |
| nationality | `apply_facts.nationality`, single text | design is multi |
| address | `JobSeeker.location` {city,country} | no street |
| photo | `User.avatar_key` | none |
| degree | `JobSeekerEducation[]` free text | no "highest" field |
| grad | `JobSeekerEducation.end_date` | no GPA |
| langs2 | `JobSeekerLanguage[]` free-text proficiency | no level enum |
| years | `preferences.years_experience` (0-1,1-3,3-5,5-10,10+) | buckets differ |
| cur | `apply_facts.current_salary` | none |
| linkedin | `preferences.linkedin_url` | none |
| site | `preferences.portfolio_url`, `JobSeeker.website` | two fields |
| refs | none (only REFERENCE_LETTER document) | new |
| work | `preferences.work_authorization` string[] countries | options differ |
| visa | `visa_sponsorship_required` Boolean + `sponsorship_note` | design has 3 options |
| military | `apply_facts.military_status` | none |
| license | `apply_facts.driving_license` | none |
| car | none | new |
| check | `apply_facts.background_check` | none |
| notice | `preferences.availability` (no "Other") | options differ |
| relocate | `willing_to_relocate` Boolean + `relocation_note` | design has 4 options |
| travel | `apply_facts.travel` (no "Any") | options differ |
| shifts | `apply_facts.shifts` (Yes/No) | no "Sometimes" |

Extra `apply_facts` keys not in the design: hourly_rate, earliest_start_date, preferred_name, work_setup, over_18, drug_test, non_compete, relatives, security_clearance, work_style, three_words, motivation, criminal_record, pronouns.

## Documents

- Types enum (`SCHEMA/enum.prisma:7-20`): CV_RESUME, CERTIFICATE, LICENSE, DEGREE, OTHER, COVER_LETTER, PORTFOLIO, WORK_PERMIT, ID_DOCUMENT, REFERENCE_LETTER.
- Only `CV_RESUME` is consumed by apply and the extension. The other types are stored and never attached.
- CV flow: upload → R2 → text extraction → `POST profile/analyze` → profile tables. Summary card at `build-profile.tsx:34-44,188`.

## Extension pairing

- `BE/extension/extension-token.ts:28`: `PAIRING_TTL_MS = 120_000` (2 minutes; the design says 10). 8-char code `XXXX-XXXX`, single use.
- `BE/extension/extension.service.ts:36-108` (start, exchange), model `ExtensionPairing` (`SCHEMA/job.prisma:362-373`).
- No "New code" control in the FE (`steps/connect.tsx:59-137`, `app/(app)/extension/page.tsx`).

## "Plato sees about N open jobs"

- FE `steps/preferences.tsx:124-157,245-249` → `POST /job-seeker/preferences/estimate` → `BE/preferences/preferences.controller.ts:137-192`, which counts over `indexFilter` (`BE/discovery/adapters/local-index.adapter.ts:38-67`).

## What breaks if preference fields change

- Guest claim: `BE/guest/guest.service.ts:545-624` (`preferencesOf` writes roles, locations, work_setup, job types, industries, salary, seniority, years, source).
- Discovery: `BE/discovery/job-seeker-snapshot.ts:50-106`, `query-builder.ts:21-61`, `discovery.service.ts:1507-1512`.
- Apply and extension: `BE/apply/readiness.ts:40-80`, `apply.service.ts:1322-1357`, `answer-mapper.ts:96-123,277-317`, `eligibility.ts:357`, `BE/extension/candidate.service.ts:26-98`, `profile-summary.ts:12-30`, `answers.service.ts:96-120`.
- Chat: `BE/chat/orchestrator.tools.ts:168-247`, `orchestrator.agent.ts:25-45`, `chat/intake.ts:11-19`.
- Admin: `BE/admin-users/admin-users.service.ts:417-503`, `admin-insights.service.ts:253-281`.
- FE: `app/(app)/profile/profile-editor.tsx`, `profile/page.tsx`, `jobs/new/page.tsx`, `lib/preference-format.ts`, `components/app-shell.tsx`, `components/global-assistant.tsx`.
