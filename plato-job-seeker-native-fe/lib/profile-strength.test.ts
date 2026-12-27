// node --test lib/profile-strength.test.ts (Node 24 runs the TypeScript as is; no test framework in this app).
// The email step: real status, never a step nobody can do, and the steps always add up to 100.
import { register } from "node:module"
import { test } from "node:test"
import assert from "node:assert/strict"
import type { EmailStatus } from "@/lib/email/api"

const root = new URL("../", import.meta.url).href
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) { const t = s.startsWith("@/") ? ${JSON.stringify(root)} + s.slice(2) : s; if (/^(\\.|file:)/.test(t) && !/\\.[cm]?[jt]sx?$/.test(t)) return next(t + ".ts", c); return next(t, c) }`,
    ),
)
const { strengthOf, strengthSteps } = await import("@/lib/profile-strength")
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
