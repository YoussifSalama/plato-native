"use client"

import { useMemo, useState } from "react"
import { motion, useReducedMotion } from "motion/react"
import { Leaf, Loader2 } from "lucide-react"
import { cn } from "cn"
import { Skeleton } from "@/components/ui/skeleton"
import { CARD } from "@/components/plato-ui"
import { CountUp } from "@/components/count-up"
import { formatTokens, type TokenAccount, type TokenMove } from "@/lib/credits/api"
import { ease } from "@/lib/motion-system"
import { CATEGORIES, dayLabel, describeMove } from "./token-ui"

const amount = (n: number) => (Math.abs(n) < 1 ? Math.abs(n).toFixed(1) : formatTokens(Math.abs(n)))

// "Used this month": one row per kind of work with a thin cobalt bar, biggest first. Sits inside the overview card.
export function SpendingBreakdown({ spent }: { spent: TokenAccount["spent"] | null }) {
  const reduced = !!useReducedMotion()
  const parts = useMemo(() => {
    if (!spent) return null
    return { total: spent.total, rows: CATEGORIES.map((c) => ({ ...c, value: spent.byCategory[c.key] ?? 0 })).filter((c) => c.value > 0).sort((a, b) => b.value - a.value) }
  }, [spent])
  const top = parts?.rows[0]?.value ?? 1

  return (
    <div data-tour="tokens-spending" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="type-card-title text-foreground">Used this month</h2>
        {parts && parts.total > 0 && (
          <span className="text-sm text-text-tertiary tabular-nums">
            <span className="font-semibold text-foreground">
              <CountUp value={formatTokens(parts.total)} />
            </span>{" "}
            tokens
          </span>
        )}
      </div>
      {!parts ? (
        <ul aria-busy="true" className="flex flex-col gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            <li key={i} className="flex flex-col gap-1.5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-1.5 w-2/3 rounded-full" />
            </li>
          ))}
        </ul>
      ) : parts.total === 0 ? (
        <p className="flex items-center gap-2 text-sm text-text-secondary">
          <Leaf className="size-4 text-text-tertiary" />
          Nothing used yet this month.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Tokens used this month by kind of work">
          {parts.rows.map(({ key, label, value }, i) => (
            <li key={key} className="flex flex-col gap-1.5">
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium text-foreground">{label}</span>
                <span className="text-text-secondary tabular-nums">{formatTokens(value)}</span>
              </span>
              <span className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <motion.span
                  className="block h-full rounded-full bg-primary"
                  initial={{ width: reduced ? `${(value / top) * 100}%` : 0 }}
                  whileInView={{ width: `${(value / top) * 100}%` }}
                  viewport={{ once: true }}
                  transition={{ duration: reduced ? 0 : 0.7, ease: ease.out, delay: reduced ? 0 : 0.1 + i * 0.06 }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const when = (iso: string) => {
  const d = new Date(iso)
  const day = dayLabel(iso)
  return day === "Today" || day === "Yesterday" ? `${day}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

// Owner's screen: the last few movements. "See all" opens the rest in place; older ones load on "Show more".
export function RecentActivity({ history, onMore }: { history: TokenMove[] | null; onMore: (() => Promise<void>) | null }) {
  const [all, setAll] = useState(false)
  const [loading, setLoading] = useState(false)
  const rows = (history ?? []).slice(0, all ? undefined : 5)
  return (
    <section data-tour="tokens-history" className={cn(CARD, "flex flex-col gap-3 p-5 sm:p-6")}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="type-card-title text-foreground">Recent activity</h2>
        {(history?.length ?? 0) > 5 && (
          <button type="button" onClick={() => setAll((x) => !x)} className="text-sm font-semibold text-primary hover:underline">
            {all ? "Show less" : "See all"}
          </button>
        )}
      </div>
      {history === null ? (
        <div aria-busy="true" className="flex flex-col gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : !rows.length ? (
        <p className="text-sm text-text-secondary">No activity yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {rows.map((m) => {
            const gain = m.amount > 0
            const { title, icon: Icon, tone } = describeMove(m)
            return (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", tone)}>
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">{title}</span>
                  <span className="type-meta block text-text-tertiary">{when(m.at)}</span>
                </span>
                <span className={cn("text-sm font-semibold tabular-nums", gain ? "text-success" : "text-foreground")}>
                  {gain ? "+" : "−"}
                  {amount(m.amount)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {all && onMore && (
        <button type="button" disabled={loading} onClick={() => (setLoading(true), void onMore().finally(() => setLoading(false)))} className="mx-auto flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline disabled:opacity-60">
          {loading && <Loader2 className="size-3.5 animate-spin" />}
          Show more
        </button>
      )}
    </section>
  )
}
