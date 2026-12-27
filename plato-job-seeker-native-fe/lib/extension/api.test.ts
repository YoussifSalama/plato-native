// node --test lib/extension/api.test.ts (Node 24 runs the TypeScript as is; no test framework in this app).
// What Apply sends: the jobs and their CV choice, never a send choice (owner, 27 Dec: Plato always sends a complete form).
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

test("a batch carries no send choice: no submitMode in the request", async () => {
  sent.length = 0
  await createApplyBatch(["j1", "j2"], { j1: "tailored", j2: "tailored" })
  assert.deepEqual(sent, [{ url: "/extension/apply-batches", body: { jobIds: ["j1", "j2"], resumes: { j1: "tailored", j2: "tailored" } } }])
  sent.length = 0
  await createApplyBatch(["j1"], { j1: "tailored" }, false, true)
  assert.deepEqual(sent[0]?.body, { jobIds: ["j1"], resumes: { j1: "tailored" }, hold: true })
})
