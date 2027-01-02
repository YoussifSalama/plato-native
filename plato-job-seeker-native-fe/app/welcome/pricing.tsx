"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { cn } from "cn"
import { PeriodSwitch } from "@/components/site/period-switch"
import { pill, Tick } from "@/components/site/ui"
import { choosePlan, periodOf, PERIODS, priceFor, savedUsd, sold, topSaving, usd, type Every, type PlanPrice } from "@/lib/credits/periods"
import { PRIVACY, TERMS } from "@/lib/site"
import { SIGNUP } from "./content"

type Prices = { plans: Record<string, PlanPrice>; topups: Record<string, { tokens: number; priceUsd: number }>; onlinePayment?: boolean }
type Period = (typeof PERIODS)[number]
type Entry = [string, PlanPrice]

// The admin panel sets the prices (GET /public/prices). These show before that answers, or if it can't be reached.
const DEFAULTS: Prices = {
  plans: {
    free: { label: "Free", monthly: 1000, priceUsd: 0 },
    starter: { label: "Starter", monthly: 3000, priceUsd: 9, priceQuarterUsd: 24 },
    pro: { label: "Pro", monthly: 7000, priceUsd: 19, priceQuarterUsd: 48, badge: "Most popular" },
    max: { label: "Max", monthly: 25000, priceUsd: 59, priceQuarterUsd: 147 },
  },
  topups: { small: { tokens: 1000, priceUsd: 5 } },
}

// What one job takes in tokens: applying about 600 (APPLY_TYPICAL_USD) and its tailored resume about 25
// (plato-native-be credits/credit-prices.ts, estimates.ts). Change them together.
const TOKENS_PER_JOB = 625
const jobsIn = (p: PlanPrice, months = 1) => Math.max(1, Math.floor(p.monthly / TOKENS_PER_JOB)) * months
const aDay = (usdADay: number) => (usdADay >= 1 ? `$${usdADay.toFixed(2)}` : `${Math.round(usdADay * 100)} cents`)

