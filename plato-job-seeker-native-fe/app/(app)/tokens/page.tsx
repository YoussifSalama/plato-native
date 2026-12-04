"use client"

import { useCallback, useEffect, useState } from "react"
import { PAGE, PageHeader } from "@/components/page-header"
import { useEstimates, useTokens } from "@/components/plato-tokens"
import { getTokenPrices, getTokens, type TokenMove, type TokenPrices } from "@/lib/credits/api"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { CARD } from "@/components/plato-ui"
import { RecentActivity } from "./activity"
import { TokensOverview } from "./balance-hero"
import { Plans, PlansSkeleton, TopUps } from "./plans"

export default function TokensPage() {
  const acc = useTokens()
  const estimates = useEstimates()
  const [history, setHistory] = useState<TokenMove[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  // undefined while loading, null when the prices could not be fetched (the sections are left out).
  const [prices, setPrices] = useState<TokenPrices | null | undefined>(undefined)

  // The first page of history, again whenever the balance moves (a charge, a refill, a top-up); older pages on demand.
  useEffect(() => {
    getTokens(40)
      .then((a) => (setHistory(a.history), setNext(a.nextBefore)))
      .catch(() => setHistory([]))
  }, [acc?.balance])
  const more = useCallback(async () => {
    if (!next) return
    const a = await getTokens(40, next).catch(() => null)
    if (!a) return
    setHistory((h) => [...(h ?? []), ...a.history])
    setNext(a.nextBefore)
  }, [next])
  const loadPrices = useCallback(() => {
    getTokenPrices()
      .then(setPrices)
      .catch(() => setPrices(null))
  }, [])
  useEffect(loadPrices, [loadPrices])

  // Where you stand, then what you can change: plans, top-ups, and the record last.
  return (
    <div className={PAGE}>
      <PageHeader title="Plans and tokens" description="One balance for job searches and tailored resumes. Applying to jobs is always free." />
      <TokensOverview acc={acc} />
      {prices === undefined && <PlansSkeleton />}
      {prices === null && (
        <div className={cn(CARD, "flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-text-secondary")}>
          Plans and prices could not load.
          <Button variant="outline" size="sm" onClick={() => (setPrices(undefined), loadPrices())}>
            Try again
          </Button>
        </div>
      )}
      {prices && <Plans plans={prices.plans} current={acc?.plan ?? null} estimates={estimates} usage={acc ? acc.spent.total : null} />}
      {prices?.topups && <TopUps packs={prices.topups} />}
      <RecentActivity history={history} onMore={next ? more : null} />
    </div>
  )
}
