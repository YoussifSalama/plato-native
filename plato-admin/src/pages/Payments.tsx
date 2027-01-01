import { Link } from 'react-router';
import { Info } from 'lucide-react';
import { DataTable } from '../components/DataTable';
import { DateRange } from '../components/DateRange';
import { ExportButton } from '../components/ExportButton';
import { ErrorNote, Filters, PageHeader, SearchInput, Section, Stat, StatGrid, StatusChip, Tabs } from '../components/ui';
import { date, dateTime, money, num } from '../lib/format';
import { useRange, useSearchState } from '../lib/searchState';
import { periodOf } from '../lib/periods';
import type { PaymentRow, PaymentsMode, PaymentsPage } from '../lib/types';
import { useApi } from '../lib/useApi';

const STATUSES = [
  { value: '', label: 'All' },
  { value: 'review', label: 'To review' },
  { value: 'applied', label: 'Paid' },
  { value: 'refunded', label: 'Refunded' },
];
const KINDS = [
  { value: '', label: 'Both' },
  { value: 'plan', label: 'Plans' },
  { value: 'topup', label: 'Top-ups' },
];
const STATUS: Record<string, ['success' | 'warning' | 'neutral', string]> = {
  applied: ['success', 'Paid'],
  review: ['warning', 'To review'],
  refunded: ['neutral', 'Refunded'],
};
const MODE: Record<Exclude<PaymentsMode, 'live'>, string> = {
  off: 'Payments are switched off: “Upgrade” sends a request to the team, and nobody can pay by card yet.',
  test: 'Stripe is on its test key: these are test payments, not real money.',
};

const Status = ({ s }: { s: string }) => {
  const [tone, label] = STATUS[s] ?? (['neutral', s] as const);
  return <StatusChip tone={tone}>{label}</StatusChip>;
};
const Who = ({ r }: { r: { userId: string | null; email: string | null } }) =>
  r.userId && r.email ? (
    <Link to={`/users/${r.userId}`} className="block max-w-[240px] truncate font-medium text-primary hover:underline">
      {r.email}
    </Link>
  ) : (
    <span className="text-text-tertiary">Deleted account</span>
  );
const what = (r: PaymentRow) =>
  `${r.kind === 'topup' ? 'Top-up' : 'Plan'} ${r.key ?? ''}${r.every && r.every !== 'month' ? `, ${periodOf(r.every).label.toLowerCase()}` : ''}`.trim();
const paid = (r: PaymentRow) => (r.currency === 'usd' ? money(r.amount) : `${r.amount} ${r.currency.toUpperCase()}`);

