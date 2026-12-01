import { useState } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { DataTable } from '../components/DataTable';
import { DateRange } from '../components/DateRange';
import { Dialog } from '../components/Dialog';
import { ErrorNote, Loading, PageHeader, Section, Spinner, Stat, StatGrid, StatusChip, Tabs } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { money, num, pct, shortDay } from '../lib/format';
import { useRange } from '../lib/searchState';
import type { AiBillRow, AiBills as Data, AiBillUpload, AiProvider } from '../lib/types';
import { useApi } from '../lib/useApi';

const NAMES: Record<AiProvider, string> = { openai: 'OpenAI', anthropic: 'Claude (Anthropic)' };
const KEY_ENV: Record<AiProvider, string> = { openai: 'OPENAI_ADMIN_KEY', anthropic: 'ANTHROPIC_ADMIN_KEY' };
const tokens = (n?: number) => (n === undefined ? '—' : num(n));

/** "1,200 / 1,180": ours, then the bill's, so a wrong price per token shows next to the dollars. */
function Pair({ a, b }: { a: number; b?: number }) {
  const off = b !== undefined && a !== b;
  return (
    <span className={off ? 'text-warning-ink' : undefined}>
      {num(a)} / {tokens(b)}
    </span>
  );
}

function Diff({ r }: { r: AiBillRow }) {
  if (r.billUsd === null) return <span className="text-text-tertiary">Not billed yet</span>;
  const label = `${(r.diffUsd ?? 0) >= 0 ? '+' : ''}${money(r.diffUsd)} (${pct(r.diffPct)})`;
  return r.flagged ? <StatusChip tone="danger">{label}</StatusChip> : <span className="text-text-secondary">{label}</span>;
}

