import type { ProfileAnswersState } from "@/lib/preferences/schema"

// Design board 4c "Profile": the 25 questions application forms ask, in board 1b's five groups (the job
// and pay preferences live in Jobs → searches, not here), and Profile strength: three steps (the board's email step waits for email connect).

type K = keyof ProfileAnswersState["answers"]
export type AnswerGroup = { name: string; sub: string; focus: string | null; keys: { k: K; name: string }[] }

export const ANSWER_GROUPS: AnswerGroup[] = [
  {
    name: "About you",
    sub: "Date of birth, nationality, address and more",
    focus: "phone",
    keys: [
      { k: "dob", name: "date of birth" },
      { k: "gender", name: "gender" },
      { k: "marital", name: "marital status" },
      { k: "nationality", name: "nationality" },
      { k: "address", name: "address" },
      { k: "photo", name: "profile photo" },
    ],
  },
  {
    name: "Education and languages",
    sub: "Degree, graduation year, languages",
    focus: "education",
    keys: [
      { k: "degree", name: "highest degree" },
      { k: "grad", name: "graduation year and GPA" },
      { k: "langs2", name: "languages" },
    ],
  },
  {
    name: "Experience, pay and links",
    sub: "Years, current and expected salary, links, references",
    focus: "years_experience",
    keys: [
      { k: "years", name: "years of experience" },
      { k: "pay", name: "expected salary" },
      { k: "cur", name: "current salary" },
      { k: "linkedin", name: "LinkedIn profile" },
      { k: "site", name: "portfolio link" },
      { k: "refs", name: "references" },
    ],
  },
  {
    name: "Work rights",
    sub: "Where you can work, visa, military service",
    focus: "work_authorization",
    keys: [
      { k: "work", name: "where you can work" },
      { k: "visa", name: "visa sponsorship" },
      { k: "military", name: "military service" },
      { k: "license", name: "driving licence" },
      { k: "car", name: "own a car" },
      { k: "check", name: "background check" },
    ],
  },
  {
    name: "Availability",
    sub: "Notice period, relocation, travel, shifts",
    focus: "availability",
    keys: [
      { k: "notice", name: "notice period" },
      { k: "relocate", name: "relocation" },
      { k: "travel", name: "work travel" },
      { k: "shifts", name: "weekends or shifts" },
    ],
  },
]
export const ANSWER_TOTAL = ANSWER_GROUPS.reduce((n, g) => n + g.keys.length, 0)

const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === "boolean" ? v : !!v && String(v).trim().length > 0)
export const isAnswered = (s: ProfileAnswersState, k: K) => filled(s.answers[k]) || !!s.skipped?.includes(k)
export const missingOf = (s: ProfileAnswersState, g: AnswerGroup) => g.keys.filter((q) => !isAnswered(s, q.k))
export const answeredCount = (s: ProfileAnswersState) => ANSWER_GROUPS.reduce((n, g) => n + g.keys.length - missingOf(s, g).length, 0)

// The board's four steps minus email: owner 14 Dec, count 3 steps until email connect is built (after the new UI).
// ponytail: add the email step back (id "email", href /profile?tab=settings&connect=email) when connect exists.
export type StrengthInput = { hasCv: boolean; answers: ProfileAnswersState | null; emailConnected: boolean; chromeLinked: boolean }
export type Step = { id: "cv" | "answers" | "email" | "chrome"; ok: boolean; cta: string; label: string; href: string }
export function strengthSteps(x: StrengthInput): Step[] {
  const left = x.answers ? ANSWER_TOTAL - answeredCount(x.answers) : ANSWER_TOTAL
  return [
    { id: "cv", ok: x.hasCv, cta: "Upload your CV", label: "Upload your CV so Plato can tailor it for every job.", href: "/profile?tab=cv" },
    { id: "answers", ok: !!x.answers && left === 0, cta: `Answer ${left} question${left === 1 ? "" : "s"}`, label: `Answer ${left} more question${left === 1 ? "" : "s"} so Plato never stops to ask.`, href: "/profile?tab=answers&answer=1" },
    { id: "chrome", ok: x.chromeLinked, cta: "Connect Chrome", label: "Add Plato Apply to Chrome so Plato can apply for you.", href: "/profile?tab=settings" },
  ]
}
export const strengthOf = (steps: Step[]) => Math.round((steps.filter((s) => s.ok).length / steps.length) * 100)
