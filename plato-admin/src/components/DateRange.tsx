import { DatePicker } from './ui/date-picker';
import { defaultRange } from '../lib/searchState';

/** The analytics pages' range picker: quick presets and a calendar for each end. */
export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void }) {
  const presets = [7, 30, 90];
  return (
    <div data-guide="date-range" className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-lg border border-input bg-card p-0.5">
        {presets.map((d) => {
          const r = defaultRange(d);
          const on = r.from === from && r.to === to;
          return (
            <button
              key={d}
              type="button"
              className={`h-8 rounded-md px-2.5 text-xs font-semibold ${on ? 'bg-primary-soft text-primary' : 'text-text-secondary hover:text-foreground'}`}
              onClick={() => onChange(r)}
            >
              {d}d
            </button>
          );
        })}
      </div>
      <DatePicker label="From" value={from} max={to} range={{ from, to }} onChange={(v) => onChange({ from: v, to })} />
      <span className="text-text-tertiary">–</span>
      <DatePicker label="To" value={to} min={from} range={{ from, to }} onChange={(v) => onChange({ from, to: v })} />
    </div>
  );
}