function UploadDialog({ provider, onClose, onSaved }: { provider: AiProvider; onClose: () => void; onSaved: () => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<AiBillUpload | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (save: boolean) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await api<AiBillUpload>('/admin/costs/bills/upload', { body: { provider, fileName: file.name, text: file.text, save } });
      if (save) {
        toast.success(`Saved ${num(r.totals.rows)} line(s) from ${file.name}`);
        onSaved();
      } else setPreview(r);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const pick = async (f: File | undefined) => {
    setPreview(null);
    setFile(f ? { name: f.name, text: await f.text() } : null);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Upload a ${NAMES[provider]} usage or billing export`}
      size="lg"
      footer={
        <>
          <button type="button" className="btn-outline" onClick={onClose}>
            Cancel
          </button>
          {preview ? (
            <button type="button" className="btn-primary" disabled={busy || !preview.rows.length} onClick={() => void send(true)}>
              {busy && <Spinner />} Save {num(preview.totals.rows)} line(s)
            </button>
          ) : (
            <button type="button" className="btn-primary" disabled={busy || !file} onClick={() => void send(false)}>
              {busy && <Spinner />} Read the file
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-text-secondary">
          CSV or JSON, as downloaded from the {NAMES[provider]} dashboard (usage or cost page), or a saved response of their usage / cost API. Columns
          are found by their names: a date, a model, a cost in USD, and token counts if present. Nothing is saved until you check what was read.
        </p>
        <input type="file" accept=".csv,.json,text/csv,application/json" onChange={(e) => void pick(e.target.files?.[0])} />
        {preview && (
          <>
            <p>
              Read {num(preview.totals.rows)} line(s), {num(preview.totals.days)} day(s){preview.totals.from && ` (${preview.totals.from} to ${preview.totals.to})`},{' '}
              {money(preview.totals.usd)} in total.
            </p>
            <p className="text-xs text-text-tertiary">
              Columns used:{' '}
              {Object.entries(preview.columns)
                .map(([k, v]) => `${k} ← "${v}"`)
                .join(', ') || 'none'}
            </p>
            {preview.warnings.map((w) => (
              <p key={w} className="text-xs text-warning-ink">
                {w}
              </p>
            ))}
            <DataTable
              rows={preview.rows.slice(0, 50)}
              rowKey={(r) => `${r.day}|${r.model}`}
              empty="Nothing was read from this file."
              columns={[
                { key: 'd', header: 'Day', render: (r) => r.day },
                { key: 'm', header: 'Model', render: (r) => r.model || '—' },
                { key: 'u', header: 'USD', align: 'right', render: (r) => money(r.usd) },
                { key: 'i', header: 'Input', align: 'right', hideOnMobile: true, render: (r) => tokens(r.input_tokens) },
                { key: 'o', header: 'Output', align: 'right', hideOnMobile: true, render: (r) => tokens(r.output_tokens) },
              ]}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}

export default function AiBills() {
  const { from: f, to, setRange } = useRange();
  const { me } = useAuth();
  const isSuper = !!me?.isSuper;
  const [provider, setProvider] = useState<AiProvider>('openai');
  const data = useApi<Data>('/admin/costs/bills', { provider, from: f, to });
  const [uploading, setUploading] = useState(false);
  const [pulling, setPulling] = useState(false);
  const d = data.data;

  const pull = async () => {
    setPulling(true);
    try {
      await api('/admin/costs/bills/pull', { body: {} });
      toast.success('Pulled');
      data.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPulling(false);
    }
  };

  const status = d?.status;
  return (
    <>
      <PageHeader
        title="AI bills"
        description="What OpenAI and Anthropic billed, day by day and model by model (UTC days), next to the cost we recorded. More than 2% off is flagged."
        actions={<DateRange from={f} to={to} onChange={setRange} />}
      />
      <Tabs
        guide="bill-provider"
        value={provider}
        onChange={setProvider}
        label="Provider"
        items={[
          { value: 'openai', label: 'OpenAI' },
          { value: 'anthropic', label: 'Claude' },
        ]}
      />
      <ErrorNote error={data.error} onRetry={data.reload} />
      {!d && data.loading ? (
        <Loading />
      ) : (
        d && (
          <div className="flex flex-col gap-6">
            <Section
              guide="bill-source"
              title="Bill source"
              actions={
                isSuper && (
                  <div className="flex gap-2">
                    {status?.key && (
                      <button type="button" data-guide="bill-pull" className="btn-outline" disabled={pulling} onClick={() => void pull()}>
                        {pulling ? <Spinner /> : <RefreshCw size={15} />} Pull now
                      </button>
                    )}
                    <button type="button" data-guide="bill-upload" className="btn-primary" onClick={() => setUploading(true)}>
                      <Upload size={15} /> Upload export
                    </button>
                  </div>
                )
              }
            >
              <p className="text-sm text-text-secondary">
                {status?.key
                  ? `Read from ${NAMES[provider]}'s admin API once a day.${status.last ? ` Last pull ${new Date(status.last.at).toLocaleString()}${status.last.error ? `: failed (${status.last.error})` : ''}.` : ' Not pulled yet since the server started.'}`
                  : `No admin key on the server (${KEY_ENV[provider]}), so nothing is pulled. Upload an export from the ${NAMES[provider]} dashboard instead.`}
                {d.uploads.length > 0 && ` Uploaded files in this range: ${d.uploads.join(', ')}.`}
              </p>
            </Section>

            <StatGrid guide="bill-totals">
              <Stat label="Billed" value={money(d.totals.billUsd)} hint={`${num(d.totals.daysCovered)} day(s) with a bill`} />
              <Stat label="We recorded" value={money(d.totals.oursUsd)} hint="Same days" />
              <Stat guide="bill-diff" label="Difference" value={`${money(d.totals.diffUsd)} (${pct(d.totals.diffPct)})`} hint="Positive = we recorded more than billed" />
              <Stat guide="bill-not-yet" label="Not billed yet" value={money(d.totals.oursNotYetBilledUsd)} hint="Our cost on days the bill does not have yet" />
            </StatGrid>

            <Section title="By day and model" guide="bill-rows" wide>
              <p className="mb-2 text-xs text-text-tertiary">
                Tokens are shown as ours / the bill's. Same tokens and different dollars means a wrong price in our table; different tokens means calls we did not record (or other projects on the same account).
              </p>
              <DataTable<AiBillRow>
                rows={d.rows}
                rowKey={(r) => `${r.day}|${r.model}`}
                empty="No AI cost recorded or billed in this range."
                columns={[
                  { key: 'd', header: 'Day', render: (r) => shortDay(r.day) },
                  { key: 'm', header: 'Model', render: (r) => r.model || 'Not a model' },
                  { key: 'o', header: 'We recorded', align: 'right', render: (r) => money(r.oursUsd) },
                  { key: 'b', header: 'Billed', align: 'right', render: (r) => (r.billUsd === null ? '—' : money(r.billUsd)) },
                  { key: 'x', header: 'Difference', guide: 'bill-col-diff', align: 'right', render: (r) => <Diff r={r} /> },
                  { key: 'i', header: 'Input tokens', guide: 'bill-col-tokens', align: 'right', hideOnMobile: true, render: (r) => <Pair a={r.ours.input} b={r.bill?.input} /> },
                  { key: 'c', header: 'Cached', align: 'right', hideOnMobile: true, render: (r) => <Pair a={r.ours.cached} b={r.bill?.cached} /> },
                  { key: 't', header: 'Output tokens', align: 'right', hideOnMobile: true, render: (r) => <Pair a={r.ours.output} b={r.bill?.output} /> },
                  { key: 's', header: 'From', hideOnMobile: true, render: (r) => r.source ?? '—' },
                ]}
              />
            </Section>
          </div>
        )
      )}
      {uploading && (
        <UploadDialog
          provider={provider}
          onClose={() => setUploading(false)}
          onSaved={() => {
            setUploading(false);
            data.reload();
          }}
        />
      )}
    </>
  );
}
