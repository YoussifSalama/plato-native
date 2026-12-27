export type Preferences = {
  roles: string[]
  preferred_locations: string[]
  work_setup: string[]
  preferred_job_types: string[]
  preferred_industries: string[]
  salary_min: number | null
  salary_max: number | null
  salary_currency: string | null
  things_to_avoid: string | null
  // Left out of every search; New search shows them prefilled under Advanced. Optional on older servers.
  avoid_companies?: string[]
  avoid_words?: string[]
  seniority: string | null
  years_experience: string | null
  availability: string | null
  employment_status: string | null
  willing_to_relocate: boolean
  visa_sponsorship_required: boolean
  linkedin_url: string | null
  github_url: string | null
  portfolio_url: string | null
  // Application snapshot: asked once so Plato never asks per job.
  work_authorization: string[]
  // Optional on older servers. Period of salary_min/max; limits on the two flags above.
  salary_period?: "MONTHLY" | "YEARLY"
  relocation_note?: string | null
  sponsorship_note?: string | null
  source: "AI_SUGGESTED" | "USER_CONFIRMED"
}

export type PreferencesEditPayload = Omit<Preferences, "source">

// POST /job-seeker/preferences/estimate: open jobs that fit draft preferences, and the salary check.
export type PreferenceEstimate = {
  openJobs: number
  salary: { verdict: "ok" | "low" | "high"; monthlyUsd: number; typical: { min: number; max: number }; market: string; note: string } | null
}

// GET/PUT /job-seeker/preferences/answers: every saved answer in the screens' own labels (onboarding 1b asks 25 of them;
// the job wishes are in Jobs → searches). '' is unanswered. The server maps them onto preferences, apply facts and languages.
// One reference card (onboarding → References): relation is one of the list or their own words.
export type Reference = { name: string; relation: string; company: string; email: string; phone: string }
export type ProfileAnswers = {
  titles: string[]
  level: string[]
  type: string[]
  style: string[]
  places: string[]
  when: string
  pay: string
  neg: string
  size: string
  lang: string
  inds: string[]
  wish: string[]
  avoid: string[]
  dob: string
  gender: string
  marital: string
  nationality: string[]
  // Where you live: the country and city (also Profile → About you's city line) and the street.
  country: string
  city: string
  address: string
  photo: boolean
  degree: string
  grad: string
  langs2: { name: string; level: string }[]
  years: string
  cur: string
  linkedin: string
  site: string
  refs: string
  people: Reference[]
  work: string[]
  visa: string
  military: string
  license: string
  car: string
  check: string
  notice: string
  relocate: string
  relocate_to: string[]
  travel: string
  shifts: string
}
// skipped: the questions answered "I don't have one" / "I'm not working now" (current salary, LinkedIn, website only).
export type ProfileAnswersState = { answers: ProfileAnswers; skipped?: string[]; draft?: ProfileDraft }
// Onboarding step 2 left half done: the answers as typed and the open section (autosaved, not confirmed).
export type ProfileDraft = { answers: Partial<Omit<ProfileAnswers, "wish" | "photo">>; skipped?: string[]; section?: number; saved_at?: string }
