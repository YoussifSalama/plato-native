"use client"

import { cn } from "cn"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

// One dropdown for the form. `optional` adds a "Choose" entry that clears the answer (""); without it,
// an empty answer shows `placeholder`. `contentClassName` styles the open list, `alignItemWithTrigger`
// false drops it under the box instead of over it.
function FormSelect({
  id,
  label,
  value,
  onChange,
  options,
  optional,
  placeholder,
  invalid,
  describedBy,
  className,
  contentClassName,
  alignItemWithTrigger,
}: {
  id?: string
  label?: string
  value: string
  onChange: (v: string) => void
  options: readonly { value: string; label: string }[]
  optional?: boolean
  placeholder?: string
  invalid?: boolean
  describedBy?: string
  className?: string
  contentClassName?: string
  alignItemWithTrigger?: boolean
}) {
  const items = optional ? [{ value: null, label: "Choose" }, ...options] : options
  return (
    // Without "Choose" nobody can pick nothing: a null here is the list dropping a value its options
    // just lost (Day 29 while the year turns 1999), so the answer the caller already fixed stays.
    <Select items={items} value={value || null} onValueChange={(v) => (v != null || optional) && onChange((v as string | null) ?? "")}>
      <SelectTrigger id={id} aria-label={label} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={cn("w-full", className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className={contentClassName} alignItemWithTrigger={alignItemWithTrigger}>
        {items.map((o) => (
          <SelectItem key={o.value ?? ""} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export { FormSelect }
