import type { ProfileAnswers, Reference } from "@/lib/preferences/schema"

// Design board 1b "Your Plato profile": only the questions application forms ask, 5 groups, 25 questions.
// The same keys and group names as Profile's ANSWER_GROUPS (lib/profile-strength.ts).
// What jobs to look for (titles, level, places, pay wishes...) lives in Jobs → searches; those answers stay
// saved and are sent back untouched.
//
// Every question is required (owner, 27 Dec 2026); the final save is refused without it (the server's
// REQUIRED_ANSWERS, profile-answers.ts). `none` = the answer for people who have no such thing (no LinkedIn, no
// website, not working now): one press, kept in `skipped`, and Plato leaves that field empty on forms.
export type Key = keyof ProfileAnswers
export type Question = {
  k: Key
  label: string
  hint: string
  none?: string
  opts?: string[]
  ph?: string
  optKey?: "neg"
  sug?: string[]
  // The control: chips (default), a date picker, amount + currency + period, year + GPA, a web link,
  // country + city + street, a country list, languages with levels, reference cards, notice chips with
  // a weeks box beside them, relocation chips with their countries, or the photo upload.
  kind?: "date" | "money" | "grad" | "url" | "home" | "countries" | "langs" | "refs" | "notice" | "relocate" | "upload"
}
type X = Partial<Question>
const C = (k: Key, label: string, hint: string, opts: string[], x?: X): Question => ({ k, label, hint, opts, ...x })
const I = (k: Key, label: string, hint: string, ph: string, x?: X): Question => ({ k, label, hint, ph, ...x })

export const GULF = ["Saudi Arabia", "UAE", "Qatar", "Kuwait", "Bahrain", "Oman"]
export const SPECIFIC = "Yes, to specific countries"
export const RELATIONS = ["Former manager", "Current manager", "Colleague", "Client", "Professor / Teacher"]
export const OTHER_RELATION = "Other"
export const MAX_REFERENCES = 3

export type Section = { name: string; hint: string; qs: Question[] }

export const SECTIONS: Section[] = [
  {
    name: "About you",
    hint: "Almost every Egypt and Gulf form asks these.",
    qs: [
      I("dob", "Date of birth", "Most forms want the exact date.", "", { kind: "date" }),
      C("gender", "Gender", "A required field on most forms.", ["Male", "Female"]),
      C("marital", "Marital status", "Some Gulf forms ask.", ["Single", "Married", "Prefer not to say"]),
      I("nationality", "Nationality", "Add every nationality you hold.", "Search a country", { kind: "countries", sug: ["Egypt", "Saudi Arabia", "UAE", "Jordan"] }),
      I("address", "Where you live", "Your country, city and street. Plato searches from here and forms ask for it.", "e.g. 12 Street 9, Maadi", { kind: "home" }),
      C("photo", "Profile photo", "Many Gulf forms ask for one.", ["Upload a photo"], { kind: "upload" }),
    ],
  },
  {
    name: "Education and languages",
    hint: "Mostly from your CV. Change anything.",
    qs: [
      C("degree", "Highest degree", "From your CV.", ["High school", "Bachelor's", "Master's", "PhD"]),
      I("grad", "Graduation year and GPA", "The year is required. Add your GPA only if you want, e.g. 3.4.", "", { kind: "grad" }),
      I("langs2", "Languages", "At least one, with your level. Add any others.", "Search a language, e.g. French", { kind: "langs", sug: ["Arabic", "English", "French", "German"] }),
    ],
  },
  {
    name: "Experience, pay and links",
    hint: "Your career so far, your pay, and where employers can see your work.",
    qs: [
      C("years", "Years of experience", "From your CV.", ["0–2", "3–5", "6–10", "10+"]),
      I("pay", "Expected salary", "Almost every form asks. Amount, currency and per month or year.", "e.g. 4500", { kind: "money", opts: ["Negotiable", "Not negotiable"], optKey: "neg" }),
      I("cur", "Current salary", "Only used if a form requires it.", "e.g. 30000", { kind: "money", none: "I'm not working now" }),
      I("linkedin", "LinkedIn profile", "Most forms have a box for it.", "https://linkedin.com/in/you", { kind: "url", none: "I don't have one" }),
      I("site", "Portfolio or website", "Where employers can see your work.", "https://yoursite.com", { kind: "url", none: "I don't have one" }),
      C("refs", "References", "People who can vouch for your work, like a former manager.", ["Available on request", "Add people"], { kind: "refs" }),
    ],
  },
  {
    name: "Work rights",
    hint: "Can you legally take the job?",
    qs: [
      I("work", "Allowed to work in", "Countries where you can work without a new visa.", "Search a country", { kind: "countries" }),
      C("visa", "Need visa sponsorship?", "Does the company need to get you a visa?", ["No", "Outside Egypt", "Yes"]),
      C("military", "Military service", "Most Egyptian employers ask. Pick Doesn't apply if it doesn't.", ["Completed", "Exempted", "Postponed", "Doesn't apply"]),
      C("license", "Driving licence", "Some field and sales roles ask.", ["Yes", "No"]),
      C("car", "Own a car?", "Sales and field roles often ask.", ["Yes", "No"]),
      C("check", "OK with a background check?", "Some employers ask before an offer.", ["Yes", "No"]),
    ],
  },
  {
    name: "Availability",
    hint: "When and how you can work.",
    qs: [
      C("notice", "Notice period", "How long before you can start a new job.", ["Now", "2 weeks", "1 month"], { kind: "notice" }),
      C("relocate", "Willing to relocate?", "Would you move for the right job?", ["No", "Yes, anywhere", SPECIFIC], { kind: "relocate" }),
      C("travel", "Work travel", "How much travel is OK.", ["None", "Up to 25%", "Up to 50%", "Any"]),
      C("shifts", "Weekends or shifts?", "Some roles need it.", ["Yes", "Sometimes", "No"]),
    ],
  },
]
export const ALL_QUESTIONS = SECTIONS.flatMap((s) => s.qs)
/** Answered with its `none` button; a real answer given since wins. */
export const isNone = (q: Pick<Question, "k" | "none">, a: ProfileAnswers, skipped: string[] = []) => !!q.none && !filled(a[q.k]) && skipped.includes(q.k)

