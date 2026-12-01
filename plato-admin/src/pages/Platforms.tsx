import { useState } from 'react';
import { History, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '../components/DataTable';
import { Dialog } from '../components/Dialog';
import { Input } from '../components/ui/input';
import { Switch } from '../components/ui/switch';
import { ErrorNote, Loading, PageHeader, Section, Spinner, StatusChip } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, money, num } from '../lib/format';
import type { SearchPlatform as Platform, PlatformsResponse } from '../lib/types';
import { useApi } from '../lib/useApi';

// Prices run to fractions of a cent ($0.00005 a start): up to 6 decimals.
const usd = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `$${Number(n.toFixed(6)).toString()}`;
const priceText = (p: { perRun: number; perResult: number } | null) =>
  p ? `${usd(p.perRun)} a run + ${usd(p.perResult)} a job` : '—';

type Edit =
  | { kind: 'switch'; p: Platform; enabled: boolean }
  | { kind: 'price'; p: Platform }
  | { kind: 'history'; p: Platform };
const FORM = 'platform-form';

export default function Platforms() {
  const { me } = useAuth();
  const isSuper = !!me?.isSuper;
  const data = useApi<PlatformsResponse>('/admin/platforms');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [countries, setCountries] = useState('');
  const [perRun, setPerRun] = useState('');
  const [perResult, setPerResult] = useState('');

  const open = (e: Edit) => {
    setEdit(e);
    setReason('');
    setCountries(e.p.offCountries.join(', '));
    setPerRun(String(e.p.price?.perRun ?? ''));
    setPerResult(String(e.p.price?.perResult ?? ''));
  };

  const send = async (body: object, path: 'switch' | 'price') => {
    if (!edit) return;
    setBusy(true);
    try {
      await api(`/admin/platforms/${edit.p.key}/${path}`, { method: 'PATCH', body: { ...body, reason } });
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
    if (edit.kind === 'switch') {
      const offCountries = countries
        .split(/[\s,]+/)
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      void send({ enabled: edit.enabled, offCountries }, 'switch');
    } else void send({ perRun: Number(perRun), perResult: Number(perResult) }, 'price');
  };

  const items = data.data?.items;
  const changed = items?.filter((p) => p.apifyChanged) ?? [];

  return (
    <>
      <PageHeader
        title="Platforms"
        description="Every platform a job search can call, what one run costs a seeker, and what it billed and found in the last 30 days. A change applies to the next search."
      />
      <ErrorNote error={data.error} onRetry={data.reload} />
      {changed.length > 0 && (
        <div data-guide="price-changed" className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
          Apify changed its price for {changed.map((p) => p.label).join(', ')}. Seekers still pay the price you approved
          until you approve the new one.
        </div>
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
                    <span className="font-medium">{p.label}</span>{' '}
                    <StatusChip tone={p.paid ? 'primary' : 'neutral'}>{p.paid ? 'Apify' : 'Free'}</StatusChip>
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
                key: 'price',
                header: 'Our price',
                guide: 'col-our-price',
                hideOnMobile: true,
                render: (p) => (p.paid ? priceText(p.price) : '$0'),
              },
              {
                key: 'apify',
                header: `Apify now (${data.data?.tier ?? ''})`,
                guide: 'col-apify-now',
                hideOnMobile: true,
                render: (p) =>
                  !p.paid ? (
                    '—'
                  ) : p.apify ? (
                    <span className={p.apifyChanged ? 'font-medium text-destructive' : ''}>
                      {priceText(p.apify)}
                      {p.apifyChanged && <span className="block text-xs">Changed since approved</span>}
                    </span>
                  ) : (
                    <span className="text-text-tertiary">Not read yet</span>
                  ),
              },
              {
                key: 'billed',
                header: 'Billed, 30 days',
                guide: 'col-billed',
                align: 'right',
                hideOnMobile: true,
                render: (p) =>
                  p.billed30d ? (
                    <span>
                      {money(p.billed30d.usd)} · {num(p.billed30d.calls)} calls
                      <span className="block text-xs text-text-tertiary">
                        {money(p.billed30d.perCall)} a call
                        {p.billed30d.per1000Jobs !== null && ` · ${money(p.billed30d.per1000Jobs)} / 1,000 jobs`}
                      </span>
                    </span>
                  ) : (
                    '—'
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
                    {isSuper && p.paid && (
                      <button type="button" data-guide="price-edit" className="btn-ghost h-8 px-2" onClick={() => open({ kind: 'price', p })} aria-label={`Edit ${p.label} price`}>
                        <Pencil className="size-4" />
                      </button>
                    )}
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
          <p className="mt-3 text-xs text-text-tertiary">
            Billed = what Apify charged, read from its bill. "Apify now" is its list price for our plan, read once a day; a
            few platforms bill differently from their list (NoDesk counts its start fee 4 times, Google Jobs bills 2 search
            pages a run), so trust "Billed". Only the super admin can switch platforms or change prices.
          </p>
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
              : edit.kind === 'price'
                ? `${edit.p.label}: our price`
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
              {edit?.kind === 'price' && edit.p.apify && (
                <button
                  type="button"
                  className="btn-outline"
                  disabled={busy || reason.trim().length < 3}
                  onClick={() => void send({ useApify: true }, 'price')}
                >
                  Use Apify's price
                </button>
              )}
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
                  {(h.before.perResult !== h.after.perResult || h.before.perRun !== h.after.perRun) &&
                    ` · ${priceText(h.before.perRun === null ? null : { perRun: h.before.perRun, perResult: h.before.perResult ?? 0 })} → ${priceText(h.after.perRun === null ? null : { perRun: h.after.perRun, perResult: h.after.perResult ?? 0 })}`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          edit && (
            <form id={FORM} onSubmit={submit} className="flex flex-col gap-4">
              {edit.kind === 'switch' && (
                <>
                  <p className="text-sm text-text-secondary">
                    {edit.enabled
                      ? 'Searches call it again from the next one.'
                      : 'No search calls it from the next one. A call already running finishes.'}
                  </p>
                  {edit.enabled && (
                    <label>
                      <span className="label">Still off in these countries (optional, e.g. EG, AE)</span>
                      <Input value={countries} onChange={(e) => setCountries(e.target.value)} placeholder="EG" />
                    </label>
                  )}
                </>
              )}
              {edit.kind === 'price' && (
                <>
                  <p className="text-sm text-text-secondary">
                    What a seeker pays for one run, in USD (1,000 tokens = $1). Apify now: {priceText(edit.p.apify)}.
                    {edit.p.billed30d &&
                      ` Billed, 30 days: ${money(edit.p.billed30d.perCall)} a call${edit.p.billed30d.per1000Jobs !== null ? `, ${money(edit.p.billed30d.per1000Jobs)} per 1,000 jobs` : ''}.`}
                  </p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label>
                      <span className="label">Per run (USD)</span>
                      <Input required type="number" step="any" min="0" value={perRun} onChange={(e) => setPerRun(e.target.value)} />
                    </label>
                    <label>
                      <span className="label">Per job (USD)</span>
                      <Input required type="number" step="any" min="0" value={perResult} onChange={(e) => setPerResult(e.target.value)} />
                    </label>
                  </div>
                </>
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
