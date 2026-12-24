"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { CalendarClock, Check, ChevronRight, Coins, Loader2, MailCheck, Sparkles } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { apiClient } from "@/lib/api-client"
import { resendVerification } from "@/lib/auth/api"
import { TOKENS_COVER_EVENT, type TokensCover, type TokensCoverAsk } from "@/lib/extension/api"
import { formatTokens, getTokenEstimates, getTokens, isOutOfTokens, OUT_OF_TOKENS_EVENT, reportOutOfTokens, TOKENS_CHANGED_EVENT, type EstimateAction, type OutOfTokens, type TokenAccount, type TokenEstimate } from "@/lib/credits/api"

// One shared copy of the balance for the sidebar, the tokens page and anything
// that shows a cost. Refreshed after any write (charges land a moment after the
// reply, hence the delay), when the tab comes back into view, and every minute.
let account: TokenAccount | null = null
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined
let started = false

export async function refreshTokens() {
  try {
    account = await getTokens()
    listeners.forEach((l) => l())
  } catch {
    // signed out or offline: keep the last known balance
  }
}
const refreshSoon = () => {
  clearTimeout(timer)
  timer = setTimeout(() => void refreshTokens(), 2500)
}
function start() {
  if (started || typeof window === "undefined") return
  started = true
  // The shared client opens the dialog for insufficient_tokens; a 402 for an unconfirmed email opens it too.
  apiClient.interceptors.response.use(undefined, (e: { response?: { status?: number; data?: OutOfTokens } }) => {
    if (e.response?.data?.code === "email_unverified" && isOutOfTokens(e.response.status, e.response.data)) reportOutOfTokens(e.response.data)
    return Promise.reject(e)
  })
  void refreshTokens()
  window.addEventListener(TOKENS_CHANGED_EVENT, refreshSoon)
  window.addEventListener(OUT_OF_TOKENS_EVENT, () => void refreshTokens())
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void refreshTokens())
  setInterval(() => document.visibilityState === "visible" && void refreshTokens(), 60_000)
}
const subscribe = (cb: () => void) => {
  start()
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function useTokens() {
  return useSyncExternalStore(subscribe, () => account, () => null)
}

export const resetLabel = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })

// The free tokens wait for a confirmed email: send the link again.
export function ResendConfirmation({ className }: { className?: string }) {
  const [state, setState] = useState<"idle" | "busy" | "sent" | "failed">("idle")
  const send = () => {
    setState("busy")
    resendVerification()
      .then(() => setState("sent"))
      .catch(() => setState("failed"))
  }
  if (state === "sent")
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-sm text-success", className)}>
        <Check className="size-4" /> Sent. Open the link in your inbox, then come back here.
      </span>
    )
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-2", className)}>
      <Button onClick={send} disabled={state === "busy"}>
        {state === "busy" ? <Loader2 className="size-4 animate-spin" /> : <MailCheck className="size-4" />}
        Resend confirmation email
      </Button>
      {state === "failed" && <span className="text-sm text-destructive">Could not send it. Try again in a minute.</span>}
    </span>
  )
}

// Opens whenever a paid action was refused for lack of tokens, wherever it was.
export function OutOfTokensDialog() {
  const ref = useRef<HTMLDialogElement>(null)
  const [info, setInfo] = useState<OutOfTokens | null>(null)
  const [days, setDays] = useState(0)
  useEffect(() => {
    const on = (e: Event) => {
      const detail = (e as CustomEvent<OutOfTokens>).detail
      setDays(Math.max(0, Math.ceil((new Date(detail.resetsAt).getTime() - Date.now()) / 86_400_000)))
      setInfo(detail)
    }
    window.addEventListener(OUT_OF_TOKENS_EVENT, on)
    return () => window.removeEventListener(OUT_OF_TOKENS_EVENT, on)
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (info && !el.open) el.showModal()
    if (!info && el.open) el.close()
  }, [info])
  const close = () => setInfo(null)
  const unconfirmed = info?.code === "email_unverified"
  // Three honest ways forward, in the order most people take them.
  const ways = info && !unconfirmed
    ? [
        { icon: CalendarClock, title: `Wait for your refill`, body: `Your monthly tokens come back on ${resetLabel(info.resetsAt)}, in ${days} day${days === 1 ? "" : "s"}.`, href: null },
        { icon: Coins, title: "Top up now", body: "One-time packs. Bought tokens never expire.", href: "/plans#top-ups" },
        { icon: Sparkles, title: "Move to a bigger plan", body: "More tokens every month. Until online payment opens, the Plato team sets it up with you by email.", href: "/plans#plans" },
      ]
    : []
  return (
    <dialog ref={ref} data-ai-skip onCancel={(e) => (e.preventDefault(), close())} onClick={(e) => e.target === ref.current && close()} className="m-auto w-[min(460px,calc(100vw-2rem))] overflow-hidden rounded-xl border bg-card p-0 text-foreground shadow-[0_28px_70px_-28px_rgba(0,91,167,0.45)] backdrop:bg-foreground/30 backdrop:backdrop-blur-sm">
      {info && (
        <div className="relative flex flex-col gap-5 p-6">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(ellipse_at_top,rgba(217,119,6,0.14),transparent_70%)]" />
          <div className="relative flex items-start gap-4">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-warning-soft text-warning">
              <Coins className="size-6" />
            </span>
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-bold">{unconfirmed ? "Confirm your email first" : "You're out of tokens for this one"}</h2>
              <p className="text-sm leading-relaxed text-text-secondary">
                {unconfirmed
                  ? `${info.message}. We sent you a link when you signed up; it unlocks them right away.`
                  : info.needed
                    ? `It needs about ${formatTokens(info.needed)} tokens and you have ${formatTokens(info.balance)}.`
                    : "This month's tokens are used up."}{" "}
                Browsing your jobs and applications stays free.
              </p>
            </div>
          </div>
          {unconfirmed && <ResendConfirmation className="relative" />}
          <ul className={cn("relative flex flex-col gap-2", unconfirmed && "hidden")}>
            {ways.map(({ icon: Icon, title, body, href }) => {
              const inner = (
                <>
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                    <Icon className="size-4" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-semibold text-foreground">{title}</span>
                    <span className="text-xs text-text-tertiary">{body}</span>
                  </span>
                  {href && <ChevronRight className="size-4 text-text-tertiary transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />}
                </>
              )
              return (
                <li key={title}>
                  {href ? (
                    <Link href={href} onClick={close} className="group flex items-center gap-3 rounded-lg border p-3 transition-colors hover:border-primary/30 hover:bg-primary-tint">
                      {inner}
                    </Link>
                  ) : (
                    <div className="flex items-center gap-3 rounded-lg border border-dashed p-3">{inner}</div>
                  )}
                </li>
              )
            })}
          </ul>
          <Button variant="outline" onClick={close} className="relative" autoFocus>
            Not now
          </Button>
        </div>
      )}
    </dialog>
  )
}

