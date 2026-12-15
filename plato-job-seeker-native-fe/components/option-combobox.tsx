"use client"

import { useRef, useState, type KeyboardEvent } from "react"
import { cn } from "cn"
import {
  Combobox,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxInput,
  ComboboxSearchIcon,
  ComboboxContent,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxTrigger,
} from "@/components/ui/combobox"

type Option = { value: string; label: string }

function OptionCombobox({
  options,
  value,
  onChange,
  placeholder,
  max,
  creatable = false,
  id,
  invalid,
  describedBy,
}: {
  options: Option[]
  value: string[]
  onChange: (value: string[]) => void
  placeholder?: string
  max?: number
  creatable?: boolean
  id?: string
  // Marks the box as wrong (red border) and points screen readers at the message.
  invalid?: boolean
  describedBy?: string
}) {
  const anchorRef = useRef<HTMLDivElement>(null)
  const [inputValue, setInputValue] = useState("")
  const [open, setOpen] = useState(false)
  const selectedItems = value.map((v) => options.find((o) => o.value === v) ?? { value: v, label: v })
  const unselectedOptions = options.filter((o) => !value.includes(o.value))
  const atMax = max != null && value.length >= max

  function addValue(next: Option) {
    if (atMax || value.includes(next.value)) return
    onChange([...value, next.value])
    setInputValue("")
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (creatable && event.key === "Enter" && inputValue.trim()) {
      const trimmed = inputValue.trim()
      const match = options.find((o) => o.label.toLowerCase() === trimmed.toLowerCase())
      event.preventDefault()
      addValue(match ?? { value: trimmed, label: trimmed })
    }
  }

  return (
    <Combobox
      items={unselectedOptions}
      multiple
      value={selectedItems}
      onValueChange={(items) => onChange(items.map((i) => i.value))}
      inputValue={inputValue}
      onInputValueChange={setInputValue}
      isItemEqualToValue={(a, b) => a.value === b.value}
      open={open && !atMax}
      onOpenChange={setOpen}
      autoHighlight
    >
      <ComboboxChips ref={anchorRef}>
        <ComboboxSearchIcon />
        {selectedItems.map((item) => (
          <ComboboxChip key={item.value}>
            {item.label}
            <ComboboxChipRemove />
          </ComboboxChip>
        ))}
        <ComboboxInput
          id={id}
          placeholder={atMax ? `Max ${max} selected` : placeholder}
          readOnly={atMax} // not disabled: disabled fades the chips and their remove buttons
          onKeyDown={handleKeyDown}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
      </ComboboxChips>
      <ComboboxContent<Option>
        anchor={anchorRef}
        empty={creatable && inputValue.trim() ? `Press Enter to add "${inputValue.trim()}"` : "No matches"}
      >
        {(item) => (
          <ComboboxItem key={item.value} value={item}>
            {item.label}
          </ComboboxItem>
        )}
      </ComboboxContent>
    </Combobox>
  )
}

// One value from a long list, typed to search (code or name) and picked with the arrow keys and Enter:
// the app's own list, never the browser's. "" is no pick yet (the placeholder shows).
function SearchSelect({
  options,
  value,
  onChange,
  placeholder,
  label,
  id,
  invalid,
  describedBy,
  className,
  inputClassName,
  popupClassName,
}: {
  options: readonly Option[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  label?: string
  id?: string
  invalid?: boolean
  describedBy?: string
  // The outer box (width), the text box itself (height, border) and the open list.
  className?: string
  inputClassName?: string
  popupClassName?: string
}) {
  const anchorRef = useRef<HTMLDivElement>(null)
  const selected = options.find((o) => o.value === value) ?? null
  return (
    <Combobox items={options} value={selected} onValueChange={(item: Option | null) => onChange(item?.value ?? "")} isItemEqualToValue={(a: Option, b: Option) => a.value === b.value} autoHighlight>
      <div ref={anchorRef} data-slot="search-select" className={cn("relative flex w-full items-center", className)}>
        <ComboboxInput
          id={id}
          aria-label={label}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={cn("h-10 w-full min-w-0 flex-none rounded-lg border border-input bg-background px-3.5 pr-10 transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 aria-invalid:border-destructive", inputClassName)}
        />
        <ComboboxTrigger aria-label={label ? `${label}: show the list` : "Show the list"} tabIndex={-1} />
      </div>
      <ComboboxContent<Option> anchor={anchorRef} empty="No matches" className={popupClassName}>
        {(item) => (
          <ComboboxItem key={item.value} value={item}>
            {item.label}
            <ComboboxItemIndicator />
          </ComboboxItem>
        )}
      </ComboboxContent>
    </Combobox>
  )
}

export { OptionCombobox, SearchSelect }
