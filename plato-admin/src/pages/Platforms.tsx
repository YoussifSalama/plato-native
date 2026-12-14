import { useState } from 'react';
import { History } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '../components/DataTable';
import { Dialog } from '../components/Dialog';
import { Input } from '../components/ui/input';
import { Switch } from '../components/ui/switch';
import { ErrorNote, Loading, PageHeader, Section, Spinner } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, num } from '../lib/format';
import type { SearchPlatform as Platform, PlatformsResponse } from '../lib/types';
import { useApi } from '../lib/useApi';

type Edit = { kind: 'switch'; p: Platform; enabled: boolean } | { kind: 'history'; p: Platform };
const FORM = 'platform-form';

export default function Platforms() {
  const { me } = useAuth();
  const isSuper = !!me?.isSuper;
  const data = useApi<PlatformsResponse>('/admin/platforms');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [countries, setCountries] = useState('');

  const open = (e: Edit) => {
    setEdit(e);
    setReason('');
    setCountries(e.p.offCountries.join(', '));
  };

  const send = async (body: object) => {
    if (!edit) return;
    setBusy(true);
    try {
      await api(`/admin/platforms/${edit.p.key}/switch`, { method: 'PATCH', body: { ...body, reason } });
      toast.success('Saved. The next search uses it.');
      setEdit(null);
      data.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit || edit.kind === 'history') return;
    const offCountries = countries
      .split(/[\s,]+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);
    void send({ enabled: edit.enabled, offCountries });
  };

  const items = data.data?.items;

  return (
    <>
      <PageHeader
        title="Platforms"
        description="Searches read Plato's own job index. The outside platforms below run only when outside sources are on; a change applies to the next search."
      />
      <ErrorNote error={data.error} onRetry={data.reload} />
      {data.data?.index && (
        <Section wide>
          <p className="text-sm">
            <span className="font-medium">Job index:</span> {num(data.data.index.open.ATS)} open jobs from company career sites,{' '}
            {num(data.data.index.open.JB)} from LinkedIn
            {data.data.index.found30d ? ` · gave ${num(data.data.index.found30d.jobs)} jobs to ${num(data.data.index.found30d.searches)} searches in 30 days` : ''}.
          </p>
          {data.data.outsideSourcesOn === false && (
            <p className="mt-1 text-sm text-text-secondary">
              Outside sources are off (SEARCH_OUTSIDE_SOURCES), so no platform below is called, whatever its switch says.
            </p>
          )}
        </Section>
      )}
      {!items && data.loading ? (
        <Loading />
      ) : (
        <Section wide guide="platforms-table">
          <DataTable<Platform>
            rows={items}
            rowKey={(p) => p.key}
            guideRow="platform-row"
            columns={[
              {
                key: 'label',
                header: 'Platform',
                render: (p) => (
                  <span>
                    <span className="font-medium">{p.label}</span>
                    {p.offCountries.length > 0 && (
                      <span className="block text-xs text-text-tertiary">Off in {p.offCountries.join(', ')}</span>
                    )}
                  </span>
                ),
              },
              {
                key: 'on',
                header: 'On',
                guide: 'col-on',
                render: (p) => (
                  <Switch
                    checked={p.enabled}
                    disabled={!isSuper}
                    aria-label={`${p.label} on`}
                    onCheckedChange={(v) => open({ kind: 'switch', p, enabled: v })}
                  />
                ),
              },
              {
                key: 'fit',
                header: 'Jobs found → kept → shortlisted',
                guide: 'col-fit',
                align: 'right',
                hideOnMobile: true,
                render: (p) =>
                  `${num(p.found30d?.jobs ?? 0)} → ${num(p.fit30d?.matched ?? 0)} → ${num(p.fit30d?.shortlisted ?? 0)}`,
              },
              {
                key: 'actions',
                header: '',
                align: 'right',
                render: (p) => (
                  <div className="flex justify-end gap-1">
                    {p.history.length > 0 && (
                      <button type="button" data-guide="price-history" className="btn-ghost h-8 px-2" onClick={() => open({ kind: 'history', p })} aria-label={`${p.label} changes`}>
                        <History className="size-4" />
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
          />
          <p className="mt-3 text-xs text-text-tertiary">Only the super admin can switch platforms.</p>
        </Section>
      )}
      <Dialog
        open={!!edit}
        onClose={() => setEdit(null)}
        title={
          !edit
            ? ''
            : edit.kind === 'switch'
              ? `${edit.enabled ? 'Switch on' : 'Switch off'} ${edit.p.label}?`
              : `${edit.p.label}: changes`
        }
        footer={
          edit?.kind === 'history' ? (
            <button type="button" className="btn-outline" onClick={() => setEdit(null)}>
              Close
            </button>
          ) : (
            <>
              <button type="button" className="btn-outline" onClick={() => setEdit(null)}>
                Cancel
              </button>
              <button type="submit" form={FORM} className="btn-primary" disabled={busy || reason.trim().length < 3}>
                {busy && <Spinner className="text-white" />} Save
              </button>
            </>
          )
        }
      >
        {edit?.kind === 'history' ? (
          <ul className="flex flex-col gap-3 text-sm">
            {edit.p.history.map((h) => (
              <li key={h.at}>
                <span className="font-medium">{dateTime(h.at)}</span> · {h.by}
                <span className="block text-text-secondary">{h.reason}</span>
                <span className="block text-xs text-text-tertiary">
                  {h.before.enabled ? 'on' : 'off'} → {h.after.enabled ? 'on' : 'off'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          edit && (
            <form id={FORM} onSubmit={submit} className="flex flex-col gap-4">
              <p className="text-sm text-text-secondary">
                {edit.enabled
                  ? 'Searches call it again from the next one, while outside sources are on.'
                  : 'No search calls it from the next one. A call already running finishes.'}
              </p>
              {edit.enabled && (
                <label>
                  <span className="label">Still off in these countries (optional, e.g. EG, AE)</span>
                  <Input value={countries} onChange={(e) => setCountries(e.target.value)} placeholder="EG" />
                </label>
              )}
              <label>
                <span className="label">Reason (kept in the audit log)</span>
                <Input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" />
              </label>
            </form>
          )
        )}
      </Dialog>
    </>
  );
}
