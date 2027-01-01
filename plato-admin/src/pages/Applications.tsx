import { ApplicationsTable, reasonLabel } from '../components/ApplicationsTable';
import { BarList } from '../components/charts';
import { DateRange } from '../components/DateRange';
import { ErrorNote, Filters, PageHeader, SearchInput, Section, Stat, StatGrid, Tabs } from '../components/ui';
import { num, pct } from '../lib/format';
import { useRange, useSearchState } from '../lib/searchState';
import type { ApplicationsPage } from '../lib/types';
import { useApi } from '../lib/useApi';

const STATUSES = [
  { value: '', label: 'All' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
  { value: 'waiting', label: 'Waiting for the seeker' },
  { value: 'working', label: 'In progress' },
  { value: 'closed', label: 'Closed or skipped' },
];
const ENGINES = [
  { value: '', label: 'Both' },
  { value: 'extension', label: 'Extension' },
  { value: 'server', label: 'Server' },
];

/** Every application across seekers: how many went through, and why the others did not. */
export default function Applications() {
  const [s, set] = useSearchState({ status: '', engine: '', reason: '', q: '', page: '1' });
  const { from, to, setRange } = useRange();
  const page = Number(s.page) || 1;
  const { data, error, loading, reload } = useApi<ApplicationsPage>('/admin/applications', { status: s.status, engine: s.engine, reason: s.reason, q: s.q, from, to, page });
  const t = data?.totals;
  // finished one way or the other: what the success rate is measured on
  const ended = t ? t.sent + t.failed : 0;

  return (
    <>
      <PageHeader
        title="Applications"
        description="Every application Plato handled, by the extension or from the server: where it stands and why it stopped."
        actions={<DateRange from={from} to={to} onChange={setRange} />}
      />
      <StatGrid guide="applications-stats">
        <Stat label="Sent" value={num(t?.sent)} hint={ended ? `${pct(t!.sent / ended)} of those that ended` : 'None ended yet'} />
        <Stat label="Failed" value={num(t?.failed)} tone={t?.failed ? 'warning' : undefined} hint="Plato could not send them" />
        <Stat label="Waiting for the seeker" value={num(t?.waiting)} hint="An answer, a check or tokens" />
        <Stat label="In progress" value={num(t?.working)} hint={`${num(t?.closed)} closed or skipped`} />
      </StatGrid>
      {!!data?.reasons.length && (
        <div className="mt-4">
          <Section title="Why they failed" guide="applications-reasons">
            <BarList format={num} items={data.reasons.map((r) => ({ key: r.reason, label: <button type="button" className={`truncate hover:text-primary hover:underline ${s.reason === r.reason ? 'font-semibold text-primary' : ''}`} onClick={() => set({ status: 'failed', reason: s.reason === r.reason ? '' : r.reason })}>{reasonLabel(r.reason)}</button>, value: r.count }))} />
          </Section>
        </div>
      )}
      <div className="mt-4">
        <Section
          guide="applications-list"
          actions={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Tabs compact guide="applications-status" label="Status" value={s.status} onChange={(status) => set({ status, reason: '' })} items={STATUSES} />
              <Filters guide="applications-filters" active={(s.engine ? 1 : 0) + (s.q ? 1 : 0)}>
                <Tabs compact label="Sent by" value={s.engine} onChange={(engine) => set({ engine })} items={ENGINES} />
                <SearchInput value={s.q} onChange={(q) => set({ q })} placeholder="Search seeker email or name" />
              </Filters>
            </div>
          }
        >
          <ErrorNote error={error} onRetry={reload} />
          <ApplicationsTable data={data} loading={loading} page={page} onPage={(p) => set({ page: String(p) })} />
        </Section>
      </div>
    </>
  );
}
