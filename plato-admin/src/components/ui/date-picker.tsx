import { useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { cn } from 'cn';
import { date } from '../../lib/format';
import { Calendar } from './calendar';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

/** yyyy-mm-dd <-> a local Date at noon (no time-zone edge can move it to the day before). */
const toDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * A day field: the date written the panel's way ("30 Oct 2026", like every table) on a button that
 * opens a calendar. Values are ISO yyyy-mm-dd; min / max bound what can be picked; `range` tints the
 * days of the range being edited.
 */
export function DatePicker({
  value,
  onChange,
  min,
  max,
  range,
  label,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  range?: { from: string; to: string };
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const picked = toDate(value);
  const shown = date(`${value}T12:00:00`);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`${label}: ${shown}`}
        className={cn(
          'inline-flex h-9 items-center gap-2 rounded-lg border border-input bg-card px-3 text-sm whitespace-nowrap transition-colors outline-none hover:border-primary-line focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 data-popup-open:border-ring',
          className,
        )}
      >
        <CalendarDays className="size-4 text-text-tertiary" />
        <span className="tabular-nums">{shown}</span>
      </PopoverTrigger>
      <PopoverContent
        ref={popup}
        align="start"
        aria-label={`Pick the ${label.toLowerCase()} date`}
        // focus the picked day, so the arrow keys move through the month at once
        initialFocus={() => popup.current?.querySelector<HTMLElement>('[data-selected=true] button') ?? true}
      >
        <Calendar
          mode="single"
          required
          selected={picked}
          defaultMonth={picked}
          onSelect={(d) => {
            setOpen(false);
            const v = toIso(d);
            if (v !== value) onChange(v);
          }}
          disabled={[...(min ? [{ before: toDate(min) }] : []), ...(max ? [{ after: toDate(max) }] : [])]}
          modifiers={range ? { inRange: { from: toDate(range.from), to: toDate(range.to) } } : undefined}
          modifiersClassNames={{ inRange: 'bg-primary-tint first:rounded-l-lg last:rounded-r-lg' }}
        />
      </PopoverContent>
    </Popover>
  );
}
