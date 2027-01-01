import { DayChart } from '../components/charts';
import { DataTable } from '../components/DataTable';
import { UpdatedAgo } from '../components/UpdatedAgo';
import { Empty, ErrorNote, Grid2, KeyValues, PageHeader, PageSkeleton, Section, Stat, StatGrid, StatusChip } from '../components/ui';
import { date, dateTime, money, num } from '../lib/format';
import type { IngestFeed, IngestRun, IngestRunStatus, IngestStatus, ProviderUsage } from '../lib/types';
import { useApi } from '../lib/useApi';

// Reads GET /admin/ingest/status only: it reads our database and never calls Fantastic.
// GET /admin/ingest/preview calls the paid Fantastic API, so this page never opens it.

const COUNTRY: Record<string, string> = { egypt: 'Egypt', 'saudi-arabia': 'Saudi Arabia', 'united-arab-emirates': 'UAE' };
const country = (pull: string) => COUNTRY[pull] ?? pull.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const FEED: Record<IngestFeed, string> = { ATS: 'Company sites', JB: 'LinkedIn' };
const feed = (f: string) => FEED[f as IngestFeed] ?? f;
const KIND: Record<IngestRun['kind'], string> = { BACKFILL: 'Backfill', NIGHTLY: 'Nightly', EXPIRED: 'Expired check', MODIFIED: 'Changes check' };

const TONE: Record<IngestRunStatus | 'NOT_STARTED', 'success' | 'warning' | 'danger' | 'neutral' | 'primary'> = {
  DONE: 'success',
  RUNNING: 'primary',
  CAPPED: 'warning',
  FAILED: 'danger',
  NOT_STARTED: 'neutral',
};
const STATUS: Record<IngestRunStatus | 'NOT_STARTED', string> = {
  DONE: 'Done',
  RUNNING: 'Running',
  CAPPED: 'Stopped at the cap',
  FAILED: 'Failed',
  NOT_STARTED: 'Not started',
};
const Status = ({ s }: { s: IngestRunStatus | 'NOT_STARTED' }) => <StatusChip tone={TONE[s]}>{STATUS[s]}</StatusChip>;
// stopping at the budget is the plan working, not an error
const noteTone = (r: IngestRun) => (r.status === 'FAILED' ? 'text-destructive' : 'text-text-secondary');
const MODE: Record<IngestStatus['mode'], string> = { on: 'On (runs every night)', manual: 'Manual (runs only when started)', off: 'Off' };

const ofLimit = (left: number | null, limit: number | null) => (left === null ? '—' : limit === null ? num(left) : `${num(left)} of ${num(limit)}`);

