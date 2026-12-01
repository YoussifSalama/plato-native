import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '../components/ConfirmDialog';
import { DataTable } from '../components/DataTable';
import { DateRange } from '../components/DateRange';
import { Dialog } from '../components/Dialog';
import { Input } from '../components/ui/input';
import { ErrorNote, Grid2, Loading, PageHeader, Section, Spinner, Stat, StatGrid } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { money, num, num1 } from '../lib/format';
import { useRange } from '../lib/searchState';
import type { ApifySources, StepCost, Measured, MonthlyService, SystemCost as Data } from '../lib/types';
import { useApi } from '../lib/useApi';

const FEATURE_LABELS: Record<string, string> = {
  'onboarding.extract': 'Reading the CV',
  'onboarding.preferences': 'Setting preferences',
  'discovery.titles': 'Planning job titles',
  'discovery.sentence': 'Reading a search sentence',
  'discovery.fit': 'Fit check',
  'discovery.country': 'Country check',
  'discovery.rerank': 'Re-rank with "why it fits"',
  'resume.analyze': 'Reading the job',
  'resume.write': 'Writing the resume',
  'extension.orchestrator': 'Older engine: planning',
  'extension.page_decide': 'Older engine: page steps',
  'apply.answers': 'Older engine: answers',
};
const label = (f: string) => FEATURE_LABELS[f] ?? f;

/** "measured from N events", or "no data" (never a silent $0). */
const from = (n: number, what = 'events') => (n ? `Measured from ${num(n)} ${what}` : 'No data in this range');

function MeasuredStats({ m, what, unit }: { m: Measured; what: string; unit: string }) {
  return (
    <StatGrid>
      <Stat label={`Average ${unit}`} value={money(m.avgUsd)} hint={from(m.n, what)} />
      <Stat label="Median" value={money(m.p50Usd)} />
      <Stat label="90% cost less than" value={money(m.p90Usd)} />
      <Stat label="Most expensive" value={money(m.maxUsd)} />
    </StatGrid>
  );
}

function Features({ rows }: { rows: StepCost[] }) {
  return (
    <DataTable<StepCost>
      rows={rows}
      rowKey={(r) => r.feature}
      empty="No data in this range."
      columns={[
        { key: 'f', header: 'Step', render: (r) => label(r.feature) },
        { key: 'avg', header: 'Each', align: 'right', render: (r) => (r.n ? money(r.avgUsd) : '—') },
        { key: 'n', header: 'Measured from', align: 'right', render: (r) => (r.n ? `${num(r.n)} events` : 'No data') },
        { key: 't', header: 'Total', align: 'right', hideOnMobile: true, render: (r) => money(r.totalUsd) },
      ]}
    />
  );
}

const sourcesNote = (s: ApifySources) =>
  `Apify: ${num(s.fromBill)} costs read from Apify's bill${s.fromTable ? `, ${num(s.fromTable)} from the price table (runs Apify no longer keeps)` : ''}${s.other ? `, ${num(s.other)} not checked yet` : ''}.`;

type Draft = { id?: string; name: string; usd: string; note: string };

