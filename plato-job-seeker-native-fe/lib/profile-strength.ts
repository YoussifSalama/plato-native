import type { ProfileAnswersState } from "@/lib/preferences/schema"
import type { EmailStatus } from "@/lib/email/api"
import { checkAnswers, splitGrad, splitMoney } from "@/app/onboarding/profile/questions"

// Design board 4c "Profile": the questions application forms ask (22: the photo and the links are About you's, not asked twice), in board 1b's five groups (the job
// and pay preferences live in Jobs → searches, not here), and Profile strength: the board's four steps (the email one only where it can be done).
// req: the same required questions as onboarding (questions.ts); a seeker who finished onboarding before
// one became required sees it as "needs an answer" here, nothing is blocked.

type K = keyof ProfileAnswersState["answers"]
export type AnswerGroup = { name: string; sub: string; focus: string | null; keys: { k: K; name: string; req?: boolean }[] }

export const ANSWER_GROUPS: AnswerGroup[] = [
  {
    // Not "About you": that is Profile's own section (name, photo, links); these are the forms' personal questions.
    name: "Personal details",
    sub: "Date of birth, gender, nationality, where you live",
    focus: "phone",
    keys: [
      { k: "dob", name: "date of birth", req: true },
      { k: "gender", name: "gender", req: true },
      { k: "marital", name: "marital status" },
      { k: "nationality", name: "nationality", req: true },
      { k: "address", name: "where you live", req: true },
    ],
  },
  {
    name: "Education and languages",
    sub: "Degree, graduation year, languages",
    focus: "education",
    keys: [
      { k: "degree", name: "highest degree", req: true },
      { k: "grad", name: "graduation year", req: true },
      { k: "langs2", name: "languages", req: true },
    ],
  },
  {
    name: "Experience and pay",
    sub: "Years, current and expected salary, references",
    focus: "years_experience",
    keys: [
      { k: "years", name: "years of experience", req: true },
      { k: "pay", name: "expected salary", req: true },
      { k: "cur", name: "current salary" },
      { k: "refs", name: "references", req: true },
    ],
  },
  {
    name: "Work rights",
    sub: "Where you can work, visa, military service",
    focus: "work_authorization",
    keys: [
      { k: "work", name: "where you can work", req: true },
      { k: "visa", name: "visa sponsorship", req: true },
      { k: "military", name: "military service", req: true },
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
      { k: "notice", name: "notice period", req: true },
      { k: "relocate", name: "relocation", req: true },
      { k: "travel", name: "work travel" },
      { k: "shifts", name: "weekends or shifts" },
    ],
  },
]
export const ANSWER_TOTAL = ANSWER_GROUPS.reduce((n, g) => n + g.keys.length, 0)

const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === "boolean" ? v : !!v && String(v).trim().length > 0)
// The onboarding screen's own check: answered = given, complete and right (where you live = country, city
// and street; references = "Available on request" or finished cards). Only optional ones can be skipped.
const problems = (s: ProfileAnswersState) => checkAnswers(s.answers, { pay: splitMoney(s.answers.pay), cur: splitMoney(s.answers.cur) }, splitGrad(s.answers.grad))
const REQ = new Set(ANSWER_GROUPS.flatMap((g) => g.keys.filter((q) => q.req).map((q) => q.k)))
export const isAnswered = (s: ProfileAnswersState, k: K) => !problems(s)[k] && (REQ.has(k) || filled(s.answers[k]) || !!s.skipped?.includes(k))
export const missingOf = (s: ProfileAnswersState, g: AnswerGroup) => {
  const e = problems(s)
  return g.keys.filter((q) => e[q.k] || (!q.req && !filled(s.answers[q.k]) && !s.skipped?.includes(q.k)))
}
export const answeredCount = (s: ProfileAnswersState) => ANSWER_GROUPS.reduce((n, g) => n + g.keys.length - missingOf(s, g).length, 0)
export const REQUIRED_ANSWER_TOTAL = REQ.size
export const requiredMissing = (s: ProfileAnswersState) => ANSWER_GROUPS.flatMap((g) => missingOf(s, g).filter((q) => q.req))

// The board's four steps. Email counts only when it is connected or can be (a provider is set up on this server),
// so nobody is held under 100% by a step they can't do.
export type StrengthInput = { hasCv: boolean; answers: ProfileAnswersState | null; email: EmailStatus | null; chromeLinked: boolean }
export type Step = { id: "cv" | "answers" | "email" | "chrome"; ok: boolean; cta: string; label: string; href: string }
export function strengthSteps(x: StrengthInput): Step[] {
  // The answers step is done once every required answer is given; optional ones only add detail.
  const left = x.answers ? requiredMissing(x.answers).length : REQUIRED_ANSWER_TOTAL
  const emailOk = x.email?.connection?.status === "active"
  return [
    { id: "cv", ok: x.hasCv, cta: "Upload your CV", label: "Upload your CV so Plato can tailor it for every job.", href: "/profile/cv" },
    { id: "answers", ok: !!x.answers && left === 0, cta: `Answer ${left} required question${left === 1 ? "" : "s"}`, label: `${left} required question${left === 1 ? " needs" : "s need"} an answer so Plato never stops to ask.`, href: "/profile/answers?answer=1" },
    ...(emailOk || x.email?.available.length
      ? [{ id: "email" as const, ok: emailOk, cta: x.email?.connection ? "Reconnect your email" : "Connect your email", label: x.email?.connection ? "Reconnect your email so Plato never misses an employer reply." : "Connect your email so Plato never misses an employer reply.", href: "/profile/settings?connect=email" }]
      : []),
    { id: "chrome", ok: x.chromeLinked, cta: "Connect Chrome", label: "Add Plato Apply to Chrome so Plato can apply for you.", href: "?connect=chrome" },
  ]
}
export const strengthOf = (steps: Step[]) => Math.round((steps.filter((s) => s.ok).length / steps.length) * 100)
// D1 "one value everywhere": the shell's side-bar card keeps its copy while you move between pages, so
// whatever changes a step (a CV, an answer, Chrome linked or not) says so and the card reads the API again.
export const STRENGTH_CHANGED_EVENT = "plato:strength-changed"
export const reportStrengthChanged = () => window.dispatchEvent(new Event(STRENGTH_CHANGED_EVENT))
