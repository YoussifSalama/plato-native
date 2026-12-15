import type { OtherAnswers, ProfileAnswers } from "@/lib/preferences/schema"

// Design board 1b "Your Plato profile": only the questions application forms ask, 5 groups, 25 questions,
// word for word. The same keys and group names as Profile's ANSWER_GROUPS (lib/profile-strength.ts).
// What jobs to look for (titles, level, places, pay wishes...) lives in Jobs → searches; those answers stay
// saved and are sent back untouched.
export type Key = keyof ProfileAnswers
export type Question = {
  k: Key
  label: string
  hint: string
  opts?: string[]
  input?: boolean
  tags?: boolean
  langs?: boolean
  upload?: boolean
  ph?: string
  optKey?: "neg"
  otherOpt?: string
  otherPh?: string
  sug?: string[]
  // The control a text answer gets: a date picker, amount + currency + period, year + GPA, a web link,
  // a street address, or countries picked from the list. The box "Other" opens: countries or weeks.
  kind?: "date" | "money" | "grad" | "url" | "address" | "countries"
  otherKind?: "countries" | "weeks"
}
type X = Partial<Question>
const C = (k: Key, label: string, hint: string, opts: string[], x?: X): Question => ({ k, label, hint, opts, ...x })
const I = (k: Key, label: string, hint: string, ph: string, x?: X): Question => ({ k, label, hint, ph, input: true, ...x })
const T = (k: Key, label: string, hint: string, ph: string, x?: X): Question => ({ k, label, hint, ph, tags: true, ...x })

export type Section = { name: string; hint: string; qs: Question[] }

export const SECTIONS: Section[] = [
  {
    name: "About you",
    hint: "Optional, but recommended. Many Egypt and Gulf forms require these.",
    qs: [
      I("dob", "Date of birth", "Optional, recommended. Most forms want the exact date.", "", { kind: "date" }),
      C("gender", "Gender", "Optional, recommended. Often a required field.", ["Male", "Female"]),
      C("marital", "Marital status", "Optional, recommended.", ["Single", "Married", "Prefer not to say"]),
      T("nationality", "Nationality", "Add every nationality you hold.", "Search a country", { kind: "countries", sug: ["Egypt", "Saudi Arabia", "UAE", "Jordan"] }),
      I("address", "Full address", "Street and area.", "e.g. 12 Street 9, Maadi", { kind: "address" }),
      C("photo", "Profile photo", "Optional, recommended. Many Gulf forms ask for one.", ["Upload a photo"], { upload: true }),
    ],
  },
  {
    name: "Education and languages",
    hint: "Mostly from your CV. Change anything.",
    qs: [
      C("degree", "Highest degree", "From your CV.", ["High school", "Bachelor's", "Master's", "PhD"]),
      I("grad", "Graduation year and GPA", "Optional, recommended. GPA as on your transcript, e.g. 3.4.", "", { kind: "grad" }),
      { k: "langs2", label: "Languages", hint: "From your CV. Add any others and pick a level for each.", ph: "Search a language, e.g. French", langs: true, sug: ["French", "German", "Spanish", "Italian"] },
    ],
  },
  {
    name: "Experience, pay and links",
    hint: "Your career so far, your pay, and where employers can see your work.",
    qs: [
      C("years", "Years of experience", "From your CV.", ["0–2", "3–5", "6–10", "10+"]),
      I("pay", "Expected salary", "Most forms ask. Amount, currency and per month or year.", "e.g. 4500", { kind: "money", opts: ["Negotiable", "Not negotiable"], optKey: "neg" }),
      I("cur", "Current salary", "Optional. Only used if a form requires it.", "e.g. 30000", { kind: "money" }),
      I("linkedin", "LinkedIn profile", "Most forms have a box for it.", "https://linkedin.com/in/you", { kind: "url" }),
      I("site", "Portfolio or website", "Optional.", "https://yoursite.com", { kind: "url" }),
      C("refs", "References", "People who can vouch for your work, like a former manager. Some forms ask for them.", ["Available on request", "Add people"], { otherOpt: "Add people", otherPh: "e.g. Sara Adel, former manager, 0100 123 4567" }),
    ],
  },
  {
    name: "Work rights",
    hint: "Can you legally take the job?",
    qs: [
      C("work", "Allowed to work in", "Countries where you don't need a visa.", ["Egypt", "Egypt + Gulf", "Other"], { otherOpt: "Other", otherPh: "Search a country", otherKind: "countries" }),
      C("visa", "Need visa sponsorship?", "Does the company need to get you a visa?", ["No", "Outside Egypt", "Yes"]),
      C("military", "Military service", "Most Egyptian employers ask this.", ["Completed", "Exempted", "Postponed", "Doesn't apply"]),
      C("license", "Driving licence", "Some field and sales roles ask.", ["Yes", "No"]),
      C("car", "Own a car?", "Sales and field roles often ask.", ["Yes", "No"]),
      C("check", "OK with a background check?", "", ["Yes", "No"]),
    ],
  },
  {
    name: "Availability",
    hint: "When and how you can work.",
    qs: [
      C("notice", "Notice period", "How long before you can leave your job.", ["Now", "2 weeks", "1 month", "Other"], { otherOpt: "Other", otherPh: "e.g. 6", otherKind: "weeks" }),
      C("relocate", "Willing to relocate?", "Would you move for the right job?", ["No", "Gulf only", "Anywhere", "Specific places"], { otherOpt: "Specific places", otherPh: "Search a country", otherKind: "countries" }),
      C("travel", "Work travel", "How much travel is OK.", ["None", "Up to 25%", "Up to 50%", "Any"]),
      C("shifts", "Weekends or shifts?", "Some roles need it.", ["Yes", "Sometimes", "No"]),
    ],
  },
]

