import { useState } from 'react';
import { AlertTriangle, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '../components/ConfirmDialog';
import { DataTable } from '../components/DataTable';
import { DateRange } from '../components/DateRange';
import { Dialog } from '../components/Dialog';
import { Input } from '../components/ui/input';
import { ErrorNote, Loading, PageHeader, Section, Spinner, Stat, StatGrid, StatGridSkeleton, StatusChip } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { money, num, num1 } from '../lib/format';
import { useRange } from '../lib/searchState';
import type { CostSettingKey, CostSettings, FeatureFamily, FullApplication, Measured, MonthlyService, StepCost, SystemCost as Data, UnpricedModel } from '../lib/types';
import { useApi } from '../lib/useApi';

const FEATURE_LABELS: Record<string, string> = {
  'onboarding.extract': 'Reading the CV',
  'onboarding.preferences': 'Setting preferences',
  'discovery.titles': 'Planning job titles',
  'discovery.sentence': 'Reading a search sentence',
  'discovery.fit': 'Fit check',
  'discovery.country': 'Country check',
  'discovery.rerank': 'Re-rank with "why it fits"',
  'semantic.query': 'Search meaning (embedding)',
  'extension.v3.turn': 'Claude form steps',
  'extension.v3.cv': 'Reading the CV to apply',
  'extension.answer-check': 'Checking the answers',
  'resume_v2.posting_terms': 'Reading the job posting',
  'resume_v2.jd_review': 'Reviewing the job',
  'resume_v2.cv_rephrase': 'Rewriting the CV lines',
  'resume_v2.cover_letter': 'Cover letter',
  'resume.analyze': 'Older resume: reading the job',
  'resume.write': 'Older resume: writing',
  'extension.orchestrator': 'Older engine: planning',
  'extension.page_decide': 'Older engine: page steps',
  'apply.answers': 'Older engine: answers',
  'apply.doctor': 'Older engine: fixing a stuck form',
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

/** One sent application, every part of it: each part's total in the range over the applications sent. */
function FullParts({ full }: { full: FullApplication }) {
  return (
    <DataTable<FullApplication['parts'][number]>
      rows={full.parts}
      rowKey={(r) => r.feature}
      empty="No data in this range."
      columns={[
        { key: 'f', header: 'Part', render: (r) => label(r.feature) },
        { key: 'n', header: 'Measured from', align: 'right', hideOnMobile: true, render: (r) => (r.n ? `${num(r.n)} events` : 'No data') },
        { key: 't', header: 'Total', align: 'right', hideOnMobile: true, render: (r) => money(r.totalUsd) },
        { key: 'p', header: 'Per sent', align: 'right', render: (r) => money(r.perSentUsd) },
      ]}
    />
  );
}

/** Everything else seekers, guests and the background use, by family. */
function Families({ rows }: { rows: FeatureFamily[] }) {
  return (
    <DataTable<FeatureFamily>
      rows={rows}
      rowKey={(r) => r.key}
      empty="No other AI use in this range."
      columns={[
        {
          key: 'l',
          header: 'Feature',
          render: (r) => (
            <span className="block min-w-0">
              <span className="font-medium">{r.label}</span>
              <span className="block truncate text-xs text-text-tertiary">{r.features.map((x) => label(x.feature)).join(' · ')}</span>
            </span>
          ),
        },
        { key: 'n', header: 'Measured from', align: 'right', hideOnMobile: true, render: (r) => `${num(r.features.reduce((s, x) => s + x.n, 0))} events` },
        { key: 't', header: 'Total', align: 'right', render: (r) => money(r.totalUsd) },
      ]}
    />
  );
}

/** Models with no price row: their events are recorded with no cost, so no total has them. */
function Unpriced({ rows }: { rows: UnpricedModel[] }) {
  return (
    <section data-guide="cost-unpriced" className="card min-w-0 border-destructive/40 bg-danger-soft/40">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-bold text-destructive">
        <AlertTriangle className="size-4 shrink-0" /> {rows.length === 1 ? '1 AI model has no price' : `${rows.length} AI models have no price`}
      </h2>
      <p className="mb-3 text-xs text-text-secondary">
        Their events are recorded with no cost (empty, not $0) and are not charged, so every total on this page is missing them. Add the model to the AI price table to fix it.
      </p>
      <DataTable<UnpricedModel>
        rows={rows}
        rowKey={(r) => r.model}
        columns={[
          { key: 'm', header: 'Model', render: (r) => <span className="font-medium break-all">{r.model}</span> },
          { key: 'e', header: 'Events', align: 'right', render: (r) => num(r.events) },
          { key: 'f', header: 'Used by', hideOnMobile: true, render: (r) => r.features.map(label).join(', ') },
        ]}
      />
    </section>
  );
}

const SETTINGS: { key: CostSettingKey; label: string; field: string; show: (n: number) => string; max: number; placeholder: string }[] = [
  { key: 'fantasticSubscriptionUsd', label: 'Fantastic Jobs plan', field: 'Fantastic Jobs plan, USD a month', show: (n) => `${money(n)} / month`, max: 100_000, placeholder: '250' },
  { key: 'paymentFeePct', label: 'Payment fee', field: 'Payment fee, % of each payment', show: (n) => `${num1(n)}%`, max: 50, placeholder: '2.9' },
  { key: 'paymentFeeFixedUsd', label: 'Fixed fee a payment', field: 'Fixed fee a payment, USD', show: (n) => money(n), max: 100, placeholder: '0.30' },
];
const SETTING_HINT: Record<CostSettingKey, string> = {
  fantasticSubscriptionUsd: 'The month’s cost, counted once',
  paymentFeePct: 'Taken off every plan payment',
  paymentFeeFixedUsd: 'Added to the % on every payment',
};

/** The numbers no bill gives: the Fantastic plan price and the payment fee. Super admin edits them. */
function CostSettingsCard({ canEdit, onSaved }: { canEdit: boolean; onSaved: () => void }) {
  const s = useApi<CostSettings>('/admin/costs/settings');
  const [draft, setDraft] = useState<Partial<Record<CostSettingKey, string>> | null>(null);
  const [touched, setTouched] = useState<Set<CostSettingKey>>(new Set());
  const [busy, setBusy] = useState(false);
  const open = () => {
    if (!s.data) return;
    setDraft(Object.fromEntries(SETTINGS.map((x) => [x.key, String(s.data![x.key])])));
    setTouched(new Set());
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    // only what was typed in: an untouched default stays an assumption
    const body = Object.fromEntries([...touched].map((k) => [k, Number(draft[k])]));
    if (!touched.size) return setDraft(null);
    setBusy(true);
    try {
      await api('/admin/costs/settings', { method: 'PATCH', body });
      toast.success('Saved');
      setDraft(null);
      s.reload();
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title="Cost settings"
      guide="cost-settings"
      wide
      actions={
        canEdit &&
        s.data && (
          <button type="button" data-guide="cost-settings-edit" className="btn-primary" onClick={open}>
            <Pencil className="size-4" /> Edit
          </button>
        )
      }
    >
      <ErrorNote error={s.error} onRetry={s.reload} />
      {!s.data && s.loading ? (
        <StatGridSkeleton count={3} />
      ) : (
        s.data && (
          <StatGrid>
            {SETTINGS.map((x) => (
              <Stat
                key={x.key}
                label={x.label}
                value={x.show(s.data![x.key])}
                hint={s.data!.defaults.includes(x.key) ? <StatusChip tone="warning">Default, assumed</StatusChip> : SETTING_HINT[x.key]}
              />
            ))}
          </StatGrid>
        )
      )}
      {s.data && (!!s.data.defaults.length || !canEdit) && (
        <p className="mt-2 text-xs text-text-tertiary">
          {s.data.defaults.length ? '“Default, assumed” means nobody has typed the real number yet. ' : ''}
          {canEdit ? '' : 'Only the super admin can change these.'}
        </p>
      )}
      <Dialog
        open={!!draft}
        onClose={() => setDraft(null)}
        title="Cost settings"
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="submit" form="settings-form" className="btn-primary" disabled={busy}>
              {busy && <Spinner className="text-white" />} Save
            </button>
          </>
        }
      >
        {draft && (
          <form id="settings-form" onSubmit={save} className="flex flex-col gap-4">
            {SETTINGS.map((x) => (
              <label key={x.key}>
                <span className="label">{x.field}</span>
                <Input
                  required
                  type="number"
                  step="any"
                  min="0"
                  max={x.max}
                  value={draft[x.key] ?? ''}
                  placeholder={x.placeholder}
                  onChange={(e) => {
                    setDraft({ ...draft, [x.key]: e.target.value });
                    setTouched(new Set(touched).add(x.key));
                  }}
                />
              </label>
            ))}
            <p className="text-xs text-text-tertiary">The Plans calculator and every cost total use these at once.</p>
          </form>
        )}
      </Dialog>
    </Section>
  );
}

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
        description="What each step of a seeker's journey costs us, from real usage in the selected range."
        actions={<DateRange from={f} to={to} onChange={setRange} />}
      />
      <ErrorNote error={data.error} onRetry={data.reload} />
      {!d && data.loading ? (
        <Loading />
      ) : (
        d && (
          <div className="flex flex-col gap-6">
            {!!d.unpricedModels?.length && <Unpriced rows={d.unpricedModels} />}

            <Section title="1 · Sign-up" guide="cost-signup">
              <StatGrid>
                <Stat label="Per new account" value={money(d.signup.perAccountUsd)} hint="Reading the CV + setting preferences, on average" />
              </StatGrid>
              {!!d.signup.missing?.length && d.signup.perAccountUsd !== null && (
                <p className="mt-2 text-xs text-warning-ink">
                  No data in this range for {d.signup.missing.map(label).join(' and ')}: the cost per account is the other steps only.
                </p>
              )}
              <Features rows={d.signup.features} />
            </Section>

            <Section title="2 · Search" guide="cost-search" wide>
              <MeasuredStats m={d.search.perSearch} what="searches" unit="per search" />
              <Section title="AI in a search" guide="cost-search-ai" wide>
                <Features rows={d.search.ai} />
              </Section>
            </Section>

            <Section title="3 · Apply in the extension" guide="cost-apply" wide>
              {d.apply.full && (
                <div className="mb-4">
                  <StatGrid>
                    <Stat
                      label="Full application sent"
                      value={money(d.apply.full.perSentUsd)}
                      hint={d.apply.full.sent ? `Every part, over ${num(d.apply.full.sent)} sent` : 'No application sent in this range'}
                    />
                    <Stat
                      label="Claude steps each"
                      value={num1(d.apply.stepsPerApplication.avg)}
                      hint={`90%: ${num1(d.apply.stepsPerApplication.p90)} or fewer · most: ${num(d.apply.stepsPerApplication.max)}`}
                    />
                    <Stat
                      label="Scripted steps each"
                      value={num1(d.apply.scriptedStepsPerApplication?.avg)}
                      hint={`Free: no Claude call · most: ${num(d.apply.scriptedStepsPerApplication?.max)}`}
                    />
                    <Stat label="Form steps per sent" value={money(d.apply.perSentUsd)} hint="Claude form steps only" />
                  </StatGrid>
                  <div className="mt-3 sm:mt-4">
                    <Section title="Everything one sent application uses" guide="cost-apply-full" wide>
                      <FullParts full={d.apply.full} />
                      <p className="mt-2 text-xs text-text-tertiary">Failed and cancelled attempts are carried by the applications that were sent.</p>
                    </Section>
                  </div>
                </div>
              )}
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-text-secondary uppercase">Claude form steps, per application</h3>
              <MeasuredStats m={d.apply.perApplication} what="applications" unit="per application" />
              {!d.apply.full && (
                <div className="mt-3 sm:mt-4">
                  <StatGrid>
                    <Stat label="Claude steps per application" value={num1(d.apply.stepsPerApplication.avg)} hint={`90%: ${num1(d.apply.stepsPerApplication.p90)} or fewer · most: ${num(d.apply.stepsPerApplication.max)}`} />
                    <Stat label="Per application sent" value={money(d.apply.perSentUsd)} hint={`${num(d.apply.sent)} sent; failed and cancelled attempts are carried by the sent ones`} />
                  </StatGrid>
                </div>
              )}
              {d.apply.olderEngine.some((r) => r.n) && <Features rows={d.apply.olderEngine} />}
            </Section>

            <Section title="Tailored resume" guide="cost-resume">
              <StatGrid>
                <Stat
                  label="Per resume"
                  value={money(d.resume.perResumeUsd)}
                  hint={d.resume.made === undefined ? 'On average' : d.resume.made ? `${num(d.resume.made)} tailored CVs built` : 'No tailored CV built in this range'}
                />
                {d.resume.coverLetter && (
                  <Stat label="Cover letter" value={d.resume.coverLetter.n ? money(d.resume.coverLetter.avgUsd) : '—'} hint={from(d.resume.coverLetter.n, 'letters')} />
                )}
              </StatGrid>
              <Features rows={d.resume.features} />
              {d.resume.older?.some((r) => r.n) && <Features rows={d.resume.older} />}
            </Section>

            {d.features && (
              <Section title="Other AI features" guide="cost-features" wide>
                <Families rows={d.features} />
              </Section>
            )}

            {d.fantastic && (
              <Section title="Fantastic Jobs" guide="cost-fantastic" wide>
                <StatGrid>
                  <Stat label="Plan, this month" value={money(d.fantastic.subscriptionUsd)} hint="The month’s cost, counted once" />
                  <Stat label="Share of this range" value={money(d.fantastic.inRangeUsd)} hint="Part of the plan, in the totals" />
                  <Stat label="Value of jobs pulled" value={money(d.fantastic.jobsPulledValueUsd)} hint="Inside the plan, not added on top" />
                  <Stat label="Pulls" value={num(d.fantastic.pulls)} hint="In this range" />
                </StatGrid>
              </Section>
            )}

            <CostSettingsCard canEdit={isSuper} onSaved={data.reload} />

            <Section
              guide="cost-monthly"
              title={`4 · Monthly services: ${money(d.monthly.totalUsd)} a month`}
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
              {d.monthly.fixedMonthlyUsd !== undefined && (
                <p className="mt-2 text-sm">
                  Fixed monthly cost: <b>{money(d.monthly.fixedMonthlyUsd)}</b>
                  <span className="text-text-tertiary"> (these services + the Fantastic Jobs plan)</span>
                </p>
              )}
              {d.monthly.fantasticListedAsService && (
                <p className="mt-1 text-xs text-warning-ink">A service named Fantastic is in this list. It is left out of the fixed monthly cost so the Fantastic Jobs plan is not counted twice.</p>
              )}
              <p className="mt-2 text-xs text-text-tertiary">Typed in by hand. The Plans calculator starts its fixed monthly cost from these.</p>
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
