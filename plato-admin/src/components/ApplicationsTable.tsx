import { Link } from 'react-router';
import { dateTime } from '../lib/format';
import type { ApplicationRow, ApplicationsPage } from '../lib/types';
import { DataTable } from './DataTable';
import { StatusChip } from './ui';

const STATUS: Record<string, ['success' | 'warning' | 'danger' | 'neutral' | 'primary', string]> = {
  SUBMITTED: ['success', 'Sent'],
  FAILED: ['danger', 'Failed'],
  NEEDS_INPUT: ['warning', 'Waits for the seeker'],
  NEEDS_USER_VERIFICATION: ['warning', 'Waits for a human check'],
  QUEUED: ['neutral', 'In line'],
  IN_PROGRESS: ['primary', 'Sending'],
  EXTENSION_ACTIVE: ['primary', 'In the extension'],
  EXPIRED: ['neutral', 'Job closed'],
  SKIPPED: ['neutral', 'Skipped'],
};
const REASON: Record<string, string> = {
  human_check: 'The site asked for a human check',
  closed: 'The job is closed',
  site_error: 'The site failed or changed',
  not_submitted: 'The form was never sent',
  unsupported: 'The server cannot apply on this site',
  profile: 'The profile is missing something',
  tokens: 'Out of tokens',
  questions: 'Questions to answer',
  captcha: 'CAPTCHA',
  ready: 'Ready for the seeker to send',
  resume: 'The CV needs a look',
  unknown: 'No reason saved',
};
export const reasonLabel = (r: string) => REASON[r] ?? r.replace(/_/g, ' ');
export const statusLabel = (s: string) => STATUS[s]?.[1] ?? s;
export const ENGINE = { extension: 'Extension', server: 'Server' } as const;

const Status = ({ s }: { s: string }) => {
  const [tone, label] = STATUS[s] ?? (['neutral', s] as const);
  return <StatusChip tone={tone}>{label}</StatusChip>;
};

const Job = ({ r }: { r: ApplicationRow }) => (
  <span className="block min-w-0 sm:max-w-[280px]">
    {/^https?:\/\//i.test(r.url ?? '') ? (
      <a href={r.url!} target="_blank" rel="noreferrer" className="block truncate font-medium hover:text-primary hover:underline">
        {r.title}
      </a>
    ) : (
      <span className="block truncate font-medium">{r.title}</span>
    )}
    <span className="block truncate text-xs text-text-tertiary">{r.company}</span>
  </span>
);

const Why = ({ r }: { r: ApplicationRow }) =>
  r.reason || r.error ? (
    <span className="block text-xs text-text-secondary sm:max-w-[280px]">
      {r.reason && <span className="block">{reasonLabel(r.reason)}</span>}
      {r.error && (
        <span className="block truncate text-text-tertiary" title={r.error}>
          {r.error}
        </span>
      )}
    </span>
  ) : (
    <span className="text-text-tertiary">—</span>
  );

/** Applications, newest first: who, which job, where it stands and why it stopped. `who={false}` on a seeker's own page. */
export function ApplicationsTable({ data, loading, page, onPage, who = true }: { data: ApplicationsPage | null; loading: boolean; page: number; onPage: (p: number) => void; who?: boolean }) {
  const seeker = (r: ApplicationRow) => (
    <Link to={`/users/${r.userId}`} className="block max-w-[220px] truncate text-primary hover:underline">
      {r.email}
    </Link>
  );
  return (
    <DataTable<ApplicationRow>
      guideRow="application-row"
      rows={data?.items}
      total={data?.total}
      page={page}
      onPage={onPage}
      loading={loading}
      rowKey={(r) => r.id}
      empty="No applications match."
      renderCard={(r) => (
        <span className="flex items-start justify-between gap-3 text-sm">
          <span className="min-w-0">
            <Job r={r} />
            {who && seeker(r)}
            <span className="block text-xs text-text-tertiary">
              {ENGINE[r.engine]} · {dateTime(r.createdAt)}
            </span>
            {(r.reason || r.error) && <Why r={r} />}
          </span>
          <span className="shrink-0">
            <Status s={r.status} />
          </span>
        </span>
      )}
      columns={[
        { key: 'at', header: 'Started', render: (r) => <span className="whitespace-nowrap">{dateTime(r.createdAt)}</span> },
        ...(who ? [{ key: 'who', header: 'Seeker', render: seeker }] : []),
        { key: 'job', header: 'Job', render: (r) => <Job r={r} /> },
        { key: 'engine', header: 'Sent by', render: (r) => ENGINE[r.engine] },
        { key: 'status', header: 'Status', render: (r) => <Status s={r.status} /> },
        { key: 'why', header: 'Reason', render: (r) => <Why r={r} /> },
      ]}
    />
  );
}
