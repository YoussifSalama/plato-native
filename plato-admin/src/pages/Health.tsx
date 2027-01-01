import { DataTable } from '../components/DataTable';
import { UpdatedAgo } from '../components/UpdatedAgo';
import { ErrorNote, Grid2, KeyValues, PageHeader, PageSkeleton, Section, Stat, StatGrid, StatusChip } from '../components/ui';
import { ago, duration, num, pct } from '../lib/format';
import type { HealthIntegration, HealthJob, SystemHealth } from '../lib/types';
import { useApi } from '../lib/useApi';

const REFRESH_MS = 60_000;

const JOB: Record<HealthJob['state'], ['success' | 'warning' | 'danger' | 'neutral' | 'primary', string]> = {
  ok: ['success', 'OK'],
  running: ['primary', 'Running'],
  waiting: ['neutral', 'First run soon'],
  failing: ['danger', 'Failing'],
  late: ['danger', 'Stopped'],
  off: ['neutral', 'Off'],
};
const INTEGRATION: Record<HealthIntegration['state'], ['success' | 'warning' | 'danger' | 'neutral', string]> = {
  ok: ['success', 'OK'],
  warning: ['warning', 'Check'],
  down: ['danger', 'Down'],
  off: ['neutral', 'Off'],
};
const ORDER: HealthIntegration['state'][] = ['down', 'warning', 'ok', 'off'];

const since = (at: string | null | undefined) => (at ? ago(Date.now() - new Date(at).getTime()) : '—');
const every = (sec: number | null) => (!sec ? '—' : sec < 60 ? `${sec} s` : sec < 3600 ? `${Math.round(sec / 60)} min` : `${Math.round(sec / 3600)} h`);

const Name = ({ name, what }: { name: string; what: string }) => (
  <span className="block min-w-0">
    <span className="font-medium">{name}</span>
    <span className="block text-xs text-text-tertiary">{what}</span>
  </span>
);

/** Background jobs, the services Plato depends on, the queues and the server. Free checks only. */
export default function Health() {
  const { data: d, error, loading, reload, updatedAt } = useApi<SystemHealth>('/admin/health', undefined, { refreshMs: REFRESH_MS });
  const jobsOn = d?.jobs.filter((j) => j.state !== 'off') ?? [];
  const badJobs = jobsOn.filter((j) => j.state === 'failing' || j.state === 'late').length;
  const inUse = d?.integrations.filter((i) => i.state !== 'off') ?? [];
  const down = inUse.filter((i) => i.state === 'down').length;
  const check = inUse.filter((i) => i.state === 'warning').length;
  const q = d?.queues;
  const disk = d?.server.diskUsed;

  return (
    <>
      <PageHeader
        title="System health"
        description="Background jobs, the services Plato depends on, and the work waiting right now."
        actions={<UpdatedAgo at={updatedAt} loading={loading} onRefresh={reload} every={REFRESH_MS} />}
      />
      <ErrorNote error={error} onRetry={reload} />
      {!d && loading ? (
        <PageSkeleton />
      ) : (
        d &&
        q && (
          <>
            <StatGrid guide="health-stats">
              <Stat
                label="Background jobs"
                value={`${jobsOn.length - badJobs} of ${jobsOn.length}`}
                tone={badJobs ? 'danger' : 'success'}
                hint={badJobs ? `${badJobs} to look at` : 'All running'}
              />
              <Stat
                label="Integrations"
                value={`${inUse.length - down - check} of ${inUse.length}`}
                tone={down ? 'danger' : check ? 'warning' : 'success'}
                hint={down || check ? [down && `${down} down`, check && `${check} to check`].filter(Boolean).join(', ') : 'All answering'}
              />
              <Stat label="Applications waiting" value={num(q.applications.waiting)} hint={q.applications.oldestAt ? `Oldest: ${since(q.applications.oldestAt)}` : 'Queue is empty'} />
              <Stat
                label="Disk used"
                value={pct(disk)}
                tone={disk && disk > 0.9 ? 'danger' : disk && disk > 0.8 ? 'warning' : undefined}
                hint={d.server.diskFreeGb === null ? undefined : `${num(d.server.diskFreeGb)} GB free`}
              />
            </StatGrid>
            <Grid2>
              <Section title="Integrations" guide="health-integrations" wide>
                <DataTable<HealthIntegration>
                  rows={[...d.integrations].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))}
                  rowKey={(r) => r.key}
                  columns={[
                    { key: 'n', header: 'Service', render: (r) => <Name name={r.label} what={r.what} /> },
                    { key: 's', header: 'State', render: (r) => <StatusChip tone={INTEGRATION[r.state][0]}>{INTEGRATION[r.state][1]}</StatusChip> },
                    { key: 'd', header: 'Details', render: (r) => <span className="break-words">{r.note}</span> },
                    { key: 'ms', header: 'Answer time', align: 'right', hideOnMobile: true, render: (r) => (typeof r.ms === 'number' ? `${num(r.ms)} ms` : '—') },
                    { key: 'l', header: 'Last used', align: 'right', hideOnMobile: true, render: (r) => since(r.lastAt) },
                  ]}
                />
                <p className="mt-2 text-xs text-text-tertiary">
                  Checked once a minute with free, read-only calls. Fantastic Jobs is read from our own runs, because every call to it counts on the plan.
                </p>
              </Section>
              <Section title="Background jobs" guide="health-jobs" wide>
                <DataTable<HealthJob>
                  rows={d.jobs}
                  rowKey={(r) => r.key}
                  columns={[
                    { key: 'n', header: 'Job', render: (r) => <Name name={r.label} what={r.what} /> },
                    {
                      key: 's',
                      header: 'State',
                      render: (r) => (
                        <>
                          <StatusChip tone={JOB[r.state][0]}>{JOB[r.state][1]}</StatusChip>
                          {r.note && <span className="mt-1 block text-xs break-words text-text-secondary">{r.note}</span>}
                          {r.fails > 1 && <span className="block text-xs text-text-tertiary">{num(r.fails)} times in a row</span>}
                        </>
                      ),
                    },
                    { key: 'l', header: 'Last run', align: 'right', render: (r) => since(r.lastRunAt) },
                    { key: 'e', header: 'Every', align: 'right', hideOnMobile: true, render: (r) => every(r.everySec) },
                    { key: 't', header: 'Took', align: 'right', hideOnMobile: true, render: (r) => duration(r.tookSec) },
                  ]}
                />
              </Section>
              <Section title="Work right now" guide="health-queues">
                <KeyValues
                  rows={[
                    ['Applications waiting for the server', num(q.applications.waiting)],
                    ['Applications being sent', num(q.applications.sending)],
                    ['Extension jobs being filled', num(q.extension.working)],
                    ['Searches running', num(q.searches.running)],
                    ['Searches stuck over 15 min', q.searches.stuck ? <StatusChip tone="danger">{num(q.searches.stuck)}</StatusChip> : '0'],
                  ]}
                />
              </Section>
              <Section title="Server" guide="health-server">
                <KeyValues
                  rows={[
                    ['Running since last start', duration(d.server.upSec)],
                    ['API memory', `${num(d.server.memoryMb)} MB`],
                    ['Disk free', d.server.diskFreeGb === null ? '—' : `${num(d.server.diskFreeGb)} GB`],
                  ]}
                />
              </Section>
            </Grid2>
          </>
        )
      )}
    </>
  );
}
