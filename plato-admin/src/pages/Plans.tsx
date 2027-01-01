import { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '../components/ConfirmDialog';
import { DataTable } from '../components/DataTable';
import { DateRange } from '../components/DateRange';
import { Dialog } from '../components/Dialog';
import { Input } from '../components/ui/input';
import { SimpleSelect } from '../components/ui/select';
import { Switch } from '../components/ui/switch';
import { ErrorNote, Grid2, Loading, PageHeader, Section, Spinner, StatusChip, Tabs } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { calculate, type Margin } from '../lib/calculator';
import { money, num, num1, pct } from '../lib/format';
import { PERIODS, periodOf, priceFor, saving } from '../lib/periods';
import { useRange } from '../lib/searchState';
import type { CalculatorData, Every, Plan, PlansResponse } from '../lib/types';
import { useApi } from '../lib/useApi';

type Draft = { key: string; kind: Plan['kind']; label: string; tokens: string; priceUsd: string; quarterUsd: string; yearUsd: string; active: boolean; description: string; badge: string };
const PLAN_FORM = 'plan-form';
const blank: Draft = { key: '', kind: 'plan', label: '', tokens: '', priceUsd: '', quarterUsd: '', yearUsd: '', active: true, description: '', badge: '' };

export default function Plans() {
  const { from, to, setRange } = useRange();
  const plans = useApi<PlansResponse>('/admin/plans');
  const calc = useApi<CalculatorData>('/admin/plans/calculator', { from, to });
  const confirm = useConfirm();
  const [every, setEvery] = useState<Every>('month');
  const [editing, setEditing] = useState<{ draft: Draft; isNew: boolean } | null>(null);
  // the dialog's footer holds the submit button (pinned, so it is in reach on a phone too)
  const [{ busy: formBusy, ok: formOk }, setFormState] = useState({ busy: false, ok: true });

  const open = (p?: Plan) =>
    setEditing(
      p
        ? { isNew: false, draft: { key: p.key, kind: p.kind, label: p.label, tokens: String(p.tokens), priceUsd: String(p.priceUsd), quarterUsd: String(p.priceQuarterUsd ?? ''), yearUsd: String(p.priceYearUsd ?? ''), active: p.active, description: p.description ?? '', badge: p.badge ?? '' } }
        : { isNew: true, draft: blank },
    );

  const setActive = async (p: Plan, active: boolean) => {
    const ok = await confirm({
      title: active ? `Reactivate ${p.label}?` : `Deactivate ${p.label}?`,
      body: active ? 'It can be chosen again.' : 'New seekers can no longer pick it. Accounts already on it keep working.',
      confirmLabel: active ? 'Reactivate' : 'Deactivate',
      danger: !active,
    });
    if (!ok) return;
    try {
      if (active) await api(`/admin/plans/${p.key}`, { method: 'PATCH', body: { active: true } });
      else await api(`/admin/plans/${p.key}`, { method: 'DELETE' });
      toast.success(active ? 'Reactivated' : 'Deactivated');
      plans.reload();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const period = periodOf(every);
  const table = (kind: Plan['kind']) => {
    const longer = kind === 'plan' && every !== 'month';
    const priceIn = (p: Plan) => (kind === 'plan' ? priceFor(p, every) : p.priceUsd);
    return (
      <DataTable<Plan>
        rows={plans.data?.items.filter((p) => p.kind === kind && !(longer && p.key === 'free'))}
        rowKey={(p) => p.key}
        empty={kind === 'plan' ? 'No plans yet.' : 'No top-ups yet.'}
        columns={[
          {
            key: 'label',
            header: 'Name',
            render: (p) => (
              <span>
                <span className="font-medium">{p.label}</span> <span className="text-xs text-text-tertiary">{p.key}</span>
              </span>
            ),
          },
          { key: 'tokens', header: kind === 'plan' ? 'Tokens / month' : 'Tokens', align: 'right', render: (p) => num(p.tokens) },
          {
            key: 'price',
            header: longer ? `Price ${period.per}` : 'Price',
            align: 'right',
            render: (p) => {
              const price = priceIn(p);
              return price === null ? (
                <button type="button" className="btn-ghost h-8 px-2 text-xs" onClick={() => open(p)}>
                  Set a price
                </button>
              ) : (
                money(price)
              );
            },
          },
          ...(longer
            ? [
                {
                  key: 'permonth',
                  header: 'A month',
                  align: 'right' as const,
                  hideOnMobile: true,
                  render: (p: Plan) => {
                    const price = priceIn(p);
                    return price === null ? '—' : money(price / period.months);
                  },
                },
                {
                  key: 'saves',
                  header: 'Seeker saves',
                  align: 'right' as const,
                  render: (p: Plan) => {
                    const price = priceIn(p);
                    return price === null ? '—' : pct(saving(p.priceUsd, price, every));
                  },
                },
              ]
            : []),
          {
            key: 'cost',
            header: 'Cost if fully used',
            guide: 'plan-cost',
            align: 'right',
            hideOnMobile: true,
            render: (p) => (plans.data ? money(p.tokens * (kind === 'plan' ? period.months : 1) * plans.data.usdPerToken) : '—'),
          },
          {
            key: 'active',
            header: 'Status',
            render: (p) =>
              !p.active ? (
                <StatusChip tone="neutral">Inactive</StatusChip>
              ) : priceIn(p) === null ? (
                <StatusChip tone="neutral">Not sold</StatusChip>
              ) : (
                <StatusChip tone="success">Active</StatusChip>
              ),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            render: (p) => (
              <div className="flex justify-end gap-1">
                <button type="button" data-guide="plan-edit" className="btn-ghost h-8 px-2" onClick={() => open(p)} aria-label={`Edit ${p.label}`}>
                  <Pencil className="size-4" />
                </button>
                {p.key !== 'free' && (
                  <button type="button" className="btn-ghost h-8 px-2 text-xs" onClick={() => void setActive(p, !p.active)}>
                    {p.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />
    );
  };

  return (
    <>
      <PageHeader
        title="Plans"
        description="Plans, top-ups and what they cost us. The calculator reads real usage from the selected range."
        actions={
          <>
            <DateRange from={from} to={to} onChange={setRange} />
            <button type="button" data-guide="new-plan" className="btn-primary" onClick={() => open()}>
              <Plus className="size-4" /> New plan
            </button>
          </>
        }
      />
      <ErrorNote error={plans.error} onRetry={plans.reload} />
      {!plans.data && plans.loading ? (
        <Loading />
      ) : (
        <Grid2>
          <Section title="Plans" guide="plans-table" wide>
            <Tabs guide="plan-periods" label="How it is paid" value={every} onChange={setEvery} items={PERIODS} />
            {table('plan')}
          </Section>
          <Section title="Top-ups" guide="topups-table" wide>
            {table('topup')}
          </Section>
        </Grid2>
      )}
      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.isNew ? 'New plan or top-up' : `Edit ${editing?.draft.label}`}
        size="xl"
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="submit" form={PLAN_FORM} className="btn-primary" disabled={formBusy || !formOk}>
              {formBusy && <Spinner className="text-white" />} {editing?.isNew ? 'Create' : 'Save'}
            </button>
          </>
        }
      >
        {editing && (
          <PlanForm
            initial={editing.draft}
            every={every}
            isNew={editing.isNew}
            plans={plans.data}
            calc={calc.data}
            calcLoading={calc.loading}
            onState={setFormState}
            onSaved={() => {
              setEditing(null);
              plans.reload();
            }}
          />
        )}
      </Dialog>
    </>
  );
}

function PlanForm({
  initial,
  every: openedOn,
  isNew,
  plans,
  calc,
  calcLoading,
  onState,
  onSaved,
}: {
  initial: Draft;
  every: Every;
  isNew: boolean;
  plans: PlansResponse | null;
  calc: CalculatorData | null;
  calcLoading: boolean;
  onState: (s: { busy: boolean; ok: boolean }) => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const isFree = d.key === 'free';
  const longer = d.kind === 'plan' && !isFree;
  const field = { month: 'priceUsd', quarter: 'quarterUsd', year: 'yearUsd' } as const;
  // an empty 3-month or yearly price = not sold that way
  const priceIn = (e: Every) => (d[field[e]].trim() === '' ? null : Number(d[field[e]]));
  const sold = PERIODS.filter((p) => p.value === 'month' || (longer && priceIn(p.value)));
  // the way to pay the calculator works out
  const [calcFor, setCalcFor] = useState<Every>(openedOn);
  const calcPeriod = sold.find((p) => p.value === calcFor) ?? PERIODS[0];
  const keyOk = /^[a-z0-9_]{2,20}$/.test(d.key);
  const ok = !isNew || keyOk;
  useEffect(() => onState({ busy, ok }), [busy, ok, onState]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      ...(isNew && { key: d.key, kind: d.kind }),
      label: d.label.trim(),
      tokens: Number(d.tokens),
      ...(!isFree && { priceUsd: Number(d.priceUsd) }),
      ...(longer && { priceQuarterUsd: priceIn('quarter') || null, priceYearUsd: priceIn('year') || null }),
      ...(!isNew && { active: d.active }),
      // the seeker's plan card (Plans page); packs show neither
      ...(d.kind === 'plan' && { description: d.description.trim(), badge: d.badge.trim() }),
    };
    const ok = await confirm({
      title: isNew ? `Create ${d.label || d.key}?` : `Save ${d.label}?`,
      body:
        d.kind === 'plan'
          ? `${num(Number(d.tokens))} tokens a month, for ${sold.map((p) => `${money(priceIn(p.value) ?? 0)} ${p.per}`).join(', or ')}. New prices are for new payments: people already paying keep theirs.`
          : `${num(Number(d.tokens))} tokens for ${money(Number(d.priceUsd))}.`,
      confirmLabel: isNew ? 'Create' : 'Save',
    });
    if (!ok) return;
    setBusy(true);
    try {
      if (isNew) await api<Plan>('/admin/plans', { body });
      else await api<Plan>(`/admin/plans/${d.key}`, { method: 'PATCH', body });
      toast.success(isNew ? 'Created' : 'Saved');
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-8">
      <form id={PLAN_FORM} onSubmit={submit} className="flex flex-col gap-4">
        {isNew && (
          <div className="grid gap-4 sm:grid-cols-2">
            <label>
              <span className="label">Kind</span>
              <SimpleSelect
                className="w-full"
                value={d.kind}
                onChange={(v) => set('kind', v as Plan['kind'])}
                options={[
                  { value: 'plan', label: 'Plan' },
                  { value: 'topup', label: 'Top-up pack' },
                ]}
              />
            </label>
            <label>
              <span className="label">Key (a–z, 0–9, _; 2–20)</span>
              <Input
                required
                value={d.key}
                pattern="[a-z0-9_]{2,20}"
                aria-invalid={(!!d.key && !keyOk) || undefined}
                onChange={(e) => set('key', e.target.value.toLowerCase())}
                placeholder="pro_plus"
              />
              {d.key && !keyOk && <span className="mt-1 block text-xs text-destructive">2–20 characters: lowercase letters, digits, _</span>}
            </label>
          </div>
        )}
        <label>
          <span className="label">Label</span>
          <Input required value={d.label} onChange={(e) => set('label', e.target.value)} placeholder="Pro Plus" />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="label">{d.kind === 'plan' ? 'Tokens per month (T)' : 'Tokens in the pack (T)'}</span>
            <Input type="number" min={0} step={1} required value={d.tokens} onChange={(e) => set('tokens', e.target.value)} />
          </label>
          <label>
            <span className="label">{d.kind === 'plan' ? 'Price per month, USD (P)' : 'Price, USD (P)'}</span>
            <Input
              type="number"
              min={0}
              step={0.01}
              required={!isFree}
              disabled={isFree}
              value={isFree ? '0' : d.priceUsd}
              onChange={(e) => set('priceUsd', e.target.value)}
            />
            {isFree && <span className="mt-1 block text-xs text-text-tertiary">Free can't be priced.</span>}
          </label>
        </div>
        {longer && (
          <div className="grid gap-4 sm:grid-cols-2">
            {PERIODS.slice(1).map((p) => {
              const price = priceIn(p.value);
              const off = price ? saving(Number(d.priceUsd), price, p.value) : 0;
              return (
                <label key={p.value}>
                  <span className="label">{p.value === 'quarter' ? 'Price for 3 months, USD' : 'Price for a year, USD'}</span>
                  <Input
                    type="number"
                    min={0.5}
                    step={0.01}
                    placeholder="Not sold"
                    value={d[field[p.value]]}
                    onChange={(e) => {
                      set(field[p.value], e.target.value);
                      setCalcFor(p.value);
                    }}
                  />
                  <span className={`mt-1 block text-xs ${off < 0 ? 'text-destructive' : 'text-text-tertiary'}`}>
                    {!price
                      ? 'Empty: not sold this way.'
                      : `${money(price / p.months)} a month, ${off < 0 ? `${pct(-off)} dearer than monthly` : `saves ${pct(off)}`}`}
                  </span>
                </label>
              );
            })}
          </div>
        )}
        {d.kind === 'plan' && (
          <>
            <label>
              <span className="label">Card line (optional)</span>
              <Input value={d.description} maxLength={120} onChange={(e) => set('description', e.target.value)} placeholder="For an active job search." />
              <span className="mt-1 block text-xs text-text-tertiary">Shown under the price on the seeker's Plans page.</span>
            </label>
            <label>
              <span className="label">Badge (optional)</span>
              <Input value={d.badge} maxLength={24} onChange={(e) => set('badge', e.target.value)} placeholder="Most popular" />
            </label>
          </>
        )}
        {!isNew && !isFree && (
          <label className="flex items-center justify-between gap-3 rounded-lg border border-input px-3 py-2.5 text-sm">
            <span>
              <span className="block font-medium">Active</span>
              <span className="block text-xs text-text-tertiary">Inactive plans can't be picked by new seekers.</span>
            </span>
            <Switch size="sm" checked={d.active} onCheckedChange={(v) => set('active', v)} />
          </label>
        )}
      </form>
      <div className="flex min-w-0 flex-col gap-3">
        {sold.length > 1 && <Tabs compact label="Calculate for" value={calcPeriod.value} onChange={setCalcFor} items={sold} />}
        <Calculator
          // what it brings in a month: a longer period's price spread over its months
          price={isFree ? 0 : (priceIn(calcPeriod.value) ?? 0) / calcPeriod.months}
          tokens={Number(d.tokens)}
          planKey={d.key}
          plans={plans}
          calc={calc}
          loading={calcLoading}
        />
      </div>
    </div>
  );
}

function MarginRow({ label, m, hint }: { label: string; m: Margin | null; hint?: string }) {
  const tone = !m || m.marginPct === null ? '' : m.marginUsd < 0 ? 'text-destructive' : m.marginPct < 0.3 ? 'text-warning-ink' : 'text-success-ink';
  return (
    <div className="flex items-start justify-between gap-3 border-b border-divider py-2 text-sm last:border-0">
      <div className="min-w-0">
        <p className="font-medium">{label}</p>
        {hint && <p className="text-xs text-text-tertiary">{hint}</p>}
      </div>
      <div className="shrink-0 text-right tabular-nums">
        <p>{m ? money(m.costUsd) : '—'} cost{m && m.feeUsd ? ` + ${money(m.feeUsd)} fee` : ''}</p>
        <p className={`text-xs font-semibold ${tone}`}>{m ? `${money(m.marginUsd)} margin${m.marginPct !== null ? ` · ${pct(m.marginPct)}` : ''}` : 'no usage data'}</p>
      </div>
    </div>
  );
}

function Calculator({
  price,
  tokens,
  planKey,
  plans,
  calc,
  loading,
}: {
  price: number;
  tokens: number;
  planKey: string;
  plans: PlansResponse | null;
  calc: CalculatorData | null;
  loading: boolean;
}) {
  const withUsers = calc?.plans.filter((p) => p.users > 0).map((p) => p.key) ?? [];
  const [compare, setCompare] = useState<string>(withUsers.includes(planKey) ? planKey : '');
  // starts from the server's fixed monthly cost (services + Fantastic + free users + no-seeker work); can be overridden here
  const [fixed, setFixed] = useState(calc?.fixedMonthlyUsd ? String(calc.fixedMonthlyUsd) : '');
  const monthlyTotal = calc?.fixedMonthlyUsd;
  useEffect(() => {
    if (monthlyTotal) setFixed((f) => f || String(monthlyTotal));
  }, [monthlyTotal]);
  const grants = useMemo(
    () => Object.fromEntries((plans?.items ?? []).filter((p) => p.kind === 'plan').map((p) => [p.key, p.tokens])),
    [plans],
  );
  if (!calc) return <div className="rounded-xl bg-primary-tint p-4">{loading ? <Spinner /> : <p className="text-sm text-text-tertiary">No usage data.</p>}</div>;

  const r = calculate(calc, grants, {
    priceUsd: price,
    tokens,
    compareKeys: compare ? [compare] : [],
    fixedMonthlyUsd: fixed.trim() === '' ? undefined : Number(fixed) || 0,
  });
  const fx = calc.fixed;
  return (
    <div className="flex min-w-0 flex-col gap-4 rounded-xl bg-primary-tint p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h3 className="text-sm font-bold">Live calculator</h3>
        <span className="text-xs text-text-tertiary">
          1 token = {money(calc.usdPerToken)} · costs from recorded spend
          {r.rateFromUsage ? ` (${money(r.usdPerTokenUsed * 1000)} per 1,000 tokens used)` : ' (no usage yet: at token price)'}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className="label">Compare usage with</span>
          <SimpleSelect
            className="w-full"
            value={compare}
            onChange={setCompare}
            options={[
              { value: '', label: 'All plans with users' },
              ...calc.plans.map((p) => ({ value: p.key, label: `${p.key} (${num(p.users)} users)`, disabled: !p.users })),
            ]}
          />
        </label>
        <label>
          <span className="label">Fixed monthly cost to cover, USD</span>
          <Input type="number" min={0} value={fixed} onChange={(e) => setFixed(e.target.value)} placeholder="e.g. 200" />
          {fx && (
            <span className="mt-1 block text-xs text-text-tertiary">
              Services {money(fx.servicesUsd)} + Fantastic Jobs {money(fx.fantasticSubscriptionUsd)} + free users {money(fx.freeUsersUsd)} + no-account work {money(fx.platformUsd)}
            </span>
          )}
        </label>
      </div>
      {calc.paymentFee && (
        <p className="text-xs text-text-tertiary">
          Margins take off the payment fee: {calc.paymentFee.pct}% + {money(calc.paymentFee.fixedUsd)} a payment
          {calc.paymentFee.assumed ? ' (assumed, set the real fee on System cost)' : ''}.
        </p>
      )}
      <div className="rounded-lg bg-card px-3">
        <MarginRow label="Fully used" hint={`${num(tokens)} tokens of recorded spend`} m={r.fullCost} />
        <MarginRow label="At average usage" hint={r.avgShare !== null ? `${pct(r.avgShare)} of the grant used` : undefined} m={r.avgCost} />
        <MarginRow label="At p90 usage" hint={r.p90Share !== null ? `${pct(r.p90Share)} of the grant used` : undefined} m={r.p90Cost} />
      </div>
      <p className="flex items-baseline justify-between gap-3 rounded-lg bg-card px-3 py-2.5 text-sm">
        <span>
          Break-even
          <span className="block text-xs text-text-tertiary">Users at average usage it takes to cover the fixed cost</span>
        </span>
        <b className="tabular-nums">{r.breakEvenUsers !== null ? `${num(r.breakEvenUsers)} users` : '—'}</b>
      </p>
      <div>
        <p className="label">What {num(tokens)} tokens buy</p>
        {r.buys.length ? (
          <ul className="rounded-lg bg-card px-3 text-sm">
            {r.buys.map((b) => (
              <li key={b.key} className="flex justify-between gap-3 border-b border-divider py-2 last:border-0">
                <span className="min-w-0 truncate">{b.label}</span>
                <span className="shrink-0 tabular-nums">
                  <b>{num(b.count)}</b> <span className="text-xs text-text-tertiary">× {num1(b.tokensEach)} tok</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-tertiary">No applications or searches in this range.</p>
        )}
      </div>
    </div>
  );
}
