"use client"

import { motion, useReducedMotion } from "motion/react"
import { cn } from "cn"
import { Skeleton } from "@/components/ui/skeleton"
import { CARD } from "@/components/plato-ui"
import { resetLabel } from "@/components/plato-tokens"
import { formatTokens, type TokenAccount } from "@/lib/credits/api"
import { ease } from "@/lib/motion-system"
import { SpendingBreakdown } from "./activity"
import { CountUp, daysUntil } from "./token-ui"

// One labelled bar: this month's tokens, extra tokens, bought tokens.
function Bar({ label, value, share, tone }: { label: string; value: string; share: number; tone: "primary" | "warning" | "deep" }) {
  const reduced = !!useReducedMotion()
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-text-secondary tabular-nums">{value}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
        <motion.div
          className={cn("h-full rounded-full", tone === "warning" ? "bg-warning" : tone === "deep" ? "bg-primary-hover" : "bg-primary")}
          initial={{ width: reduced ? `${share * 100}%` : 0 }}
          animate={{ width: `${share * 100}%` }}
          transition={{ duration: reduced ? 0 : 0.9, ease: ease.out, delay: reduced ? 0 : 0.15 }}
        />
      </div>
    </div>
  )
}

// Top of the page: what you can use now (left) and what this month went on (right), in one card.
export function TokensOverview({ acc }: { acc: TokenAccount | null }) {
  if (!acc) return <Skeleton aria-busy="true" className="h-64 rounded-2xl lg:h-52" />
  // shown as it is; below zero only when a charge landed after the balance ran out
  const left = Math.max(0, acc.balance)
  const bought = Math.min(acc.topup, left)
  // gifts from the Plato team sit on the balance, not on top-ups, so they go at the refill like the month's own
  const monthlyLeft = Math.min(left - bought, acc.monthly)
  const extra = left - bought - monthlyLeft
  const share = acc.monthly ? Math.min(1, monthlyLeft / acc.monthly) : 0
  const days = daysUntil(acc.resetsAt)
  const empty = monthlyLeft < 1
  const low = !empty && share < 0.15
  const when = `${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}, ${resetLabel(acc.resetsAt)}`
  const plan = acc.plan[0].toUpperCase() + acc.plan.slice(1)
  return (
    <section aria-label="Your tokens" className={cn(CARD, "grid lg:grid-cols-2 lg:divide-x divide-divider")}>
      <div className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-text-secondary">Tokens you can use now</span>
          <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-primary">{plan} plan</span>
        </div>
        <p className="flex items-baseline gap-2" data-ai="tokens.balance">
          <CountUp value={acc.balance} className="text-[36px] leading-none font-semibold tracking-tight text-foreground tabular-nums" />
          <span className="text-sm text-text-secondary">tokens</span>
        </p>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Bar label="This month's tokens" value={`${formatTokens(monthlyLeft)} of ${formatTokens(acc.monthly)} left`} share={share} tone={low || empty ? "warning" : "primary"} />
            <span className={cn("type-meta tabular-nums", low || empty ? "text-warning-ink" : "text-text-tertiary")}>
              {acc.balance < 0 ? "Below zero: a charge landed after your tokens ran out" : empty ? "Used up" : low ? "Almost used up" : "Refills"} · {acc.balance < 0 ? `starts fresh ${when}` : `${empty || low ? "refills " : ""}${when}`}
            </span>
          </div>
          {extra >= 1 && <Bar label="Extra tokens" value={`${formatTokens(extra)} · until ${resetLabel(acc.resetsAt)}`} share={1} tone="deep" />}
          {bought >= 1 && <Bar label="Bought tokens" value={`${formatTokens(bought)} · never expire`} share={1} tone="deep" />}
        </div>
      </div>
      <div className="border-t border-divider p-5 sm:p-6 lg:border-t-0">
        <SpendingBreakdown spent={acc.spent} />
      </div>
    </section>
  )
}
