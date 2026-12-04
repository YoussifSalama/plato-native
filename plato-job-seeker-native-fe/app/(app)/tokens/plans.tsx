"use client"

import { useEffect, useRef, useState } from "react"
import { motion, useReducedMotion } from "motion/react"
import { AxiosError } from "axios"
import { Check, Coins, Loader2, Mail, Sparkles, Zap } from "lucide-react"
import { cn } from "cn"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { PlatoMark } from "@/components/plato-orb"
import { formatTokens, startCheckout, SUPPORT_EMAIL, type TokenEstimate, type TokenPrices } from "@/lib/credits/api"
import { spring } from "@/lib/motion-system"
import { fadeUpItem, staggerContainer } from "@/lib/motion-variants"

const PITCH: Record<string, string> = {
  free: "Get to know Plato. Enough for a few searches, chats and tailored resumes.",
  pro: "For an active search: deep searches across paid boards and a tailored resume per application.",
  max: "For a full-time search: room for daily deep searches and a tailored resume for every job.",
}

// A month of tokens in things a person does: "≈ 280 tailored resumes, or 14 new searches".
function perMonth(tokens: number, estimates: TokenEstimate[] | null) {
  const n = (a: TokenEstimate["action"]) => {
    const e = estimates?.find((x) => x.action === a)
    return e ? Math.floor(tokens / e.about) : null
  }
  return [
    { label: "tailored resumes", n: n("resume") },
    { label: "new job searches", n: n("deep_search") },
  ].filter((x) => x.n !== null && x.n > 0)
}

