"use client"

import { cn } from "cn"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

// One dropdown for the form. `optional` adds a "Choose" entry that clears the answer ("").
function FormSelect({ id, label, value, onChange, options, optional, className }: { id?: string; label?: string; value: string; onChange: (v: string) => void; options: readonly { value: string; label: string }[]; optional?: boolean; className?: string }) {
  const items = optional ? [{ value: null, label: "Choose" }, ...options] : options
  return (
    <Select items={items} value={value || null} onValueChange={(v) => onChange((v as string | null) ?? "")}>
      <SelectTrigger id={id} aria-label={label} className={cn("w-full", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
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