export default function Fantastic() {
  const { data, error, loading, reload, updatedAt } = useApi<IngestStatus>('/admin/ingest/status');
  // The daily ingest rows (discovery.ingest, provider fantastic) since the cycle began. Older servers
  // answer 400 for this provider; the page then shows "—" for it and carries on.
  const value = useApi<ProviderUsage>(data ? '/admin/usage/providers/fantastic' : null, data ? { from: data.cycle.start } : undefined);

  const b = data?.budget;
  const leftTone = !b ? undefined : b.left <= 0 ? 'danger' : b.left < b.monthlyCap * 0.1 ? 'warning' : undefined;
  const u = data?.usage;
  const nightsLeft = data ? Math.max(0, Math.ceil((new Date(data.cycle.end).getTime() - Date.now()) / 86_400_000)) : 0;

  return (
    <>
      <PageHeader
        title="Fantastic Jobs"
        description="Where Plato's jobs come from: the monthly plan, what is left of it, and every pull."
        actions={
          <UpdatedAgo
            at={updatedAt}
            loading={loading || value.loading}
            onRefresh={() => {
              reload();
              value.reload();
            }}
          />
        }
      />
      <ErrorNote error={error} onRetry={reload} />
      {!data && loading ? (
        <PageSkeleton />
      ) : data && b ? (
        <>
          <StatGrid guide="fantastic-stats">
            <Stat
              guide="fantastic-subscription"
              label="Subscription"
              value={typeof data.subscriptionUsd === 'number' ? money(data.subscriptionUsd) : '—'}
              hint="Fixed, this month"
            />
            <Stat label="Jobs left this cycle" value={num(b.left)} tone={leftTone} hint={`Of a ${num(b.monthlyCap)} cap`} />
            <Stat label="Pulled this cycle" value={num(b.fetchedThisCycle)} hint={`${num(b.perNight)} a night this week · ${num(nightsLeft)} nights left`} />
            <Stat
              guide="fantastic-value"
              label="Value of jobs pulled"
              value={money(value.data?.fantastic?.jobsPulledValueUsd)}
              hint="Inside the plan, not extra"
            />
          </StatGrid>
          <Grid2>
            <Section title="Fantastic's own counter" guide="fantastic-counter">
              {u ? (
                <KeyValues
                  rows={[
                    ['Jobs left', ofLimit(u.jobsRemaining, u.jobsLimit)],
                    ['Requests left', ofLimit(u.requestsRemaining, u.requestsLimit)],
                    ['Next billing', date(u.nextBillingDate)],
                    ['Read at', dateTime(u.at)],
                  ]}
                />
              ) : (
                <Empty>No answer from Fantastic stored yet, so its counter is empty.</Empty>
              )}
            </Section>
            <Section title="Cycle and engine" guide="fantastic-cycle">
              <KeyValues
                rows={[
                  ['Cycle', `${date(data.cycle.start)} – ${date(data.cycle.end)}`],
                  ['Monthly cap', `${num(b.monthlyCap)} jobs`],
                  ['Safety margin', `${num(b.safetyMargin)} jobs kept back`],
                  ['Engine', MODE[data.mode] ?? data.mode],
                  ['Now', data.running || data.locked ? <StatusChip tone="primary">Pulling</StatusChip> : 'Idle'],
                ]}
              />
            </Section>
            <Section title="Value of jobs pulled, per day" guide="fantastic-per-day" wide>
              {value.data ? (
                <DayChart data={value.data.byDay} x="day" y="costUsd" name="Value pulled" />
              ) : (
                <Empty>{value.loading ? 'Loading…' : 'Not available from this server yet.'}</Empty>
              )}
              <p className="mt-2 text-xs text-text-tertiary">
                Each job pulled at the plan's price per job. The subscription is the bill; this only shows how much of it was used.
              </p>
            </Section>
            <Section title="Open jobs per feed" guide="fantastic-jobs">
              <DataTable
                rows={data.jobs}
                rowKey={(r) => r.feed}
                empty="No jobs stored yet."
                columns={[
                  { key: 'feed', header: 'Feed', render: (r) => <span className="font-medium">{feed(r.feed)}</span> },
                  { key: 'open', header: 'Open', align: 'right', render: (r) => num(r.open) },
                  { key: 'expired', header: 'Expired', align: 'right', render: (r) => num(r.expired) },
                ]}
              />
            </Section>
            <Section title="Backfills per country" guide="fantastic-backfills">
              <DataTable
                rows={data.backfills}
                rowKey={(r) => `${r.pull}:${r.feed}`}
                empty="No country is set to backfill."
                columns={[
                  {
                    key: 'pull',
                    header: 'Country',
                    render: (r) => (
                      <span>
                        <span className="font-medium">{country(r.pull)}</span>
                        <span className="block text-xs text-text-tertiary">{feed(r.feed)}</span>
                      </span>
                    ),
                  },
                  { key: 'state', header: 'State', render: (r) => <Status s={r.state} /> },
                  { key: 'last', header: 'Last run', align: 'right', hideOnMobile: true, render: (r) => dateTime(r.lastRunAt) },
                ]}
              />
            </Section>
            <Section title="Last 30 pulls" guide="fantastic-runs" wide>
              <DataTable<IngestRun>
                rows={data.runs}
                rowKey={(r) => r.id}
                empty="No pulls yet."
                columns={[
                  { key: 'at', header: 'Started', hideOnMobile: true, render: (r) => dateTime(r.started_at) },
                  { key: 'kind', header: 'Kind', render: (r) => KIND[r.kind] ?? r.kind },
                  {
                    key: 'country',
                    header: 'Country',
                    render: (r) => (
                      <span>
                        {country(r.pull)}
                        <span className="block text-xs text-text-tertiary">{feed(r.feed)}</span>
                      </span>
                    ),
                  },
                  { key: 'status', header: 'Status', render: (r) => <Status s={r.status} /> },
                  { key: 'new', header: 'New', align: 'right', render: (r) => num(r.created) },
                  { key: 'updated', header: 'Updated', align: 'right', hideOnMobile: true, render: (r) => num(r.updated) },
                  {
                    key: 'error',
                    header: 'Note',
                    hideOnMobile: true,
                    render: (r) =>
                      r.error ? (
                        <span className={`block max-w-xs truncate ${noteTone(r)}`} title={r.error}>
                          {r.error}
                        </span>
                      ) : (
                        <span className="text-text-tertiary">—</span>
                      ),
                  },
                ]}
                renderCard={(r) => (
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {KIND[r.kind] ?? r.kind} · {country(r.pull)}, {feed(r.feed)}
                      </span>
                      <span className="text-xs text-text-tertiary">
                        {dateTime(r.started_at)} · {num(r.created)} new, {num(r.updated)} updated
                      </span>
                      {r.error && <span className={`block truncate text-xs ${noteTone(r)}`}>{r.error}</span>}
                    </span>
                    <Status s={r.status} />
                  </span>
                )}
              />
            </Section>
          </Grid2>
        </>
      ) : null}
    </>
  );
}
