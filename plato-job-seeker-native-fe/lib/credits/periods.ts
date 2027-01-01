// How a plan can be paid. Its tokens come every month either way. A plan is sold for 3 months or a year only when
// the admin panel gives it a price for that; the switches here and on the landing page show only what is sold.
export type Every = "month" | "quarter" | "year"
export type PlanPrice = { label: string; monthly: number; priceUsd: number; priceQuarterUsd?: number | null; priceYearUsd?: number | null; description?: string | null; badge?: string | null }

export const PERIODS: { key: Every; label: string; months: number; per: string; within: string }[] = [
  { key: "month", label: "Monthly", months: 1, per: "a month", within: "every month" },
  { key: "quarter", label: "3 months", months: 3, per: "for 3 months", within: "in 3 months" },
  { key: "year", label: "1 year", months: 12, per: "for 1 year", within: "in a year" },
]
export const periodOf = (e: Every | null | undefined) => PERIODS.find((p) => p.key === e) ?? PERIODS[0]
/** One payment for the plan, paid this way; null when it is not sold that way. */
export const priceFor = (p: PlanPrice, e: Every) => (e === "month" ? p.priceUsd : e === "quarter" ? p.priceQuarterUsd : p.priceYearUsd) ?? null
export const sold = (plans: PlanPrice[]) => PERIODS.filter((x) => x.key === "month" || plans.some((p) => p.priceUsd > 0 && priceFor(p, x.key)))
/** What is saved against paying month by month, in dollars (0 when nothing). */
export const savedUsd = (p: PlanPrice, e: Every) => Math.max(0, p.priceUsd * periodOf(e).months - (priceFor(p, e) ?? Infinity))
/** The biggest saving among the plans, as a whole percent. */
export const topSaving = (plans: PlanPrice[], e: Every) => Math.max(0, ...plans.map((p) => (p.priceUsd > 0 ? Math.floor((savedUsd(p, e) / (p.priceUsd * periodOf(e).months)) * 100) : 0)))
/** 16 -> "16", 16.5 -> "16.50" */
export const usd = (n: number) => (Number.isInteger(Math.round(n * 100) / 100) ? String(Math.round(n)) : n.toFixed(2))

// The plan picked on the landing page, kept in this tab through signup or login: the Plans page then opens its payment.
// Not in the address, so a link from someone else can never start a payment or change a plan.
const KEY = "plato.plan"
export type Chosen = { plan: string; every: Every }
export const choosePlan = (c: Chosen | null) => {
  try {
    if (c) sessionStorage.setItem(KEY, JSON.stringify(c))
    else sessionStorage.removeItem(KEY)
  } catch {} // storage is off: they pick it again on the Plans page
}
export const chosenPlan = (): Chosen | null => {
  try {
    const c = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Chosen | null
    return c?.plan ? { plan: c.plan, every: periodOf(c.every).key } : null
  } catch {
    return null
  }
}
