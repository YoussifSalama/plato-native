import {
  anthropicCostRows,
  anthropicUsageRows,
  compare,
  dayOf,
  normModel,
  openaiCostRows,
  parseBillFile,
} from './ai-bills';
import { llmCost } from '../usage/pricing';

it('names a model the same on both sides', () => {
  expect(normModel('gpt-4.1-mini-2025-04-14')).toBe('gpt-4.1-mini');
  expect(normModel(' Claude-Sonnet-5-5 ')).toBe('claude-sonnet-5-5');
  expect(normModel({})).toBe('');
  // OpenAI line items as the live bill wrote them on 1 Dec 2026
  expect(normModel('gpt-realtime-mini-2025-12-15 audio')).toBe(
    'gpt-realtime-mini',
  );
  expect(normModel('web search tool calls')).toBe('web search tool calls');
  expect(normModel('web_search')).toBe('web search tool calls');
});

it('reads a day from ISO, a bare date or Unix seconds, in UTC', () => {
  expect(dayOf('2026-11-14T00:00:00Z')).toBe('2026-11-14');
  expect(dayOf(1730419200)).toBe('2024-11-01');
  expect(dayOf('nope')).toBeNull();
});

it("reads OpenAI's costs by line item (USD) and Anthropic's cost in cents", () => {
  const oa = openaiCostRows({
    data: [
      {
        start_time: 1730419200,
        results: [
          {
            amount: { value: 0.06 },
            line_item: 'gpt-4.1-mini-2025-04-14, input',
          },
          {
            amount: { value: 0.04 },
            line_item: 'gpt-4.1-mini-2025-04-14, output',
          },
        ],
      },
    ],
  });
  expect(oa.map((r) => [r.model, r.usd])).toEqual([
    ['gpt-4.1-mini', 0.06],
    ['gpt-4.1-mini', 0.04],
  ]);
  expect(
    anthropicCostRows({
      data: [
        {
          starting_at: '2026-11-20T00:00:00Z',
          group: { model: 'claude-sonnet-5-5' },
          cost: { amount: '41280.000000' },
        },
      ],
    })[0].usd,
  ).toBeCloseTo(412.8);
  const u = anthropicUsageRows({
    data: [
      {
        starting_at: '2026-11-20T00:00:00Z',
        group: { model: 'claude-sonnet-5-5' },
        usage: {
          uncached_input_tokens: 100,
          cache_creation: {
            ephemeral_5m_input_tokens: 20,
            ephemeral_1h_input_tokens: 0,
          },
          cache_read_input_tokens: 1000,
          output_tokens: 50,
        },
      },
    ],
  })[0];
  // input counted as our usage events count it: uncached + written + read
  expect(u).toMatchObject({
    input_tokens: 1120,
    cached_input_tokens: 1000,
    cache_write_tokens: 20,
  });
});

it('an export CSV: columns found by their names, rows summed by day and model', () => {
  const csv = [
    'Date,Model,Input tokens,Cache read tokens,Output tokens,Total tokens,Cost (USD)',
    '2026-11-20,claude-sonnet-5-5,"1,000",500,200,1700,$0.50',
    '2026-11-20,claude-sonnet-5-5,0,0,100,100,0.25',
    ',claude-haiku-5-5,1,1,1,3,1',
  ].join('\n');
  const p = parseBillFile('anthropic', 'usage.csv', csv);
  expect(p.columns).toMatchObject({
    day: 'Date',
    model: 'Model',
    usd: 'Cost (USD)',
    cached_input_tokens: 'Cache read tokens',
  });
  expect(p.rows).toEqual([
    {
      day: '2026-11-20',
      model: 'claude-sonnet-5-5',
      usd: 0.75,
      input_tokens: 1000,
      output_tokens: 300,
      cached_input_tokens: 500,
      cache_write_tokens: undefined,
    },
  ]);
  expect(p.warnings).toEqual(['1 row(s) without a readable date skipped.']);
});

it('ours against the bill: >2% off is flagged; days not billed yet are not', () => {
  const ours = [
    {
      day: '2026-11-20',
      model: 'gpt-4.1-mini',
      usd: 1.1,
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
    },
    {
      day: '2026-11-21',
      model: 'gpt-4.1-mini',
      usd: 1.0,
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
    },
    {
      day: '2026-11-22',
      model: 'gpt-4.1-mini',
      usd: 9,
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
    },
  ];
  const bill = [
    { day: '2026-11-20', model: 'gpt-4.1-mini', usd: 1.0, source: 'api' },
    { day: '2026-11-21', model: 'gpt-4.1-mini', usd: 1.01, source: 'api' },
  ];
  const { rows, totals } = compare(
    ours,
    bill,
    new Set(['2026-11-20', '2026-11-21']),
  );
  expect(rows.map((r) => r.flagged)).toEqual([true, false, false]);
  expect(rows[2].billUsd).toBeNull();
  expect(totals.billUsd).toBeCloseTo(2.01);
  expect(totals.oursNotYetBilledUsd).toBe(9);
});

it('OpenAI cached input is priced at the cached rate', () => {
  // gpt-4.1-mini: $0.40 in, $0.10 cached, $1.60 out per 1M
  expect(llmCost('gpt-4.1-mini', 1_000_000, 0, 500_000)).toBeCloseTo(0.25);
  expect(llmCost('gpt-4.1-mini', 1_000_000, 1_000_000)).toBeCloseTo(2);
});
