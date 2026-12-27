import type { ProfileAnswersState } from "@/lib/preferences/schema"
import type { EmailStatus } from "@/lib/email/api"
import { checkAnswers, splitGrad, splitMoney } from "@/app/onboarding/profile/questions"

// Design board 4c "Profile": the questions application forms ask (22: the photo and the links are About you's, not asked twice), in board 1b's five groups (the job
// and pay preferences live in Jobs → searches, not here), and Profile strength: the board's four steps (the email one only where it can be done).
// Every question is required, the same as onboarding (questions.ts). A seeker who finished onboarding before one
// became required sees it as "needs an answer" here and in the app's banner; nothing is blocked.

type K = keyof ProfileAnswersState["answers"]
export type AnswerGroup = { name: string; sub: string; focus: string | null; keys: { k: K; name: string }[] }

export const ANSWER_GROUPS: AnswerGroup[] = [
  {
    // Not "About you": that is Profile's own section (name, photo, links); these are the forms' personal questions.
    name: "Personal details",
    sub: "Date of birth, gender, nationality, where you live",
    focus: "phone",
    keys: [
      { k: "dob", name: "date of birth" },
      { k: "gender", name: "gender" },
      { k: "marital", name: "marital status" },
      { k: "nationality", name: "nationality" },
      { k: "address", name: "where you live" },
    ],
  },
  {
    name: "Education and languages",
    sub: "Degree, graduation year, languages",
    focus: "education",
    keys: [
      { k: "degree", name: "highest degree" },
      { k: "grad", name: "graduation year" },
      { k: "langs2", name: "languages" },
    ],
  },
  {
    name: "Experience and pay",
    sub: "Years, current and expected salary, references",
    focus: "years_experience",
    keys: [
      { k: "years", name: "years of experience" },
      { k: "pay", name: "expected salary" },
      { k: "cur", name: "current salary" },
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

// Onboarding's questions that About you owns in Profile: asked there, still required.
export const ABOUT_QUESTIONS: { k: K; name: string }[] = [
  { k: "photo", name: "profile photo" },
  { k: "linkedin", name: "LinkedIn" },
  { k: "site", name: "portfolio or website" },
]

// The onboarding screen's own check: answered = given, complete and right (where you live = country, city
// and street; references = "Available on request" or finished cards), or "I don't have one" where that is offered.
const problems = (s: ProfileAnswersState) => checkAnswers(s.answers, { pay: splitMoney(s.answers.pay), cur: splitMoney(s.answers.cur) }, splitGrad(s.answers.grad), s.skipped)
export const missingOf = (s: ProfileAnswersState, g: AnswerGroup) => {
  const e = problems(s)
  return g.keys.filter((q) => e[q.k])
}
export const answeredCount = (s: ProfileAnswersState) => ANSWER_GROUPS.reduce((n, g) => n + g.keys.length - missingOf(s, g).length, 0)
export const aboutMissing = (s: ProfileAnswersState) => {
  const e = problems(s)
  return ABOUT_QUESTIONS.filter((q) => e[q.k])
}
export const requiredMissing = (s: ProfileAnswersState) => [...ANSWER_GROUPS.flatMap((g) => missingOf(s, g)), ...aboutMissing(s)]
/** Where the next missing answer is given: Form answers first, then About you. */
export const missingHref = (s: ProfileAnswersState) => (ANSWER_GROUPS.some((g) => missingOf(s, g).length) ? "/profile/answers?answer=1" : "/profile/about")

// The board's four steps. Email counts only when it is connected or can be (a provider is set up on this server),
// so nobody is held under 100% by a step they can't do.
export type StrengthInput = { hasCv: boolean; answers: ProfileAnswersState | null; email: EmailStatus | null; chromeLinked: boolean }
export type Step = { id: "cv" | "answers" | "email" | "chrome"; ok: boolean; cta: string; label: string; href: string }
export function strengthSteps(x: StrengthInput): Step[] {
  const left = x.answers ? requiredMissing(x.answers).length : ANSWER_TOTAL + ABOUT_QUESTIONS.length
  const emailOk = x.email?.connection?.status === "active"
  return [
    { id: "cv", ok: x.hasCv, cta: "Upload your CV", label: "Upload your CV so Plato can tailor it for every job.", href: "/profile/cv" },
    { id: "answers", ok: !!x.answers && left === 0, cta: `Answer ${left} required question${left === 1 ? "" : "s"}`, label: `${left} required question${left === 1 ? " needs" : "s need"} an answer so Plato never stops to ask.`, href: x.answers ? missingHref(x.answers) : "/profile/answers" },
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
