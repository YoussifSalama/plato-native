import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DayPicker, getDefaultClassNames, type DayPickerProps } from 'react-day-picker';
import { cn } from 'cn';

/**
 * shadcn's Calendar (react-day-picker 9) in the panel's tokens: cobalt for the picked day, a tint for
 * the days of the current range, the panel's ghost buttons for the month arrows. No rdp stylesheet.
 */
function Calendar({ className, classNames, showOutsideDays = true, ...props }: DayPickerProps) {
  const d = getDefaultClassNames();
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn('[--cell:--spacing(9)]', className)}
      classNames={{
        root: cn('w-fit', d.root),
        months: cn('relative flex flex-col gap-4', d.months),
        month: cn('flex w-full flex-col gap-2', d.month),
        nav: cn('absolute inset-x-0 top-0 flex items-center justify-between', d.nav),
        button_previous: cn('btn-ghost size-(--cell) p-0 aria-disabled:opacity-40', d.button_previous),
        button_next: cn('btn-ghost size-(--cell) p-0 aria-disabled:opacity-40', d.button_next),
        month_caption: cn('flex h-(--cell) items-center justify-center px-(--cell)', d.month_caption),
        caption_label: cn('text-sm font-bold select-none', d.caption_label),
        month_grid: 'w-full border-collapse',
        weekdays: cn('flex', d.weekdays),
        weekday: cn('w-(--cell) text-[0.75rem] font-semibold text-text-tertiary select-none', d.weekday),
        week: cn('mt-1 flex w-full', d.week),
        day: cn('group/day relative size-(--cell) p-0 text-center select-none', d.day),
        day_button: cn(
          'inline-flex size-(--cell) items-center justify-center rounded-lg text-sm tabular-nums outline-none transition-colors hover:bg-primary-soft hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/30 group-data-[today=true]/day:font-bold group-data-[today=true]/day:text-primary group-data-[selected=true]/day:bg-primary group-data-[selected=true]/day:font-semibold group-data-[selected=true]/day:text-primary-foreground',
          d.day_button,
        ),
        today: d.today,
        selected: d.selected,
        outside: cn('text-text-tertiary/70', d.outside),
        disabled: cn('pointer-events-none opacity-35', d.disabled),
        hidden: cn('invisible', d.hidden),
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation, className: c }) =>
          orientation === 'left' ? <ChevronLeft className={cn('size-4', c)} /> : <ChevronRight className={cn('size-4', c)} />,
      }}
      {...props}
    />
  );
}

export { Calendar };