// ?focus=<key> opens the group that holds it: Profile's group Edit links (ANSWER_GROUPS[].focus) and
// "Complete my details" (readiness keys). Phone is the account's, not asked here; it opens About you.
export const FOCUS_SECTION: Record<string, number> = { phone: 0, location: 0, education: 1, salary: 2, years_experience: 2, work_authorization: 3, availability: 4 }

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
const urlOf = (v: string) => {
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(v) ? v : `https://${v}`)
    return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u : null
  } catch {
    return null
  }
}

export type Errors = Partial<Record<Key, string>>
export function checkAnswers(a: ProfileAnswers, o: OtherAnswers, money: Record<"pay" | "cur", Money>, grad: Grad): Errors {
  const e: Errors = {}
  const { min, max } = birthRange()
  // Day / Month / Year are picked apart: "1995--" is a date still missing its day and month.
  if (a.dob && !/^\d{4}-\d{2}-\d{2}$/.test(a.dob)) e.dob = "Pick the day, month and year."
  else if (a.dob && (!isDay(a.dob) || a.dob < min || a.dob > max)) e.dob = "Pick a date between 16 and 80 years ago."
  if (a.address && (a.address.trim().length < 5 || !/\p{L}/u.test(a.address))) e.address = "Enter at least 5 characters: the street and area."
  const gpa = Number(grad.gpa)
  if (grad.gpa && !grad.year) e.grad = "Add the graduation year."
  else if (grad.year && (!/^\d{4}$/.test(grad.year) || +grad.year < GRAD_YEARS.min || +grad.year > GRAD_YEARS.max)) e.grad = `Enter a year from ${GRAD_YEARS.min} to ${GRAD_YEARS.max}.`
  else if (grad.gpa && !(gpa > 0 && gpa <= 100)) e.grad = "GPA must be a number over 0, up to 100 (e.g. 3.4)."
  for (const k of ["pay", "cur"] as const) {
    const m = money[k]
    const n = Number(m.amount)
    if (!m.amount) continue
    if (!(n > 0 && n <= MAX_SALARY)) e[k] = "Enter an amount over 0."
    else if (!m.currency) e[k] = "Pick a currency."
  }
  const li = a.linkedin && urlOf(a.linkedin)
  if (a.linkedin && !(li && /(^|\.)linkedin\.com$/i.test(li.hostname))) e.linkedin = "Enter your linkedin.com link, like https://linkedin.com/in/you"
  if (a.site && !urlOf(a.site)) e.site = "Enter a web link, like https://yoursite.com"
  if (a.refs === "Add people" && o.refs.trim().length < 3) e.refs = "Add at least one person, with a phone or email."
  if (a.work === "Other" && !o.work.trim()) e.work = "Pick at least one country."
  const w = Number(weeksOf(o.notice))
  if (a.notice === "Other" && !(Number.isInteger(w) && w >= 1 && w <= 52)) e.notice = "Enter 1 to 52 weeks."
  if (a.relocate === "Specific places" && !o.relocate.trim()) e.relocate = "Pick at least one country."
  return e
}
