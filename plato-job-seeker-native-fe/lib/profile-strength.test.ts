// node --test lib/profile-strength.test.ts (Node 24 runs the TypeScript as is; no test framework in this app).
// The email step: real status, never a step nobody can do, and the steps always add up to 100.
import { register } from "node:module"
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import type { ProfileAnswersState } from "@/lib/preferences/schema"
import type { EmailStatus } from "@/lib/email/api"

const root = new URL("../", import.meta.url).href
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) { const t = s.startsWith("@/") ? ${JSON.stringify(root)} + s.slice(2) : s; if (/^(\\.|file:)/.test(t) && !/\\.[cm]?[jt]sx?$/.test(t)) return next(t + ".ts", c); return next(t, c) }`,
    ),
)
const { ABOUT_QUESTIONS, ANSWER_GROUPS, missingHref, requiredMissing, strengthOf, strengthSteps } = await import("@/lib/profile-strength")
const { ALL_QUESTIONS } = await import("@/app/onboarding/profile/questions")
const { isAuthUrl, meetingLink } = await import("@/lib/email/api")

const conn = (status: "active" | "reconnect"): EmailStatus["connection"] => ({ provider: "gmail", address: "a@example.com", status, lastSyncAt: null })
const steps = (email: EmailStatus | null, chromeLinked = true) => strengthSteps({ hasCv: true, answers: null, email, chromeLinked })
const mail = (email: EmailStatus | null) => steps(email).find((s) => s.id === "email")

test("no provider set up and nothing connected: no email step", () => {
  assert.equal(mail(null), undefined)
  assert.equal(mail({ available: [], connection: null }), undefined)
  assert.equal(mail({ available: [], connection: conn("reconnect") }), undefined)
})

test("the step follows the real status", () => {
  assert.equal(mail({ available: ["gmail"], connection: null })?.ok, false)
  assert.equal(mail({ available: ["gmail"], connection: conn("active") })?.ok, true)
  assert.equal(mail({ available: [], connection: conn("active") })?.ok, true)
  const again = mail({ available: ["gmail"], connection: conn("reconnect") })
  assert.equal(again?.ok, false)
  assert.equal(again?.cta, "Reconnect your email")
})

test("percentages: 25 a step with email, and all done is 100 with or without it", () => {
  const on: EmailStatus = { available: ["gmail"], connection: conn("active") }
  assert.equal(strengthOf(steps(on)), 75) // the answers are missing
  assert.equal(strengthOf(steps({ ...on, connection: null })), 50)
  for (const e of [on, null]) assert.equal(strengthOf(steps(e).map((s) => ({ ...s, ok: true }))), 100)
})

test("only Google's and Microsoft's sign-in pages, over https", () => {
  assert.ok(isAuthUrl("https://accounts.google.com/o/oauth2/v2/auth?x=1"))
  assert.ok(isAuthUrl("https://login.microsoftonline.com/common/oauth2/v2.0/authorize"))
  for (const u of ["http://accounts.google.com/", "https://accounts.google.com.evil.test/", "https://accounts.google.com@evil.test/", "javascript:alert(1)", ""]) assert.equal(isAuthUrl(u), false, u)
})

test("a meeting link is https and shows its host", () => {
  assert.deepEqual(meetingLink("https://www.meet.example.com/abc"), { href: "https://www.meet.example.com/abc", host: "meet.example.com" })
  for (const u of ["http://meet.example.com/", "javascript:alert(1)", null, "nope"]) assert.equal(meetingLink(u), null)
})

// Every onboarding question is required, in onboarding, in Profile and on the server alike.
const full = {
  dob: "1995-04-02", gender: "Female", marital: "Prefer not to say", nationality: ["Egypt"], country: "Egypt", city: "Cairo", address: "12 Street 9, Maadi", photo: true,
  degree: "Bachelor's", grad: "2017", langs2: [{ name: "Arabic", level: "Native" }], years: "3–5", pay: "4500 USD a month", cur: "", linkedin: "", site: "", refs: "Available on request", people: [],
  work: ["Egypt"], visa: "No", military: "Doesn't apply", license: "No", car: "No", check: "Yes", notice: "Now", relocate: "No", relocate_to: [], travel: "None", shifts: "No",
} as unknown as ProfileAnswersState["answers"]
const left = (answers: Partial<typeof full>, skipped?: string[]) => requiredMissing({ answers: { ...full, ...answers }, skipped }).map((q) => q.k)

test("the same questions in onboarding, in Profile and in the server's list", () => {
  const asked = ALL_QUESTIONS.map((q) => q.k).sort()
  assert.deepEqual([...ANSWER_GROUPS.flatMap((g) => g.keys), ...ABOUT_QUESTIONS].map((q) => q.k).sort(), asked)
  const server = readFileSync(new URL("../../plato-native-be/src/modules/preferences/profile-answers.ts", import.meta.url), "utf8")
  const list = server.slice(server.indexOf("REQUIRED_ANSWERS = ["), server.indexOf("] as const", server.indexOf("REQUIRED_ANSWERS = [")))
  assert.deepEqual([...list.matchAll(/\['(\w+)'/g)].map((m) => m[1]).sort(), asked)
  const none = /NONE_ANSWERS = new Set\(\[(.*?)\]/.exec(server)![1]
  assert.deepEqual([...none.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort(), ALL_QUESTIONS.filter((q) => q.none).map((q) => q.k).sort())
})

test("an older account: what is missing, and where to answer it", () => {
  assert.deepEqual(left({}), ["cur", "linkedin", "site"])
  assert.deepEqual(left({}, ["cur", "linkedin", "site"]), [])
  assert.deepEqual(left({ car: "", photo: false }, ["cur", "linkedin", "site", "car", "photo"]), ["car", "photo"]) // these can't be "none"
  assert.equal(missingHref({ answers: { ...full, car: "" } }), "/profile/answers?answer=1")
  assert.equal(missingHref({ answers: full, skipped: ["cur"] }), "/profile/about")
  assert.equal(strengthSteps({ hasCv: true, answers: { answers: full, skipped: ["cur", "site", "linkedin"] }, email: null, chromeLinked: true }).every((s) => s.ok), true)
})