/** The money Stripe reported. Read only: refunds and cancellations are made in Stripe and arrive here by themselves. */
export default function Payments() {
  const [s, set] = useSearchState({ status: '', kind: '', q: '', page: '1' });
  const { from, to, setRange } = useRange();
  const page = Number(s.page) || 1;
  const filters = { status: s.status, kind: s.kind, q: s.q, from, to };
  const { data: d, error, loading, reload } = useApi<PaymentsPage>('/admin/payments', { ...filters, page });

  return (
    <>
      <PageHeader
        title="Payments"
        description="Money received through Stripe: plans and top-ups. Refund or cancel in Stripe; it shows here by itself."
        actions={<DateRange from={from} to={to} onChange={setRange} />}
      />
      {d && d.mode !== 'live' && (
        <p className="mb-4 flex items-start gap-2 text-sm text-text-secondary">
          <Info className="mt-0.5 size-4 shrink-0 text-warning" /> {MODE[d.mode]}
        </p>
      )}
      <StatGrid guide="payments-stats">
        <Stat label="Received" value={money(d?.totals.netUsd)} hint={d && `${num(d.totals.payments)} payments · ${money(d.totals.refundedUsd)} refunded`} />
        <Stat label="Active subscriptions" value={num(d?.subscriptions.active)} hint={d && `${num(d.subscriptions.ending)} end at the period’s end`} />
        <Stat label="Card failing" value={num(d?.subscriptions.failing)} tone={d?.subscriptions.failing ? 'warning' : undefined} hint="Stripe keeps trying" />
        <Stat label="To review" value={num(d?.review)} tone={d?.review ? 'warning' : undefined} hint="Paid, tokens not given yet" />
      </StatGrid>
      {!!d?.requests.length && (
        <div className="mt-4">
          <Section title="Waiting for the team" guide="payments-requests">
            <DataTable<PaymentsPage['requests'][number]>
              rows={d.requests}
              rowKey={(r) => r.id}
              columns={[
                { key: 'who', header: 'Seeker', render: (r) => <Who r={r} /> },
                { key: 'what', header: 'Asked for', render: (r) => `${r.label}${r.every ? `, ${periodOf(r.every).label.toLowerCase()}` : ''}` },
                { key: 'price', header: 'Price', align: 'right', render: (r) => money(r.priceUsd) },
                { key: 'at', header: 'When', align: 'right', hideOnMobile: true, render: (r) => dateTime(r.at) },
              ]}
            />
            <p className="mt-2 text-xs text-text-tertiary">Give the plan or the pack from the seeker’s page, under Tokens.</p>
          </Section>
        </div>
      )}
      <div className="mt-4">
        <Section
          guide="payments-list"
          actions={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Tabs compact guide="payments-status" label="Status" value={s.status} onChange={(status) => set({ status })} items={STATUSES} />
              <div className="flex flex-wrap items-center gap-2">
                <Filters guide="payments-filters" active={(s.kind ? 1 : 0) + (s.q ? 1 : 0)}>
                  <Tabs compact label="Kind" value={s.kind} onChange={(kind) => set({ kind })} items={KINDS} />
                  <SearchInput value={s.q} onChange={(q) => set({ q })} placeholder="Search seeker email or name" />
                </Filters>
                <ExportButton<PaymentRow>
                  name="payments"
                  path="/admin/payments"
                  query={filters}
                  columns={[
                    ['When', (r) => r.at],
                    ['Seeker', (r) => r.email],
                    ['Kind', (r) => r.kind],
                    ['Item', (r) => r.key],
                    ['Paid for', (r) => r.every ?? ''],
                    ['Amount', (r) => r.amount],
                    ['Refunded', (r) => r.refunded],
                    ['Currency', (r) => r.currency],
                    ['Tokens', (r) => r.tokens],
                    ['Status', (r) => r.status],
                  ]}
                />
              </div>
            </div>
          }
        >
          <ErrorNote error={error} onRetry={reload} />
          <DataTable<PaymentRow>
            rows={d?.items}
            total={d?.total}
            page={page}
            onPage={(p) => set({ page: String(p) })}
            loading={loading}
            rowKey={(r) => r.id}
            empty={s.status === 'review' ? 'Nothing to review.' : 'No payments in this range.'}
            renderCard={(r) => (
              <span className="flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <Who r={r} />
                  <span className="block text-xs text-text-tertiary">
                    {what(r)} · {dateTime(r.at)}
                  </span>
                  <Status s={r.status} />
                </span>
                <b className="shrink-0 tabular-nums">{paid(r)}</b>
              </span>
            )}
            columns={[
              { key: 'at', header: 'When', render: (r) => <span className="whitespace-nowrap">{dateTime(r.at)}</span> },
              { key: 'who', header: 'Seeker', render: (r) => <Who r={r} /> },
              {
                key: 'what',
                header: 'For',
                render: (r) => (
                  <span>
                    {what(r)}
                    {r.periodEnd && <span className="block text-xs text-text-tertiary">until {date(r.periodEnd)}</span>}
                  </span>
                ),
              },
              { key: 'tokens', header: 'Tokens', align: 'right', render: (r) => num(r.tokens) },
              {
                key: 'amount',
                header: 'Paid',
                align: 'right',
                render: (r) => (
                  <span>
                    <b>{paid(r)}</b>
                    {r.refunded > 0 && <span className="block text-xs text-text-tertiary">{num(r.refunded)} refunded</span>}
                  </span>
                ),
              },
              { key: 'status', header: 'Status', render: (r) => <Status s={r.status} /> },
            ]}
          />
        </Section>
      </div>
    </>
  );
}
