"use client"

import { useEffect, useRef, useState } from "react"
import Image from "next/image"
import { cn } from "cn"
import { Initial, Tick } from "./ui"

// The form that fills itself in: one field a beat, then sent, then the next job. Runs only while on screen; with
// reduced motion it holds one frame. Example people and companies (the companies are the usual made-up ones).

const JOBS = [
  { role: "Accountant", company: "Northwind", place: "Remote" },
  { role: "Product Designer", company: "Contoso", place: "Cairo" },
  { role: "Sales Manager", company: "Fabrikam", place: "Dubai" },
  { role: "Civil Engineer", company: "Litware", place: "Riyadh" },
  { role: "English Teacher", company: "Adatum", place: "Cairo" },
]
const BEAT = 750
const BEATS = 8 // per job
const SENT_AT = 5

function useBeat() {
  const ref = useRef<HTMLDivElement>(null)
  const [beat, setBeat] = useState(BEATS + 1)
  useEffect(() => {
    if (!ref.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    let timer: ReturnType<typeof setInterval> | undefined
    const seen = new IntersectionObserver(([entry]) => {
      clearInterval(timer)
      if (entry.isIntersecting) timer = setInterval(() => setBeat((b) => (b + 1) % (BEATS * JOBS.length)), BEAT)
    })
    seen.observe(ref.current)
    return () => {
      seen.disconnect()
      clearInterval(timer)
    }
  }, [])
  return { ref, current: Math.floor(beat / BEATS), step: beat % BEATS }
}

function JobsList({ current, sent, className }: { current: number; sent: boolean; className?: string }) {
  return (
    <div className={cn("min-w-0 bg-[#f5f8fb] p-[26px] text-left max-sm:px-3.5", className)}>
      <p className="flex items-center gap-2.5 px-1.5 pb-4 text-[17px] font-semibold">
        <Image src="/site/mark.png" alt="" width={77} height={96} className="h-[26px] w-auto" />
        Your jobs
      </p>
      {JOBS.map((j, i) => {
        const status = i < current || (i === current && sent) ? "Applied" : i === current ? "Applying" : "Next"
        return (
          <div key={j.role} className={cn("mt-2 flex items-center gap-3 rounded-[14px] px-3 py-[13px] leading-[1.35] transition-colors duration-300", i === current && "bg-white")}>
            <Initial name={j.company} index={i} />
            <div className="min-w-0 flex-1 text-[15px] font-semibold">
              {j.role}
              <small className="block text-sm font-normal text-text-tertiary">
                {j.company}, {j.place}
              </small>
            </div>
            <span className={cn("text-sm font-semibold", { Applied: "text-primary", Applying: "text-foreground", Next: "text-text-tertiary" }[status])}>{status}</span>
          </div>
        )
      })}
    </div>
  )
}

/** The whole window: the jobs on one side, the form filling in on the other. */
export function FormDemo() {
  const { ref, current, step } = useBeat()
  const job = JOBS[current]
  const sent = step >= SENT_AT
  const fields = [
    ["Full name", "Sara Ahmed"],
    ["Email", "sara@example.com"],
    ["Resume", `Resume for ${job.company}.pdf`],
    ["Why do you want this job?", `I’ve followed ${job.company} for a while, and this role fits what I do best.`],
  ]
  return (
    <div ref={ref} className="mx-auto mt-12 max-w-[1160px] rounded-[36px] bg-[linear-gradient(160deg,var(--primary),var(--azure)_70%,var(--sky))] p-[clamp(12px,4vw,56px)]">
      <div className="flex flex-wrap overflow-hidden rounded-[22px] bg-white shadow-[0_30px_60px_-24px_#0a467873]">
        <JobsList current={current} sent={sent} className="flex-[1_1_300px]" />
        <div className="flex min-w-0 flex-[2_1_min(460px,100%)] flex-col gap-4 px-[clamp(20px,3vw,40px)] pt-[30px] pb-[34px]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[15px] text-text-tertiary">
            <strong className="text-[22px] font-semibold tracking-[-.02em] text-foreground">{job.role}</strong>
            <span>{job.company}</span>
          </div>
          {fields.map(([label, value], i) => {
            const on = step > i
            return (
              <div key={label}>
                <span className="mb-1.5 block text-sm leading-normal font-medium text-text-tertiary">{label}</span>
                <div className={cn("flex h-12 items-center justify-between gap-2.5 rounded-xl border-[1.5px] px-3.5 text-base font-medium transition-colors duration-300", on ? "border-primary-line bg-primary-tint" : "border-border")}>
                  <span className={cn("truncate transition-opacity duration-300", !on && "opacity-0")}>{value}</span>
                  <Tick size={20} className={cn("transition-opacity duration-300", !on && "opacity-0")} />
                </div>
              </div>
            )
          })}
          <div className={cn("mt-1.5 flex h-[54px] items-center justify-center rounded-[14px] font-semibold transition-colors duration-300", sent ? "bg-primary text-white" : "bg-muted text-text-secondary")}>{sent ? "Application sent" : "Plato is filling this in"}</div>
        </div>
      </div>
    </div>
  )
}

/** Only the jobs, ticking over from Next to Applied: the card beside login and signup. */
export function JobsDemo({ className }: { className?: string }) {
  const { ref, current, step } = useBeat()
  return (
    <div ref={ref} aria-hidden className={cn("overflow-hidden rounded-[26px] text-foreground shadow-[0_30px_60px_-24px_#0a467873]", className)}>
      <JobsList current={current} sent={step >= SENT_AT} className="bg-white [&_.bg-white]:bg-primary-tint" />
    </div>
  )
}