// The checkout is not open yet: say so kindly, keep what they picked in view, and give a real way to get it
// (the server has recorded the request for the team either way).
type Picked = { what: string; detail: string }
const mailto = (p: Picked) =>
  `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Plato: ${p.what}`)}&body=${encodeURIComponent(`Hi Plato team,\n\nI'd like ${p.what} (${p.detail}). Please set it up for me.\n\nThanks`)}`
function PaymentSoonDialog({ picked, onClose }: { picked: Picked | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (picked && !el.open) el.showModal()
    if (!picked && el.open) el.close()
  }, [picked])
  return (
    <dialog ref={ref} data-ai-skip onCancel={(e) => (e.preventDefault(), onClose())} onClick={(e) => e.target === ref.current && onClose()} className="m-auto w-[min(460px,calc(100vw-2rem))] overflow-hidden rounded-xl border bg-card p-0 text-foreground shadow-[0_28px_70px_-28px_rgba(0,91,167,0.45)] backdrop:bg-foreground/30 backdrop:backdrop-blur-sm">
      {picked && (
        <div className="relative flex flex-col items-center gap-4 px-7 pt-8 pb-6 text-center">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-32 glow-top" />
          <PlatoMark size={48} live />
          <div className="relative flex flex-col gap-2">
            <h2 className="text-lg font-bold">Online checkout opens soon</h2>
            <p className="text-sm leading-relaxed text-text-secondary">
              Thanks for choosing <span className="font-semibold text-foreground">{picked.what}</span> ({picked.detail}). Online payment isn&apos;t open yet, so nothing is charged here. We&apos;ve noted your request{" "}
              {SUPPORT_EMAIL ? (
                <>
                  and the Plato team sets it up with you by email. Write to us at <span className="font-medium text-foreground">{SUPPORT_EMAIL}</span>.
                </>
              ) : (
                "and the Plato team will email you at the address on your account to set it up."
              )}
            </p>
          </div>
          {SUPPORT_EMAIL && (
            <a href={mailto(picked)} className={cn(buttonVariants(), "relative w-full")}>
              <Mail className="size-4" />
              Email the Plato team
            </a>
          )}
          <Button variant={SUPPORT_EMAIL ? "outline" : "default"} onClick={onClose} className="relative w-full" autoFocus={!SUPPORT_EMAIL}>
            {SUPPORT_EMAIL ? "Not now" : "Got it"}
          </Button>
        </div>
      )}
    </dialog>
  )
}

function useCheckout() {
  const [busy, setBusy] = useState<string | null>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [error, setError] = useState<string | null>(null)
  const go = async (key: string, item: Parameters<typeof startCheckout>[0], what: Picked) => {
    setBusy(key)
    setError(null)
    try {
      const { url } = await startCheckout(item)
      window.location.assign(url)
    } catch (e) {
      const code = e instanceof AxiosError ? (e.response?.data as { code?: string } | undefined)?.code : undefined
      if (code === "payments_unavailable") setPicked(what)
      else setError(e instanceof AxiosError ? ((e.response?.data as { message?: string } | undefined)?.message ?? "Could not start the payment.") : "Could not start the payment.")
    } finally {
      setBusy(null)
    }
  }
  return { busy, go, error, dialog: <PaymentSoonDialog picked={picked} onClose={() => setPicked(null)} /> }
}

// usage: tokens used this month so far. One line above the cards says which plan fits it; the card that fits is marked.
export function Plans({ plans, current, estimates, usage }: { plans: TokenPrices["plans"]; current: string | null; estimates: TokenEstimate[] | null; usage: number | null }) {
  const reduced = !!useReducedMotion()
  const { busy, go, error, dialog } = useCheckout()
  // Whatever the admin has on sale, cheapest first (Free first).
  const order = Object.keys(plans).sort((a, b) => plans[a].priceUsd - plans[b].priceUsd || plans[a].monthly - plans[b].monthly)
  const rank = (k: string) => order.indexOf(k)
  const used = usage ?? 0
  // the cheapest plan whose monthly tokens cover this month's use
  const fit = used > 0 ? order.find((k) => plans[k].monthly >= used) : undefined
  // One solid button per view: the plan that fits if it is above yours, else the next plan up.
  const up = (k: string) => k !== "free" && plans[k].priceUsd > 0 && (current === null || rank(k) > rank(current))
  const next = fit && up(fit) ? fit : order.find(up)
  const hint =
    used <= 0
      ? "Every plan refills on the same day each month. Unused monthly tokens don't carry over."
      : fit === current
        ? `You used ${formatTokens(used)} tokens this month. Your ${plans[current!].label} plan covers that.`
        : fit
          ? `You used ${formatTokens(used)} tokens this month. ${plans[fit].label} covers that, with about ${formatTokens(plans[fit].monthly - used)} to spare.`
          : `You used ${formatTokens(used)} tokens this month, more than any plan gives. A top-up covers the rest.`
  return (
    <section id="plans" aria-labelledby="plans-title" className="flex scroll-mt-6 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="plans-title" className="type-section-title text-foreground">Plans</h2>
        <p className="text-sm text-text-secondary">{hint}</p>
      </div>
      <motion.div variants={staggerContainer} initial="hidden" whileInView="show" viewport={{ once: true, margin: "-60px" }} className="grid gap-4 md:grid-cols-3 md:items-stretch">
        {order.map((k) => {
          const p = plans[k]
          const mine = current === k
          const featured = k === next
          const perks = perMonth(p.monthly, estimates).slice(0, 3)
          const downgrade = current !== null && rank(k) < rank(current)
          const badge = mine ? null : k === fit ? "Fits your usage" : !fit && k === "pro" ? "Most popular" : null
          return (
            <motion.div
              key={k}
              variants={reduced ? undefined : fadeUpItem}
              data-ai={`tokens.plan.${k}`}
              aria-current={mine ? "true" : undefined}
              className={cn(
                "relative flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-card transition-[box-shadow,border-color] duration-200 sm:p-6",
                mine ? "border-primary ring-1 ring-primary/20" : featured ? "border-primary-line" : "hover:border-primary-line",
              )}
            >
              <div className="flex min-h-6 items-center justify-between gap-2">
                <span className="type-card-title flex items-center gap-2 text-foreground">
                  {!p.priceUsd ? <Coins className="size-4 text-text-tertiary" /> : k === "pro" ? <Sparkles className="size-4 text-primary" /> : <Zap className="size-4 text-primary" />}
                  {p.label}
                </span>
                {mine ? (
                  <span className="flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-primary">
                    <Check className="size-3" />
                    Your plan
                  </span>
                ) : badge ? (
                  <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-primary">{badge}</span>
                ) : null}
              </div>
              <div className="flex items-baseline gap-1">
                <span className="text-[32px] leading-none font-semibold tracking-tight text-foreground tabular-nums">{p.priceUsd ? `$${p.priceUsd}` : "$0"}</span>
                <span className="text-sm text-text-tertiary">/ month</span>
              </div>
              <p className="text-sm leading-relaxed text-text-secondary">{PITCH[k] ?? `${formatTokens(p.monthly)} tokens every month for searches and tailored resumes.`}</p>
              <div className="h-px bg-divider" />
              <ul className="flex flex-1 flex-col gap-2.5 text-sm">
                <li className="flex items-center gap-2.5 font-semibold text-foreground">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                  {formatTokens(p.monthly)} tokens a month
                </li>
                {perks.map((x) => (
                  <li key={x.label} className="flex items-center gap-2.5 text-text-secondary">
                    <span className="flex size-5 items-center justify-center rounded-full bg-primary-soft text-primary">
                      <Check className="size-3" strokeWidth={3} />
                    </span>
                    <span>
                      about <span className="font-semibold text-foreground tabular-nums">{formatTokens(x.n!)}</span> {x.label}
                    </span>
                  </li>
                ))}
              </ul>
              {mine ? (
                <div className="flex h-10 items-center justify-center gap-1.5 rounded-lg bg-muted text-sm font-medium text-text-secondary">
                  <Check className="size-4 text-primary" />
                  Your current plan
                </div>
              ) : k === "free" || downgrade ? (
                <div className="flex h-10 items-center justify-center text-[13px] text-text-tertiary">{downgrade ? "Your plan already includes more" : "Always available"}</div>
              ) : (
                <Button
                  variant={featured ? "default" : "outline"}
                  onClick={() => void go(k, { plan: k }, { what: `the ${p.label} plan`, detail: `$${p.priceUsd} a month, ${formatTokens(p.monthly)} tokens` })}
                  disabled={!!busy}
                >
                  {busy === k && <Loader2 className="size-4 animate-spin" />}
                  Upgrade to {p.label}
                </Button>
              )}
            </motion.div>
          )
        })}
      </motion.div>
      <p className="flex items-center gap-2 text-[13px] text-text-tertiary">
        <Mail className="size-3.5 shrink-0" />
        Online payment opens soon. Until then, pick a plan and the Plato team sets it up with you by email.
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {dialog}
    </section>
  )
}

export function TopUps({ packs }: { packs: TokenPrices["topups"] }) {
  const reduced = !!useReducedMotion()
  const { busy, go, error, dialog } = useCheckout()
  const entries = Object.entries(packs).sort(([, a], [, b]) => a.tokens - b.tokens)
  const per1k = (p: { tokens: number; priceUsd: number }) => (p.priceUsd / p.tokens) * 1000
  const base = Math.max(...entries.map(([, p]) => per1k(p)))
  return (
    <section id="top-ups" aria-labelledby="top-ups-title" className="flex scroll-mt-6 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="top-ups-title" className="type-section-title text-foreground">Top up</h2>
        <p className="text-sm text-text-secondary">
          Need more before your refill? Buy a pack once. Bought tokens <span className="font-medium text-foreground">never expire</span> and are used after your monthly ones.
        </p>
      </div>
      <motion.div variants={staggerContainer} initial="hidden" whileInView="show" viewport={{ once: true, margin: "-60px" }} className="grid gap-3 sm:grid-cols-3">
        {entries.map(([key, p]) => {
          const saving = Math.round((1 - per1k(p) / base) * 100)
          return (
            <motion.button
              key={key}
              type="button"
              variants={reduced ? undefined : fadeUpItem}
              whileHover={reduced ? undefined : { y: -3 }}
              whileTap={reduced ? undefined : { scale: 0.98 }}
              transition={spring.settle}
              disabled={!!busy}
              onClick={() => void go(key, { pack: key }, { what: `${formatTokens(p.tokens)} tokens`, detail: `$${p.priceUsd}, one time, never expire` })}
              data-ai={`tokens.topup.${key}`}
              aria-label={`Buy ${formatTokens(p.tokens)} tokens for $${p.priceUsd}`}
              className="group relative flex items-center gap-3 rounded-2xl border bg-card p-4 text-left shadow-card transition-[box-shadow,border-color] duration-200 hover:border-primary-line hover:shadow-[0_18px_44px_-28px_rgba(0,91,167,0.45)] disabled:opacity-60"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-base font-bold text-foreground tabular-nums">{formatTokens(p.tokens)}</span>
                  <span className="text-sm text-text-tertiary">tokens</span>
                  {saving > 0 && <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-success-ink">Save {saving}%</span>}
                </span>
                <span className="text-xs text-text-tertiary tabular-nums">${per1k(p).toFixed(2)} per 1,000 · one time</span>
              </span>
              <span className="flex flex-col items-end gap-1.5">
                <span className="text-lg font-semibold text-foreground tabular-nums">${p.priceUsd}</span>
                {/* ponytail: the whole card is the button; this is its visible label */}
                <span aria-hidden className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition-colors group-hover:bg-primary/90">
                  {busy === key && <Loader2 className="size-3.5 animate-spin" />}
                  Buy
                </span>
              </span>
            </motion.button>
          )
        })}
      </motion.div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {dialog}
    </section>
  )
}

// While prices load: the same three plan cards and three packs, so nothing jumps.
export function PlansSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <Skeleton className="h-8 w-40" />
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-80 rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-[74px] rounded-2xl" />
        ))}
      </div>
    </div>
  )
}