export default function SystemCost() {
  const { from: f, to, setRange } = useRange();
  const { me } = useAuth();
  const isSuper = !!me?.isSuper;
  const data = useApi<Data>('/admin/costs', { from: f, to });
  const confirm = useConfirm();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const d = data.data;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    try {
      const body = { name: draft.name.trim(), usdPerMonth: Number(draft.usd), note: draft.note.trim() || null };
      if (draft.id) await api(`/admin/costs/monthly/${draft.id}`, { method: 'PATCH', body });
      else await api('/admin/costs/monthly', { body });
      toast.success('Saved');
      setDraft(null);
      data.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (s: MonthlyService) => {
    if (!(await confirm({ title: `Remove ${s.name}?`, body: 'It leaves the monthly total.', confirmLabel: 'Remove', danger: true }))) return;
    try {
      await api(`/admin/costs/monthly/${s.id}`, { method: 'DELETE' });
      toast.success('Removed');
      data.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title="System cost"
        description="What each step of a seeker's journey costs us, from real usage in the selected range. Apify costs are read from Apify's bill."
        actions={<DateRange from={f} to={to} onChange={setRange} />}
      />
      <ErrorNote error={data.error} onRetry={data.reload} />
      {!d && data.loading ? (
        <Loading />
      ) : (
        d && (
          <div className="flex flex-col gap-6">
            <Section title="1 · Sign-up" guide="cost-signup">
              <StatGrid>
                <Stat label="Per new account" value={money(d.signup.perAccountUsd)} hint="Reading the CV + setting preferences, on average" />
              </StatGrid>
              <Features rows={d.signup.features} />
            </Section>

            <Section title="2 · Search" guide="cost-search" wide>
              <MeasuredStats m={d.search.perSearch} what="searches" unit="per search" />
              <p data-guide="cost-sources" className="my-2 text-xs text-text-tertiary">{sourcesNote(d.search.apifySources)}</p>
              <Grid2>
                <Section title="Search platforms (Apify)" guide="cost-platforms" wide>
                  <DataTable
                    rows={d.search.platforms}
                    rowKey={(r) => r.actor}
                    empty="No data in this range."
                    columns={[
                      { key: 'l', header: 'Platform', render: (r) => r.label },
                      { key: 'c', header: 'Calls', align: 'right', render: (r) => num(r.calls) },
                      { key: 'pc', header: 'Per call', align: 'right', render: (r) => money(r.perCallUsd) },
                      { key: 'pk', header: 'Per 1,000 jobs', align: 'right', render: (r) => money(r.per1000JobsUsd) },
                      { key: 't', header: 'Total', align: 'right', hideOnMobile: true, render: (r) => money(r.usd) },
                    ]}
                  />
                </Section>
                <Section title="AI in a search" guide="cost-search-ai" wide>
                  <Features rows={d.search.ai} />
                </Section>
              </Grid2>
            </Section>

            <Section title="3 · Apply in the extension" guide="cost-apply" wide>
              <MeasuredStats m={d.apply.perApplication} what="applications" unit="per application" />
              <StatGrid>
                <Stat label="Claude steps per application" value={num1(d.apply.stepsPerApplication.avg)} hint={`90%: ${num1(d.apply.stepsPerApplication.p90)} or fewer · most: ${num(d.apply.stepsPerApplication.max)}`} />
                <Stat label="Per application sent" value={money(d.apply.perSentUsd)} hint={`${num(d.apply.sent)} sent; failed and cancelled attempts are carried by the sent ones`} />
              </StatGrid>
              {d.apply.olderEngine.some((r) => r.n) && <Features rows={d.apply.olderEngine} />}
            </Section>

            <Section title="Tailored resume" guide="cost-resume">
              <StatGrid>
                <Stat label="Per resume" value={money(d.resume.perResumeUsd)} hint="Reading the job + writing the resume, on average" />
              </StatGrid>
              <Features rows={d.resume.features} />
            </Section>

            <Section title="4 · Following companies" guide="cost-following">
              <MeasuredStats m={d.following.linkedin} what="LinkedIn calls" unit="per LinkedIn call" />
              <p className="mt-2 text-xs text-text-tertiary">Calls made for followed companies, counted since 1 Dec 2026. {sourcesNote(d.following.apifySources)}</p>
            </Section>

            <Section
              guide="cost-monthly"
              title={`5 · Monthly services: ${money(d.monthly.totalUsd)} a month`}
              actions={
                isSuper && (
                  <button type="button" data-guide="monthly-add" className="btn-primary" onClick={() => setDraft({ name: '', usd: '', note: '' })}>
                    <Plus className="size-4" /> Add
                  </button>
                )
              }
              wide
            >
              <DataTable<MonthlyService>
                rows={d.monthly.items}
                rowKey={(s) => s.id}
                empty="None yet. Add hosting, email, domain and storage bills here."
                columns={[
                  { key: 'n', header: 'Service', render: (s) => <span className="font-medium">{s.name}</span> },
                  { key: 'u', header: 'Per month', align: 'right', render: (s) => money(s.usdPerMonth) },
                  { key: 'note', header: 'Note', hideOnMobile: true, render: (s) => s.note ?? '' },
                  {
                    key: 'a',
                    header: '',
                    align: 'right',
                    render: (s) =>
                      isSuper && (
                        <div className="flex justify-end gap-1">
                          <button type="button" className="btn-ghost h-8 px-2" aria-label={`Edit ${s.name}`} onClick={() => setDraft({ id: s.id, name: s.name, usd: String(s.usdPerMonth), note: s.note ?? '' })}>
                            <Pencil className="size-4" />
                          </button>
                          <button type="button" className="btn-ghost h-8 px-2" aria-label={`Remove ${s.name}`} onClick={() => void remove(s)}>
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      ),
                  },
                ]}
              />
              <p className="mt-2 text-xs text-text-tertiary">Typed in by hand. The Plans calculator starts its fixed monthly cost from this total.</p>
            </Section>
          </div>
        )
      )}
      <Dialog
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? `Edit ${draft.name}` : 'Add a monthly service'}
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="submit" form="monthly-form" className="btn-primary" disabled={busy}>
              {busy && <Spinner className="text-white" />} Save
            </button>
          </>
        }
      >
        {draft && (
          <form id="monthly-form" onSubmit={save} className="flex flex-col gap-4">
            <label>
              <span className="label">Service</span>
              <Input required minLength={2} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Hostinger VPS" />
            </label>
            <label>
              <span className="label">USD per month</span>
              <Input required type="number" step="any" min="0" value={draft.usd} onChange={(e) => setDraft({ ...draft, usd: e.target.value })} placeholder="12.99" />
            </label>
            <label>
              <span className="label">Note (optional)</span>
              <Input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="$28.99 at renewal" />
            </label>
          </form>
        )}
      </Dialog>
    </>
  );
}
