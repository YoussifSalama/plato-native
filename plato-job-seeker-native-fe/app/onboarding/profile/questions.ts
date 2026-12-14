import type { ProfileAnswers } from "@/lib/preferences/schema"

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
      I("dob", "Date of birth", "Optional, recommended. Most forms want the exact date.", "e.g. 14 March 1999"),
      C("gender", "Gender", "Optional, recommended. Often a required field.", ["Male", "Female"]),
      C("marital", "Marital status", "Optional, recommended.", ["Single", "Married", "Prefer not to say"]),
      T("nationality", "Nationality", "Add every nationality you hold.", "Add a nationality and press Enter", { sug: ["Egyptian", "Saudi", "Emirati", "Jordanian"] }),
      I("address", "Full address", "Street and area.", "e.g. 12 Street 9, Maadi"),
      C("photo", "Profile photo", "Optional, recommended. Many Gulf forms ask for one.", ["Upload a photo"], { upload: true }),
    ],
  },
  {
    name: "Education and languages",
    hint: "Mostly from your CV. Change anything.",
    qs: [
      C("degree", "Highest degree", "From your CV.", ["High school", "Bachelor's", "Master's", "PhD"]),
      I("grad", "Graduation year and GPA", "Optional, recommended. Often not on the CV.", "e.g. 2024 · GPA 3.4"),
      { k: "langs2", label: "Languages", hint: "From your CV. Add any others and pick a level for each.", ph: "Add a language, e.g. French", langs: true, sug: ["French", "German", "Spanish", "Italian"] },
    ],
  },
  {
    name: "Experience, pay and links",
    hint: "Your career so far, your pay, and where employers can see your work.",
    qs: [
      C("years", "Years of experience", "From your CV.", ["0–2", "3–5", "6–10", "10+"]),
      I("pay", "Expected salary", "Most forms ask. Amount, currency and per month or year.", "e.g. 4,500 USD a month", { opts: ["Negotiable", "Not negotiable"], optKey: "neg" }),
      I("cur", "Current salary", "Optional. Only used if a form requires it.", "e.g. 30,000 EGP a month"),
      I("linkedin", "LinkedIn profile", "Most forms have a box for it.", "linkedin.com/in/…"),
      I("site", "Portfolio or website", "Optional.", "https://…"),
      C("refs", "References", "People who can vouch for your work, like a former manager. Some forms ask for them.", ["Available on request", "Add people"], { otherOpt: "Add people", otherPh: "e.g. Sara Adel, former manager, 0100 123 4567" }),
    ],
  },
  {
    name: "Work rights",
    hint: "Can you legally take the job?",
    qs: [
      C("work", "Allowed to work in", "Countries where you don't need a visa.", ["Egypt", "Egypt + Gulf", "Other"], { otherOpt: "Other", otherPh: "Which countries?" }),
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
      C("notice", "Notice period", "How long before you can leave your job.", ["Now", "2 weeks", "1 month", "Other"], { otherOpt: "Other", otherPh: "e.g. 6 weeks" }),
      C("relocate", "Willing to relocate?", "Would you move for the right job?", ["No", "Gulf only", "Anywhere", "Specific places"], { otherOpt: "Specific places", otherPh: "e.g. Dubai, Riyadh" }),
      C("travel", "Work travel", "How much travel is OK.", ["None", "Up to 25%", "Up to 50%", "Any"]),
      C("shifts", "Weekends or shifts?", "Some roles need it.", ["Yes", "Sometimes", "No"]),
    ],
  },
]

// ?focus=<key> opens the group that holds it: Profile's group Edit links (ANSWER_GROUPS[].focus) and
// "Complete my details" (readiness keys). Phone is the account's, not asked here; it opens About you.
export const FOCUS_SECTION: Record<string, number> = { phone: 0, location: 0, education: 1, salary: 2, years_experience: 2, work_authorization: 3, availability: 4 }