// ?focus=<key> opens the group that holds it: Profile's group Edit links (ANSWER_GROUPS[].focus) and
// "Complete my details" (readiness keys). Phone is the account's, not asked here; it opens About you.
export const FOCUS_SECTION: Record<string, number> = { phone: 0, location: 0, education: 1, salary: 2, years_experience: 2, work_authorization: 3, availability: 4 }
// After onboarding each group is edited on its own page in the app, never in onboarding: /profile/answers/<slug>.
export const ANSWER_SLUGS = ["personal", "education", "experience", "work-rights", "availability"] as const
export const answersHref = (focus?: string | null) => `/profile/answers/${ANSWER_SLUGS[(focus && FOCUS_SECTION[focus]) || 0]}`

// ---- Checks before Continue. The server (profile-answers.ts) enforces the same rules and answers 400.

// Date of birth: 16 to 80 years ago, as YYYY-MM-DD (the date picker's min and max).
// UTC days, like the server.
export function birthRange(today = new Date()) {
  const y = today.getUTCFullYear()
  const md = today.toISOString().slice(4, 10)
  return { min: `${y - 80}${md}`, max: `${y - 16}${md}` }
}
const isDay = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

// Salary "4500 USD a month" and graduation "2024 · GPA 3.4", edited as their parts.
export type Money = { amount: string; currency: string; period: "month" | "year" }
export type Grad = { year: string; gpa: string }
export const splitMoney = (s: string): Money => {
  // In an autosaved draft the amount or the currency may still be missing ("30000  a month", " USD a month").
  const m = s.match(/^(\d+(?:\.\d+)?)? ?([A-Z]{3})? ?a (month|year)$/)
  return m ? { amount: m[1] ?? "", currency: m[2] ?? "", period: m[3] as Money["period"] } : { amount: "", currency: "", period: "month" }
}
export const joinMoney = (m: Money) => (m.amount.trim() ? `${m.amount.trim()} ${m.currency} a ${m.period}` : "")
export const splitGrad = (s: string): Grad => {
  const m = s.match(/^(\d{4})?(?:(?:^| · )GPA (.+))?$/)
  return { year: m?.[1] ?? "", gpa: m?.[2] ?? "" }
}
export const joinGrad = (g: Grad) => [g.year.trim(), g.gpa.trim() && `GPA ${g.gpa.trim()}`].filter(Boolean).join(" · ")
export const GRAD_YEARS = { min: 1950, max: new Date().getFullYear() + 7 }
export const MAX_SALARY = 100_000_000
export const weeksOf = (v: string) => v.match(/^(\d+) weeks?$/)?.[1] ?? ""

// A link typed without https:// is fine; the server adds it.
export const urlOf = (v: string) => {
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(v) ? v : `https://${v}`)
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u : null
  } catch {
    return null
  }
}

// References: a name, how they know you, and an email or a phone. The server checks the same.
export type RefErrors = Partial<Record<keyof Reference, string>>
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/
export const phoneOk = (v: string) => {
  const digits = v.replace(/\D/g, "").length
  return /^\+?[\d\s\-().]+$/.test(v) && digits >= 7 && digits <= 15
}
export const emptyReference = (): Reference => ({ name: "", relation: "", company: "", email: "", phone: "" })
export function checkReference(r: Reference): RefErrors {
  const e: RefErrors = {}
  const name = r.name.trim()
  if (name.length < 2 || !/\p{L}/u.test(name)) e.name = "Enter their full name."
  const rel = r.relation.trim()
  if (!rel) e.relation = "Pick how they know you."
  else if (rel === OTHER_RELATION) e.relation = "Say how they know you, e.g. Mentor."
  const email = r.email.trim()
  const phone = r.phone.trim()
  if (email && !EMAIL.test(email)) e.email = "Enter a valid email, like sara@company.com"
  if (phone && !phoneOk(phone)) e.phone = "Enter a valid phone, like +20 100 123 4567"
  if (!email && !phone) e.email = "Add an email or a phone, so employers can reach them."
  return e
}

