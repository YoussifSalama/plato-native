// node --test lib/applications/api.test.ts (Node 24 runs the TypeScript as is; no test framework in this app).
// Applications, one job at a time: the board lists the jobs whose questions are in the round box, and the round box
// can read one job's questions only.
import { register } from "node:module"
import { test } from "node:test"
import assert from "node:assert/strict"

const root = new URL("../../", import.meta.url).href
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) { const t = s.startsWith("@/") ? ${JSON.stringify(root)} + s.slice(2) : s; if (/^(\\.|file:)/.test(t) && !/\\.[cm]?[jt]sx?$/.test(t)) return next(t + ".ts", c); return next(t, c) }`,
    ),
)
const { apiClient } = await import("@/lib/api-client")
const { getBoard, getRound, listGroup } = await import("./api")

const asked: { url: string; params: Record<string, unknown> }[] = []
apiClient.get = (async (url: string, c: { params: Record<string, unknown> }) => {
  asked.push({ url, params: c.params })
  return { data: {} }
}) as typeof apiClient.get

test("the board and the Needs you list carry every job, those of the round box too", async () => {
  asked.length = 0
  await getBoard(6)
  await listGroup("needs", 20, 20)
  await listGroup("sent", 0, 20)
  assert.deepEqual(asked, [
    { url: "/job-seeker/applications/board", params: { take: 6, each: 1 } },
    { url: "/job-seeker/applications/list", params: { group: "needs", skip: 20, take: 20, each: 1 } },
    { url: "/job-seeker/applications/list", params: { group: "sent", skip: 0, take: 20 } },
  ])
})

test("the round box reads all the questions, or one job's", async () => {
  asked.length = 0
  await getRound(0, 10)
  await getRound(0, 20, "item1")
  assert.deepEqual(asked, [
    { url: "/extension/round/questions", params: { skip: 0, take: 10, item: undefined } },
    { url: "/extension/round/questions", params: { skip: 0, take: 20, item: "item1" } },
  ])
})
