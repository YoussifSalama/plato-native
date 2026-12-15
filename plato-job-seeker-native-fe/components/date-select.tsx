"use client"

import { cn } from "cn"
import { XIcon } from "lucide-react"
import { FormSelect } from "@/components/form-select"

// A date as Day / Month / Year dropdowns (the app's own lists, not the browser's calendar).
// The value is "YYYY-MM-DD" once all three are picked; while some are missing it keeps what was
// picked in the same places ("1995--", "-03-14") so a half-done date survives an autosave.
// Only days that exist (no 30 February) and dates inside min..max can be picked.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const pad = (n: number) => String(n).padStart(2, "0")
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

export const isFullDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
export const splitDate = (v: string) => {
  const [y = "", m = "", d = ""] = (v || "").split("-")
  return { y, m, d }
}
const joinDate = (y: string, m: string, d: string) => (y || m || d ? `${y}-${m}-${d}` : "")

function DateSelect({
  value,
  onChange,
  min,
  max,
  label,
  invalid,
  describedBy,
  className,
  classNames,
  contentClassName,
  clearClassName,
}: {
  value: string
  onChange: (v: string) => void
  // Earliest and latest allowed day, "YYYY-MM-DD".
  min: string
  max: string
  label: string
  invalid?: boolean
  describedBy?: string
  // The row, and each box.
  className?: string
  classNames?: { day?: string; month?: string; year?: string }
  contentClassName?: string
  // Shows a remove button once anything is picked (an optional date can be taken back).
  clearClassName?: string
}) {
  const lo = splitDate(min)
  const hi = splitDate(max)
  const [minY, minM, minD, maxY, maxM, maxD] = [lo.y, lo.m, lo.d, hi.y, hi.m, hi.d].map(Number)
  const { y, m, d } = splitDate(value)
  const yn = Number(y)
  const mn = Number(m)

  const mFrom = y && yn === minY ? minM : 1
  const mTo = y && yn === maxY ? maxM : 12
  // Without a year, February keeps its 29th (a leap year may still be picked).
  let dTo = m ? daysIn(y ? yn : 2000, mn) : 31
  if (y && m && yn === maxY && mn === maxM) dTo = Math.min(dTo, maxD)
  const dFrom = y && m && yn === minY && mn === minM ? minD : 1

  // A change that leaves another part out of range moves that part to the nearest allowed value.
  function pick(part: Partial<{ y: string; m: string; d: string }>) {
    const n = { y, m, d, ...part }
    const ny = Number(n.y)
    if (n.y && n.m) n.m = pad(Math.min(Math.max(Number(n.m), ny === minY ? minM : 1), ny === maxY ? maxM : 12))
    if (n.d) {
      const nm = Number(n.m)
      let top = n.m ? daysIn(n.y ? ny : 2000, nm) : 31
      if (n.y && n.m && ny === maxY && nm === maxM) top = Math.min(top, maxD)
      const bottom = n.y && n.m && ny === minY && nm === minM ? minD : 1
      n.d = pad(Math.min(Math.max(Number(n.d), bottom), top))
    }
    onChange(joinDate(n.y, n.m, n.d))
  }

  const days = Array.from({ length: dTo - dFrom + 1 }, (_, i) => ({ value: pad(dFrom + i), label: String(dFrom + i) }))
  const months = MONTHS.slice(mFrom - 1, mTo).map((name, i) => ({ value: pad(mFrom + i), label: name }))
  const years = Array.from({ length: maxY - minY + 1 }, (_, i) => String(maxY - i)).map((v) => ({ value: v, label: v }))
  const common = { invalid, describedBy, contentClassName, alignItemWithTrigger: false }

  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      <FormSelect {...common} label={`${label}: day`} placeholder="Day" value={d} options={days} onChange={(v) => pick({ d: v })} className={cn("w-24", classNames?.day)} />
      <FormSelect {...common} label={`${label}: month`} placeholder="Month" value={m} options={months} onChange={(v) => pick({ m: v })} className={cn("w-36", classNames?.month)} />
      <FormSelect {...common} label={`${label}: year`} placeholder="Year" value={y} options={years} onChange={(v) => pick({ y: v })} className={cn("w-28", classNames?.year)} />
      {clearClassName !== undefined && value && (
        <button type="button" className={clearClassName} aria-label={`Clear ${label.toLowerCase()}`} title="Clear" onClick={() => onChange("")}>
          <XIcon size={15} />
        </button>
      )}
    </div>
  )
}

export { DateSelect }