/** The number on its way from the last one to `target`, so a card counts up when the period changes. */
function useCount(target: number) {
  const [n, setN] = useState(target)
  const now = useRef(target)
  useEffect(() => {
    const from = now.current
    if (from === target) return
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450
    const start = performance.now()
    let frame = requestAnimationFrame(function step(t) {
      const k = ms ? Math.min(1, Math.max(0, (t - start) / ms)) : 1
      now.current = from + (target - from) * (1 - (1 - k) ** 3)
      setN(now.current)
      if (k < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [target])
  return Math.round(n)
}

// One small tick per job. Every card draws them at the size the biggest plan needs (`most`), in the same height.
function Ticks({ id, count, most, ink, paper }: { id: string; count: number; most: number; ink: string; paper: string }) {
  const size = most > 300 ? 7.2 : most > 68 ? 10.2 : 18
  const perRow = Math.floor(306 / size)
  const full = Math.floor(count / perRow)
  const fill = `url(#ticks-${id})`
  return (
    <svg aria-hidden viewBox={`0 0 306 ${Math.max(54, Math.ceil(most / perRow) * size)}`} className="mt-6 block w-full max-w-[306px] overflow-hidden">
      <pattern id={`ticks-${id}`} width={size} height={size} patternUnits="userSpaceOnUse">
        <g transform={`scale(${(size * 0.78) / 14})`}>
          <rect width={14} height={14} rx={4} fill={ink} />
          <path d="M10 4.8 6 9.2 4 7.3" fill="none" stroke={paper} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </pattern>
      <rect width={perRow * size} height={Math.max(0, full * size - 1)} fill={fill} />
      <rect y={full * size} width={Math.max(0, (count % perRow) * size - 1)} height={size - 1} fill={fill} />
    </svg>
  )
}

function PlanCard({ id, plan, period, popular, most, onPick }: { id: string; plan: PlanPrice; period: Period; popular: boolean; most: number; onPick: () => void }) {
  const price = priceFor(plan, period.key) ?? plan.priceUsd
  const jobs = useCount(jobsIn(plan, period.months))
  const shown = useCount(Math.round(price * 100)) / 100
  const saves = savedUsd(plan, period.key)
  return (
    <div className={cn("flex flex-col rounded-[30px] px-8 shadow-[0_30px_50px_-30px_#0a326e99]", popular ? "bg-primary py-[52px] text-white" : "bg-white py-8")}>
      <div className="flex min-h-[34px] items-center justify-between">
        <h3 className="text-[22px] font-semibold tracking-[-.02em]">{plan.label}</h3>
        {plan.badge && <span className="rounded-full bg-sky px-3.5 py-[7px] text-[15px] leading-[1.3] font-semibold text-foreground">{plan.badge}</span>}
      </div>
      <p className="mt-[18px] text-xl leading-none font-semibold whitespace-nowrap">
        About <strong className="text-[clamp(84px,8.4vw,112px)] font-semibold tracking-[-.06em] tabular-nums">{jobs}</strong>
      </p>
      <p className="mt-2 text-xl leading-[1.35] font-semibold tracking-[-.02em]">
        {jobs === 1 ? "job" : "jobs"} applied to {period.within}
      </p>
      <Ticks id={id} count={jobs} most={most} ink={popular ? "#fff" : "var(--primary)"} paper={popular ? "var(--primary)" : "#fff"} />
      <ul className="mt-6 flex flex-col gap-2.5 leading-[1.4] font-medium">
        {[
          <>
            <strong>
              About {jobs} tailored {jobs === 1 ? "resume" : "resumes"}
            </strong>
            , a new one for every job
          </>,
          <>
            <strong>{plan.monthly.toLocaleString("en-US")} tokens</strong> every month for searching, resumes and applying
          </>,
          "Every form filled in and sent",
        ].map((f, i) => (
          <li key={i} className="flex gap-2.5">
            <Tick size={20} className={cn("mt-0.5", popular && "text-white")} />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <p className="mt-[26px] text-[40px] leading-none font-semibold tracking-[-.045em] tabular-nums">
        ${usd(shown)}
        <span className="text-[17px] font-medium tracking-normal"> {period.per}</span>
      </p>
      <p className={cn("mt-2.5 mb-[26px]", popular ? "text-[#e3edff]" : "text-text-secondary")}>
        {period.months === 1 ? `Just ${aDay(price / 30)} a day` : `$${usd(price / period.months)} a month.${saves ? ` You save $${usd(saves)}` : ""}`}
      </p>
      <button type="button" onClick={onPick} className={pill({ tone: popular ? "white" : "pale", className: "mt-auto min-h-[60px]" })}>
        Get {plan.label}
      </button>
    </div>
  )
}

// The chosen plan, in place of the cards: change the plan or how long, see what happens next, agree, go.
function ChoosePlan({ plans, chosen, options, every, online, onEvery, onPick, onBack }: { plans: Entry[]; chosen: Entry; options: Period[]; every: Every; online: boolean; onEvery: (e: Every) => void; onPick: (key: string) => void; onBack: () => void }) {
  const [agreed, setAgreed] = useState(false)
  const [key, plan] = chosen
  const period = periodOf(every)
  const price = usd(priceFor(plan, every) ?? plan.priceUsd)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  const steps = online
    ? ["Create your account", `Pay $${price} on Stripe’s secure page`, "Upload your resume and Plato starts"]
    : ["Create your account", `We email you to set up ${plan.label} at $${price} ${period.per}`, "Upload your resume and start on the free plan meanwhile"]
  return (
    <div className="mx-auto mt-9 w-full max-w-[560px] animate-in rounded-[30px] bg-white p-[clamp(22px,4vw,40px)] text-left shadow-[0_30px_50px_-30px_#0a326e99] duration-300 fade-in-0 slide-in-from-bottom-3 motion-reduce:animate-none">
      <button type="button" onClick={onBack} className="-ml-1 inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full px-1 text-[15px] font-semibold text-text-secondary hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" /> All plans
      </button>
      <h3 ref={title} tabIndex={-1} className="mt-2 mb-[22px] text-center text-[clamp(30px,4vw,40px)] leading-[1.1] font-bold tracking-[-.045em] outline-none">
        Get Plato {plan.label}
      </h3>
      <PeriodSwitch grey options={options} value={every} onChange={onEvery} />
      <div role="group" aria-label="Choose a plan" className="mt-[18px] flex flex-col gap-2.5">
        {plans.map(([k, p]) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === key}
            onClick={() => onPick(k)}
            className={cn("flex w-full cursor-pointer items-center justify-between gap-4 rounded-[18px] border-2 px-5 py-4 text-left transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-foreground", k === key ? "border-primary bg-primary-tint" : "border-border bg-white hover:border-primary-line")}
          >
            <span className="text-lg leading-[1.4] font-semibold">
              {p.label}
              <small className="block text-[15px] font-normal text-text-secondary">About {jobsIn(p, period.months)} job applications</small>
            </span>
            <span className="text-right text-2xl leading-[1.3] font-semibold tracking-[-.03em] whitespace-nowrap">
              ${usd(priceFor(p, every) ?? p.priceUsd)}
              <small className="block text-[15px] font-normal tracking-normal text-text-secondary">{period.per}</small>
            </span>
          </button>
        ))}
      </div>
      <ol className="mt-[30px] flex flex-col gap-3.5 font-medium">
        {steps.map((s, i) => (
          <li key={i} className="flex items-center gap-3.5">
            <span aria-hidden className="grid size-[34px] shrink-0 place-items-center rounded-full bg-primary-soft font-semibold">
              {i + 1}
            </span>
            {s}
          </li>
        ))}
      </ol>
      <label className="mt-7 mb-5 flex cursor-pointer items-start gap-3 text-[15px] leading-[1.5]">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-px size-[22px] shrink-0 accent-primary" />
        <span className="[&_a]:underline">
          I agree to the <a href={TERMS}>Terms</a> and the <a href={PRIVACY}>Privacy policy</a>. I understand my plan renews until I cancel.
        </span>
      </label>
      {agreed ? (
        <Link href={SIGNUP} onClick={() => choosePlan({ plan: key, every })} className={pill({ className: "w-full" })}>
          {online ? "Create account and pay" : `Create account and ask for ${plan.label}`}
        </Link>
      ) : (
        <button type="button" disabled className={pill({ className: "w-full" })}>
          Tick the box to continue
        </button>
      )}
      <p className="mt-3.5 text-center text-[15px] text-text-secondary">{period.months === 1 ? "Renews each month until you cancel." : `Renews every ${period.months === 12 ? "year" : "3 months"} until you cancel.`}</p>
    </div>
  )
}

export function Pricing() {
  const [prices, setPrices] = useState(DEFAULTS)
  const [every, setEvery] = useState<Every>("month")
  const [chosen, setChosen] = useState<string | null>(null)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const ctl = new AbortController()
    fetch(`${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000"}/public/prices`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((p: Prices | null) => p && Object.keys(p.plans ?? {}).length && setPrices(p))
      .catch(() => {})
    return () => ctl.abort()
  }, [])
  const all = Object.entries(prices.plans).sort(([, a], [, b]) => a.priceUsd - b.priceUsd || a.monthly - b.monthly)
  const options = sold(all.map(([, p]) => p))
  const period = options.find((o) => o.key === every) ?? PERIODS[0]
  const free = all.find(([, p]) => !p.priceUsd)?.[1]
  // what is sold for the chosen length
  const paid = all.filter(([, p]) => p.priceUsd > 0 && priceFor(p, period.key))
  // The raised blue card: the plan the admin gave a badge, else the first paid one.
  const popular = (paid.find(([, p]) => p.badge) ?? paid[0])?.[0]
  const pick = paid.find(([k]) => k === chosen)
  const perDay = Math.min(...paid.map(([, p]) => priceFor(p, period.key)! / (30 * period.months)))
  const best = options.slice(1).map((o) => ({ o, off: topSaving(all.map(([, p]) => p), o.key) })).sort((a, b) => b.off - a.off)[0]
  const topup = Math.min(...Object.values(prices.topups ?? {}).map((t) => t.priceUsd))
  const show = (k: string | null) => {
    setChosen(k)
    // the card and the grid have different heights: keep the top of them in sight
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }))
  }
  return (
    <section id="pricing" className="-scroll-mt-[70px] px-6 pt-[136px] max-sm:px-3.5">
      <div className="mx-auto max-w-[1392px] rounded-[36px] bg-sky px-[clamp(14px,4vw,72px)] pt-[clamp(56px,7vw,96px)] pb-[clamp(40px,5vw,64px)] text-center">
        <h2 className="mx-auto max-w-[900px] type-site-title">Your job applications, done{paid.length ? ` from ${aDay(perDay)} a day` : " for you"}</h2>
        <p className="mx-auto mt-5 mb-9 text-[22px] leading-[1.4] font-semibold tracking-[-.02em]">Start on the free plan. Move up when you want more done.</p>
        <div ref={top} className="scroll-mt-28">
          {pick ? (
            <ChoosePlan plans={paid} chosen={pick} options={options} every={period.key} online={prices.onlinePayment !== false} onEvery={setEvery} onPick={setChosen} onBack={() => show(null)} />
          ) : (
            <>
              <PeriodSwitch options={options} value={period.key} onChange={setEvery} />
              {best && best.off > 0 && (
                <p className="mt-3 font-medium">
                  Save up to {best.off}% with {best.o.label}
                </p>
              )}
              <div className="mx-auto mt-9 grid max-w-[1180px] grid-cols-[repeat(auto-fit,minmax(min(100%,290px),1fr))] items-center gap-[18px] text-left">
                {paid.map(([id, p]) => (
                  <PlanCard key={id} id={id} plan={p} period={period} popular={id === popular} most={Math.max(...paid.map(([, x]) => jobsIn(x, period.months)))} onPick={() => show(id)} />
                ))}
              </div>
              {free && (
                <div className="mx-auto mt-[18px] flex max-w-[1180px] items-center justify-between gap-x-8 gap-y-5 rounded-[30px] bg-white px-8 py-6 text-left shadow-[0_30px_50px_-30px_#0a326e99] max-md:flex-col max-md:items-stretch">
                  <div>
                    <h3 className="text-[22px] font-semibold tracking-[-.02em]">{free.label}</h3>
                    <p className="mt-1 text-text-secondary">
                      {free.monthly.toLocaleString("en-US")} tokens every month, enough for about {jobsIn(free)} {jobsIn(free) === 1 ? "job" : "jobs"}. No card needed.
                    </p>
                  </div>
                  <Link href={SIGNUP} onClick={() => choosePlan(null)} className={pill({ tone: "pale", className: "shrink-0" })}>
                    Start free
                  </Link>
                </div>
              )}
            </>
          )}
        </div>
        <p className="mx-auto mt-11 max-w-[760px] text-xl leading-normal font-semibold tracking-[-.015em] text-balance">Plato finds the jobs, tailors your resume to each one, fills in the forms and sends them.</p>
        <p className="mx-auto mt-4 max-w-[760px] text-[15px] leading-[1.6] text-pretty">
          Application numbers are estimates: some forms take more work than others, and searches use a few tokens too. Tokens arrive month by month. Paid plans renew until you cancel.
          {Number.isFinite(topup) && ` Need more? Extra tokens start at $${topup} and never expire.`}
        </p>
      </div>
    </section>
  )
}
