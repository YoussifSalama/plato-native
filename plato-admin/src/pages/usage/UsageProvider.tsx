import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { BarList, DayChart, providerLabel } from '../../components/charts';
import { DataTable, sortRows } from '../../components/DataTable';
import { ErrorNote, Grid2, PageSkeleton, Section, Stat, StatGrid } from '../../components/ui';
import { money, num } from '../../lib/format';
import { useRange } from '../../lib/searchState';
import type { ProviderUsage } from '../../lib/types';
import { useApi } from '../../lib/useApi';
import { NotFoundState } from '../../components/RouteError';
import { PROVIDERS, type Provider } from '../../lib/types';
import { featureLabel, shownFeatures } from '../../lib/features';

type ModelRow = ProviderUsage['byModel'][number];

export default function UsageProvider() {
  const { provider = '' } = useParams();
  const { from, to } = useRange();
  const valid = PROVIDERS.includes(provider as Provider);
  const { data, error, loading, reload } = useApi<ProviderUsage>(valid ? `/admin/usage/providers/${provider}` : null, { from, to });
  const [sort, setSort] = useState('-costUsd');

  if (!valid) return <NotFoundState title="No such provider" body="Usage is split by Anthropic, OpenAI, Fantastic Jobs and Other." back={{ to: '/usage', label: 'Back to usage' }} />;
  if (!data) return loading ? <PageSkeleton /> : <ErrorNote error={error} onRetry={reload} />;
  const tokens = data.byModel.reduce((s, m) => s + m.inputTokens + m.outputTokens, 0);
  // Fantastic Jobs bills a monthly plan, not tokens: what is logged per day is the value of the jobs pulled
  const fantastic = provider === 'fantastic';
  // the total of Fantastic is the plan's share, so its value comes on its own
  const cost = fantastic ? (data.fantastic?.jobsPulledValueUsd ?? null) : data.totalCostUsd;
  return (
    <>
      <ErrorNote error={error} onRetry={reload} />
      <StatGrid guide="provider-stats">
        <Stat
          label={fantastic ? 'Value of jobs pulled' : `${providerLabel(provider)} cost`}
          value={money(cost)}
          hint={fantastic ? 'Inside the plan, not extra' : undefined}
        />
        <Stat label="Events" value={num(data.events)} />
        <Stat label="Cost per event" value={money(cost === null ? null : data.events ? cost / data.events : 0)} />
        <Stat guide="provider-tokens" label="Tokens" value={fantastic ? '—' : num(tokens)} hint={fantastic ? 'Billed per job, not tokens' : 'Input + output'} />
      </StatGrid>
      <Grid2>
        <Section title={fantastic ? 'Value of jobs pulled, per day' : 'Cost per day'} guide="cost-per-day" wide>
          <DayChart data={data.byDay} x="day" y="costUsd" name="Cost" />
        </Section>
        {!fantastic && (
        <Section title="By model" guide="by-model" wide>
          <DataTable<ModelRow>
            rows={sortRows(data.byModel, sort, (r, f) => r[f as keyof ModelRow])}
            rowKey={(r) => r.model}
            sort={sort}
            onSort={setSort}
            empty="No calls in this range."
            columns={[
              { key: 'model', header: 'Model', sort: 'model', render: (r) => <span className="font-medium">{r.model}</span> },
              { key: 'cost', header: 'Cost', sort: 'costUsd', align: 'right', render: (r) => money(r.costUsd) },
              { key: 'events', header: 'Events', sort: 'events', align: 'right', render: (r) => num(r.events) },
              { key: 'in', header: 'Input tokens', sort: 'inputTokens', align: 'right', hideOnMobile: true, render: (r) => num(r.inputTokens) },
              { key: 'out', header: 'Output tokens', sort: 'outputTokens', align: 'right', hideOnMobile: true, render: (r) => num(r.outputTokens) },
            ]}
          />
        </Section>
        )}
        <Section title="By feature" guide="by-feature">
          <BarList
            items={shownFeatures(data.byFeature)
              .sort((a, b) => b.costUsd - a.costUsd)
              .slice(0, 12)
              .map((f) => ({ key: f.feature, label: featureLabel(f.feature), value: f.costUsd, sub: `${num(f.events)} ev.` }))}
          />
        </Section>
        <Section
          guide="top-users"
          title="Top users"
          actions={
            data.topUsers.length > 10 && (
              <Link to={`/users?sort=-costUsd`} className="text-sm font-semibold text-primary hover:underline">
                All users →
              </Link>
            )
          }
        >
          <DataTable
            rows={data.topUsers.slice(0, 10)}
            rowKey={(r) => r.userId}
            empty="No users in this range."
            columns={[
              {
                key: 'email',
                header: 'User',
                render: (r) => (
                  <Link className="font-medium text-primary hover:underline" to={`/users/${r.userId}`}>
                    {r.email}
                  </Link>
                ),
              },
              { key: 'cost', header: 'Cost', align: 'right', render: (r) => money(r.costUsd) },
              { key: 'events', header: 'Events', align: 'right', render: (r) => num(r.events) },
            ]}
          />
        </Section>
      </Grid2>
    </>
  );
}
