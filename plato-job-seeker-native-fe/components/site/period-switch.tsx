"use client"

import { cn } from "cn"
import type { Every, PERIODS } from "@/lib/credits/periods"

/** Monthly / 3 months / 1 year: one white (or grey) track, a blue thumb that slides. Nothing to choose, nothing shown. */
export function PeriodSwitch({ options, value, onChange, grey }: { options: typeof PERIODS; value: Every; onChange: (e: Every) => void; grey?: boolean }) {
  const n = options.length
  if (n < 2) return null
  const at = Math.max(0, options.findIndex((o) => o.key === value))
  return (
    <div role="group" aria-label="How long" className={cn("relative mx-auto grid max-w-full rounded-full p-[5px]", grey ? "bg-[#eef2f7]" : "bg-white")} style={{ width: n * 145, gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
      <span
        aria-hidden
        className="absolute inset-y-[5px] left-[5px] rounded-full bg-primary transition-transform duration-[450ms] ease-[cubic-bezier(.3,.8,.3,1)] motion-reduce:transition-none"
        style={{ width: `calc((100% - 10px) / ${n})`, transform: `translateX(${at * 100}%)` }}
      />
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={o.key === value}
          onClick={() => onChange(o.key)}
          className={cn("relative min-h-12 cursor-pointer rounded-full font-semibold transition-colors duration-300 outline-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-foreground", o.key === value ? "text-white" : "text-foreground")}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
