// node --test lib/extension/api.test.ts (Node 24 runs the TypeScript as is; no test framework in this app).
// What the apply modal sends: the Submit choice goes with the batch, and nothing is sent when no choice was made.
import { register } from "node:module"
import { test } from "node:test"
import assert from "node:assert/strict"

// "@/..." is the app's path alias (tsconfig), and the app's imports leave out ".ts": resolve both for this run.
const root = new URL("../../", import.meta.url).href
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) { const t = s.startsWith("@/") ? ${JSON.stringify(root)} + s.slice(2) : s; if (/^(\\.|file:)/.test(t) && !/\\.[cm]?[jt]sx?$/.test(t)) return next(t + ".ts", c); return next(t, c) }`,
    ),
)
const { apiClient } = await import("@/lib/api-client")
const { createApplyBatch } = await import("./api")

const sent: { url: string; body: Record<string, unknown> }[] = []
apiClient.post = (async (url: string, body: Record<string, unknown>) => {
  sent.push({ url, body })
  return { data: { batch_id: "b1", items: [], rejected: [] } }
}) as typeof apiClient.post

test("the apply modal's Submit choice is sent with the batch", async () => {
  sent.length = 0
  await createApplyBatch(["j1", "j2"], { j1: "tailored", j2: "tailored" }, undefined, undefined, "auto")
  assert.deepEqual(sent, [{ url: "/extension/apply-batches", body: { jobIds: ["j1", "j2"], resumes: { j1: "tailored", j2: "tailored" }, submitMode: "auto" } }])
  sent.length = 0
  await createApplyBatch(["j1"], { j1: "profile" }, true, undefined, "review")
  assert.deepEqual(sent[0]?.body, { jobIds: ["j1"], resumes: { j1: "profile" }, reapply: true, submitMode: "review" })
})

test("no choice made (the chat's tailor these): no submitMode, the server uses the seeker's last one", async () => {
  sent.length = 0
  await createApplyBatch(["j1"], { j1: "tailored" }, false, true)
  assert.deepEqual(sent[0]?.body, { jobIds: ["j1"], resumes: { j1: "tailored" }, hold: true })
})
