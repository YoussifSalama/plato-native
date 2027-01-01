import test from "node:test"
import assert from "node:assert/strict"
// @ts-expect-error node runs this file as it is and needs the ".ts"
import { priceFor, savedUsd, sold, topSaving, usd } from "./periods.ts"

const starter = { label: "Starter", monthly: 3000, priceUsd: 9, priceQuarterUsd: 24, priceYearUsd: null }
const free = { label: "Free", monthly: 1000, priceUsd: 0 }

test("only periods with a price are offered, and they say what they save", () => {
  assert.deepEqual(sold([free, starter]).map((p) => p.key), ["month", "quarter"])
  assert.deepEqual(sold([free]).map((p) => p.key), ["month"])
  assert.equal(priceFor(starter, "year"), null)
  assert.equal(savedUsd(starter, "quarter"), 3)
  assert.equal(savedUsd(starter, "year"), 0)
  assert.equal(topSaving([free, starter], "quarter"), 11)
  assert.equal(usd(8), "8")
  assert.equal(usd(16.5), "16.50")
})