// Before a batch starts: the balance covers only some of the picked jobs. Start those, get more, or start nothing.
export function TokensCoverDialog() {
  const ref = useRef<HTMLDialogElement>(null)
  const [info, setInfo] = useState<TokensCover | null>(null)
  const waiting = useRef<((go: boolean) => void)[]>([])
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault()
      const ask = (e as CustomEvent<TokensCoverAsk>).detail
      waiting.current.push(ask.answer) // the same request sent twice gets one question
      setInfo(ask.info)
    }
    window.addEventListener(TOKENS_COVER_EVENT, on)
    return () => window.removeEventListener(TOKENS_COVER_EVENT, on)
  }, [])
  useEffect(() => {
    const el = ref.current
    if (info && el && !el.open) el.showModal()
    if (!info && el?.open) el.close()
  }, [info])
  const answer = (go: boolean) => {
    waiting.current.splice(0).forEach((f) => f(go))
    setInfo(null)
  }
  const jobs = (n: number) => `${n} job${n === 1 ? "" : "s"}`
  return (
    <dialog ref={ref} data-ai-skip aria-labelledby="tokens-cover-h" onKeyDown={(e) => e.key === "Escape" && e.stopPropagation()} onCancel={(e) => (e.preventDefault(), answer(false))} className="m-auto w-[min(460px,calc(100vw-2rem))] rounded-xl border bg-card p-0 text-foreground shadow-[0_28px_70px_-28px_rgba(0,91,167,0.45)] backdrop:bg-foreground/30 backdrop:backdrop-blur-sm">
      {info && (
        <div className="flex flex-col gap-5 p-6">
          <div className="flex items-start gap-4">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-warning-soft text-warning">
              <Coins className="size-6" />
            </span>
            <div className="flex flex-col gap-1">
              <h2 id="tokens-cover-h" className="text-lg font-bold">
                {info.covers ? `Your tokens cover about ${info.covers} of these ${jobs(info.jobs)}` : "Your tokens don't cover these jobs"}
              </h2>
              <p className="text-sm leading-relaxed text-text-secondary">
                {info.inLine ? `With the ${jobs(info.inLine)} already in line, this` : "This"} needs about {formatTokens(info.needed)} tokens and you have {formatTokens(info.balance)}. Nothing has started yet.
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            {info.covers > 0 && <Button size="lg" autoFocus onClick={() => answer(true)}>Apply to {jobs(info.covers)} now</Button>}
            <Link href="/plans#top-ups" onClick={() => answer(false)} className="flex h-10 items-center justify-center rounded-lg border text-sm font-medium hover:bg-muted">
              Get more tokens
            </Link>
            <Button variant="ghost" onClick={() => answer(false)}>Not now</Button>
          </div>
        </div>
      )}
    </dialog>
  )
}

// What actions are likely to cost, fetched once per page load (they move slowly).
let estimates: Promise<TokenEstimate[] | null> | null = null
export function useEstimates() {
  const [list, setList] = useState<TokenEstimate[] | null>(null)
  useEffect(() => {
    estimates ??= getTokenEstimates()
      .then((e) => e.estimates)
      .catch(() => null)
    void estimates.then(setList)
  }, [])
  return list
}
export function useEstimate(action: EstimateAction) {
  return useEstimates()?.find((e) => e.action === action) ?? null
}
export function useVoiceRate() {
  return useEstimate("voice_minute")?.about ?? null
}

// "≈ 10 tokens": a quiet hint beside an action, before the seeker spends anything.
export function TokenCost({ action, suffix = "", className }: { action: EstimateAction; suffix?: string; className?: string }) {
  const e = useEstimate(action)
  if (!e) return null
  return (
    <span title={`${e.label}: about ${formatTokens(e.about)} Plato tokens, up to ${formatTokens(e.upTo)}${e.note ? `. ${e.note}` : ""}`} className={cn("inline-flex items-center gap-1 tabular-nums", className)}>
      <Coins className="size-3 shrink-0" />≈ {formatTokens(e.about)}
      {suffix}
    </span>
  )
}