export type Errors = Partial<Record<Key, string>>
// Every answer's problem: a required one left empty, or one that isn't valid yet. Empty = no problems.
export function checkAnswers(a: ProfileAnswers, money: Record<"pay" | "cur", Money>, grad: Grad, skipped: string[] = []): Errors {
  const e: Errors = {}
  const { min, max } = birthRange()
  // Day / Month / Year are picked apart: "1995--" is a date still missing its day and month.
  if (a.dob && !/^\d{4}-\d{2}-\d{2}$/.test(a.dob)) e.dob = "Pick the day, month and year."
  else if (a.dob && (!isDay(a.dob) || a.dob < min || a.dob > max)) e.dob = "Pick a date between 16 and 80 years ago."
  const city = a.city.trim()
  const street = a.address.trim()
  if (city && (city.length < 2 || !/\p{L}/u.test(city))) e.address = "Enter the city you live in."
  else if (street && (street.length < 5 || !/\p{L}/u.test(street))) e.address = "Enter at least 5 characters: the street and area."
  const gpa = Number(grad.gpa)
  if (grad.gpa && !grad.year) e.grad = "Add the graduation year."
  else if (grad.year && (!/^\d{4}$/.test(grad.year) || +grad.year < GRAD_YEARS.min || +grad.year > GRAD_YEARS.max)) e.grad = `Enter a year from ${GRAD_YEARS.min} to ${GRAD_YEARS.max}.`
  else if (grad.gpa && !(gpa > 0 && gpa <= 100)) e.grad = "GPA must be a number over 0, up to 100 (e.g. 3.4)."
  for (const k of ["pay", "cur"] as const) {
    const m = money[k]
    const n = Number(m.amount)
    if (!m.amount && !m.currency) continue
    if (!m.amount) e[k] = "Enter the amount."
    else if (!(n > 0 && n <= MAX_SALARY)) e[k] = "Enter an amount over 0."
    else if (!m.currency) e[k] = "Pick a currency."
  }
  const li = a.linkedin && urlOf(a.linkedin)
  if (a.linkedin && !(li && /(^|\.)linkedin\.com$/i.test(li.hostname))) e.linkedin = "Enter your linkedin.com link, like https://linkedin.com/in/you"
  if (a.site && !urlOf(a.site)) e.site = "Enter a web link, like https://yoursite.com"
  const bare = a.langs2.find((l) => !l.level)
  if (bare) e.langs2 = `Pick a level for ${bare.name}.`
  if (a.refs === "Add people") {
    if (!a.people.length) e.refs = 'Add at least one person, or pick "Available on request".'
    else if (a.people.some((p) => Object.keys(checkReference(p)).length)) e.refs = "Finish the reference marked in red."
  }
  const w = Number(weeksOf(a.notice))
  if (a.notice && !["Now", "2 weeks", "1 month"].includes(a.notice) && !(Number.isInteger(w) && w >= 1 && w <= 52)) e.notice = "Enter 1 to 52 weeks."
  if (a.relocate === SPECIFIC && !a.relocate_to.length) e.relocate = "Pick at least one country you would move to."

  // Required, left empty.
  const REQUIRED_MSG: Partial<Record<Key, string>> = {
    dob: "Pick your date of birth.",
    photo: "Upload a photo.",
    cur: 'Enter your salary now and pick a currency, or press "I\'m not working now".',
    linkedin: 'Add your LinkedIn link, or press "I don\'t have one".',
    site: 'Add a link to your work, or press "I don\'t have one".',
    nationality: "Pick at least one nationality.",
    degree: "Pick your highest degree.",
    grad: "Enter your graduation year.",
    langs2: "Add at least one language you speak, with your level.",
    pay: "Enter the salary you expect and pick a currency.",
    refs: 'Pick "Available on request", or add the people.',
    work: "Pick at least one country you can work in.",
    military: 'Pick one. Choose "Doesn\'t apply" if it doesn\'t.',
    notice: "Pick one, or enter a number of weeks.",
  }
  for (const q of ALL_QUESTIONS) {
    if (e[q.k] || isNone(q, a, skipped)) continue
    if (q.k === "address") {
      if (!a.country || !city || !street) e.address = !a.country ? "Pick the country you live in." : !city ? "Enter the city you live in." : "Enter the street and area."
    } else if (q.k === "grad") {
      if (!grad.year) e.grad = REQUIRED_MSG.grad
    } else if (q.k === "pay" || q.k === "cur") {
      if (!money[q.k].amount) e[q.k] = REQUIRED_MSG[q.k]
    } else if (!filled(a[q.k])) e[q.k] = REQUIRED_MSG[q.k] ?? "Pick one."
  }
  return e
}
export const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === "boolean" ? v : !!v && String(v).trim().length > 0)
