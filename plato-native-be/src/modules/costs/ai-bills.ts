// AI bill check (docs/pricing/05-ai-bill-check.md): what OpenAI and Anthropic billed, day by day
// and model by model, read from their admin APIs or from an export file, and compared with the
// costs we recorded. Pure functions here; ai-bill.service.ts does the I/O.

export const AI_PROVIDERS = ['openai', 'anthropic'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** One provider, one UTC day, one model: what the bill says. */
export type BillRow = {
  day: string; // YYYY-MM-DD, UTC
  model: string;
  usd: number;
  input_tokens?: number;
  output_tokens?: number;
  cached_input_tokens?: number;
  cache_write_tokens?: number;
};

// Our model names that the bill writes differently.
const ALIASES: Record<string, string> = { web_search: 'web search tool calls' };

/**
 * Model names the same on both sides: lower case, no snapshot date, no line-item kind
 * ("gpt-4.1-mini-2025-04-14, input" and "gpt-realtime-mini-2025-12-15 audio" both read as the
 * model). A line item that is not a model ("web search tool calls") is kept whole.
 */
export function normModel(name: unknown): string {
  const s = txt(name).split(',')[0].trim().toLowerCase();
  const first = s.split(/\s+/)[0];
  const model = /^(gpt|o\d|text-|whisper|tts|dall-e|chatgpt|omni|claude)/.test(
    first,
  )
    ? first
    : s;
  const clean = model.replace(/[-@](\d{4}-\d{2}-\d{2}|\d{8})$/, '');
  return ALIASES[clean] ?? clean;
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);
// A cell or JSON value as text; objects are not text (never "[object Object]").
const txt = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

/** A bill's day from an ISO string, a bare date, or Unix seconds / milliseconds. */
export function dayOf(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v))
    return utcDay(new Date(v < 1e12 ? v * 1000 : v));
  const s = txt(v).trim();
  if (!s) return null;
  if (/^\d{9,13}$/.test(s)) return dayOf(Number(s));
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : utcDay(d);
}

/** Adds rows of the same day and model together. */
export function sumRows(rows: BillRow[]): BillRow[] {
  const by = new Map<string, BillRow>();
  const add = (a?: number, b?: number) =>
    a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
  for (const r of rows) {
    const k = `${r.day}|${r.model}`;
    const cur = by.get(k);
    by.set(
      k,
      cur
        ? {
            day: r.day,
            model: r.model,
            usd: cur.usd + r.usd,
            input_tokens: add(cur.input_tokens, r.input_tokens),
            output_tokens: add(cur.output_tokens, r.output_tokens),
            cached_input_tokens: add(
              cur.cached_input_tokens,
              r.cached_input_tokens,
            ),
            cache_write_tokens: add(
              cur.cache_write_tokens,
              r.cache_write_tokens,
            ),
          }
        : { ...r },
    );
  }
  return [...by.values()].sort(
    (a, b) => a.day.localeCompare(b.day) || a.model.localeCompare(b.model),
  );
}

// ---------- API responses (shapes from the providers' docs) ----------

const n = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);

/**
 * OpenAI GET /v1/organization/costs?group_by=line_item, daily buckets
 * (developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs):
 * data[].start_time (Unix s), data[].results[].amount.value (USD), results[].line_item
 * ("<model>, <token type>").
 */
export function openaiCostRows(page: unknown): BillRow[] {
  const data = (page as { data?: unknown[] })?.data ?? [];
  const rows: BillRow[] = [];
  for (const b of data as {
    start_time?: number;
    results?: { amount?: { value?: unknown }; line_item?: string | null }[];
  }[]) {
    const day = dayOf(b.start_time);
    if (!day) continue;
    for (const r of b.results ?? [])
      rows.push({
        day,
        model: normModel((r.line_item ?? '').split(',')[0]),
        usd: n(r.amount?.value),
      });
  }
  return rows;
}

/**
 * OpenAI GET /v1/organization/usage/{completions|embeddings}?group_by=model&bucket_width=1d (same
 * reference, methods/completions): results[].model, input_tokens (cached included),
 * input_cached_tokens, output_tokens. `usd` is 0: dollars come from the costs rows.
 */
export function openaiUsageRows(page: unknown): BillRow[] {
  const data = (page as { data?: unknown[] })?.data ?? [];
  const rows: BillRow[] = [];
  for (const b of data as {
    start_time?: number;
    results?: Record<string, unknown>[];
  }[]) {
    const day = dayOf(b.start_time);
    if (!day) continue;
    for (const r of b.results ?? [])
      rows.push({
        day,
        model: normModel(r.model),
        usd: 0,
        input_tokens: n(r.input_tokens),
        output_tokens: n(r.output_tokens),
        cached_input_tokens: n(r.input_cached_tokens),
      });
  }
  return rows;
}

/**
 * Anthropic GET /v1/organizations/analytics/cost?group_by[]=model&time_bucket_width=1d
 * (platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api): data[].starting_at,
 * data[].group.model, data[].cost.amount = cents as a decimal string.
 */
export function anthropicCostRows(page: unknown): BillRow[] {
  return (
    ((page as { data?: unknown[] })?.data ?? []) as {
      starting_at?: string;
      group?: { model?: string | null };
      cost?: { amount?: string };
    }[]
  ).flatMap((r) => {
    const day = dayOf(r.starting_at);
    return day
      ? [
          {
            day,
            model: normModel(r.group?.model),
            usd: n(r.cost?.amount) / 100,
          },
        ]
      : [];
  });
}

/**
 * Anthropic GET /v1/organizations/analytics/usage (same page): usage.uncached_input_tokens,
 * cache_creation.{ephemeral_5m,ephemeral_1h}_input_tokens, cache_read_input_tokens, output_tokens.
 * input_tokens here = all three input kinds, as our usage events count them.
 */
export function anthropicUsageRows(page: unknown): BillRow[] {
  return (
    ((page as { data?: unknown[] })?.data ?? []) as {
      starting_at?: string;
      group?: { model?: string | null };
      usage?: {
        uncached_input_tokens?: number;
        cache_creation?: Record<string, number>;
        cache_read_input_tokens?: number;
        output_tokens?: number;
      };
    }[]
  ).flatMap((r) => {
    const day = dayOf(r.starting_at);
    if (!day) return [];
    const u = r.usage ?? {};
    const write = Object.values(u.cache_creation ?? {}).reduce(
      (s, v) => s + n(v),
      0,
    );
    const read = n(u.cache_read_input_tokens);
    return [
      {
        day,
        model: normModel(r.group?.model),
        usd: 0,
        input_tokens: n(u.uncached_input_tokens) + write + read,
        output_tokens: n(u.output_tokens),
        cached_input_tokens: read,
        cache_write_tokens: write,
      },
    ];
  });
}

// ---------- Uploaded export files ----------

/** Minimal CSV: quoted fields, "" inside quotes, commas, CRLF. */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim())) out.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) out.push(row);
  return out;
}

type Col = keyof Omit<BillRow, 'model'> | 'model';
// Header words → our field. Checked in this order, so "cache read" is not taken as input.
const HEADERS: [Col, RegExp][] = [
  [
    'day',
    /^(date|day|usage.?date|start.?time|starting.?at|timestamp|bucket|period)/,
  ],
  ['model', /(^model|line.?item|^description$|^product$)/],
  ['cached_input_tokens', /(cache.?read|cached)/],
  ['cache_write_tokens', /(cache.?(write|creation))/],
  ['output_tokens', /output/],
  ['input_tokens', /(input|prompt)/],
  ['usd', /(cost|amount|usd|spend|price|total)/],
];

/** Which column holds what, from the header row. Unmatched columns are ignored. */
export function detectColumns(headers: string[]) {
  const found: Partial<Record<Col, number>> = {};
  headers.forEach((h, i) => {
    const k = h
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, ' ');
    if (!k) return;
    for (const [col, re] of HEADERS) {
      const tokens = /token/.test(k);
      // token counts only from "…tokens" columns; money never from one ("total tokens")
      if (col !== 'day' && col !== 'model' && col !== 'usd' && !tokens)
        continue;
      if (col === 'usd' && tokens) continue;
      if (re.test(k)) {
        // the first match wins; a "list amount" never replaces the billed "amount"
        if (found[col] === undefined && !(col === 'usd' && /list/.test(k)))
          found[col] = i;
        break;
      }
    }
  });
  return found;
}

const money = (v: unknown, header: string) => {
  const x = Number(txt(v).replace(/[$,\s]/g, '')) || 0;
  return /cent/i.test(header) ? x / 100 : x;
};

function fromTable(headers: string[], body: unknown[][]) {
  const cols = detectColumns(headers);
  const warnings: string[] = [];
  if (cols.day === undefined) warnings.push('No date column found.');
  if (cols.usd === undefined) warnings.push('No cost column found.');
  if (cols.model === undefined)
    warnings.push(
      'No model column: every row counts as one "all models" line.',
    );
  const rows: BillRow[] = [];
  let skipped = 0;
  for (const r of body) {
    const day = cols.day === undefined ? null : dayOf(r[cols.day]);
    if (!day) {
      skipped++;
      continue;
    }
    const tok = (c?: number) =>
      c === undefined ? undefined : n(txt(r[c]).replace(/,/g, ''));
    rows.push({
      day,
      model:
        cols.model === undefined
          ? 'all models'
          : normModel(txt(r[cols.model]).split(',')[0]),
      usd: cols.usd === undefined ? 0 : money(r[cols.usd], headers[cols.usd]),
      input_tokens: tok(cols.input_tokens),
      output_tokens: tok(cols.output_tokens),
      cached_input_tokens: tok(cols.cached_input_tokens),
      cache_write_tokens: tok(cols.cache_write_tokens),
    });
  }
  if (skipped)
    warnings.push(`${skipped} row(s) without a readable date skipped.`);
  const columns = Object.fromEntries(
    Object.entries(cols).map(([k, i]) => [k, headers[i]]),
  );
  return { rows: sumRows(rows), columns, warnings };
}

/** Flattens {a: {b: 1}} to {"a b": 1}, so nested JSON goes through the same header rules. */
function flat(o: unknown, pre = '', out: Record<string, unknown> = {}) {
  if (o && typeof o === 'object' && !Array.isArray(o))
    for (const [k, v] of Object.entries(o))
      flat(v, pre ? `${pre} ${k}` : k, out);
  else out[pre] = o;
  return out;
}

/**
 * Reads an exported usage or billing file: CSV, a JSON list of rows, or a saved API response
 * from either provider. Returns the rows by day and model, which columns were used, and warnings.
 */
export function parseBillFile(
  provider: AiProvider,
  name: string,
  text: string,
) {
  const t = text.replace(/^\uFEFF/, '').trim();
  if (!t) return { rows: [], columns: {}, warnings: ['The file is empty.'] };
  if (t.startsWith('{') || t.startsWith('[')) {
    let json: unknown;
    try {
      json = JSON.parse(t);
    } catch {
      return { rows: [], columns: {}, warnings: ['Not valid JSON.'] };
    }
    // a response saved from the providers' own APIs
    const data = (json as { data?: unknown[] })?.data;
    if (Array.isArray(data) && data.length) {
      const first = data[0] as Record<string, unknown>;
      if (provider === 'openai' && Array.isArray(first.results)) {
        const cost = (first.results as { object?: string }[]).some((r) =>
          String(r.object).includes('costs'),
        );
        const rows = cost ? openaiCostRows(json) : openaiUsageRows(json);
        return {
          rows: sumRows(rows),
          columns: { format: 'OpenAI API response' },
          warnings: [],
        };
      }
      if (
        provider === 'anthropic' &&
        first.group &&
        (first.cost || first.usage)
      ) {
        const rows = first.cost
          ? anthropicCostRows(json)
          : anthropicUsageRows(json);
        return {
          rows: sumRows(rows),
          columns: { format: 'Anthropic API response' },
          warnings: [],
        };
      }
    }
    const list = (Array.isArray(json) ? json : (data ?? [])).map((x) =>
      flat(x),
    );
    if (!list.length)
      return {
        rows: [],
        columns: {},
        warnings: ['No rows found in the JSON.'],
      };
    const headers = [...new Set(list.flatMap((r) => Object.keys(r)))];
    return fromTable(
      headers,
      list.map((r) => headers.map((h) => r[h])),
    );
  }
  const [headers, ...body] = parseCsv(t);
  if (!headers || !body.length)
    return {
      rows: [],
      columns: {},
      warnings: [
        `${name}: no header row and data rows found (CSV or JSON expected).`,
      ],
    };
  return fromTable(headers, body);
}

// ---------- Ours against the bill ----------

export type OursRow = {
  day: string;
  model: string;
  usd: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
};

export const DIFF_FLAG = 0.02; // off by more than 2% is flagged

export type CompareRow = {
  day: string;
  model: string;
  oursUsd: number;
  billUsd: number | null; // null = the bill has nothing for this day yet
  diffUsd: number | null;
  diffPct: number | null;
  flagged: boolean;
  source: string | null;
  ours: { input: number; output: number; cached: number };
  bill: {
    input?: number;
    output?: number;
    cached?: number;
    cacheWrite?: number;
  } | null;
};

/**
 * One row per day and model on either side. Days the bill does not cover yet (`billDays`) show
 * our cost only, unflagged, so data still on its way from the provider is not read as a mismatch.
 */
export function compare(
  ours: OursRow[],
  bill: (BillRow & { source: string })[],
  billDays: Set<string>,
) {
  const keys = new Set([
    ...ours.map((r) => `${r.day}|${r.model}`),
    ...bill.map((r) => `${r.day}|${r.model}`),
  ]);
  const o = new Map(ours.map((r) => [`${r.day}|${r.model}`, r]));
  const b = new Map(bill.map((r) => [`${r.day}|${r.model}`, r]));
  const rows: CompareRow[] = [...keys].sort().map((k) => {
    const [day, model] = k.split('|');
    const x = o.get(k);
    const y = b.get(k);
    const oursUsd = x?.usd ?? 0;
    const billUsd = y ? y.usd : billDays.has(day) ? 0 : null;
    const diffUsd = billUsd === null ? null : oursUsd - billUsd;
    const diffPct =
      billUsd === null || diffUsd === null
        ? null
        : billUsd > 0
          ? diffUsd / billUsd
          : oursUsd > 0
            ? 1
            : 0;
    return {
      day,
      model,
      oursUsd,
      billUsd,
      diffUsd,
      diffPct,
      // cents of rounding are never a finding
      flagged:
        diffPct !== null &&
        Math.abs(diffPct) > DIFF_FLAG &&
        Math.abs(diffUsd ?? 0) >= 0.01,
      source: y?.source ?? null,
      ours: {
        input: x?.input_tokens ?? 0,
        output: x?.output_tokens ?? 0,
        cached: x?.cached_input_tokens ?? 0,
      },
      bill: y
        ? {
            input: y.input_tokens,
            output: y.output_tokens,
            cached: y.cached_input_tokens,
            cacheWrite: y.cache_write_tokens,
          }
        : null,
    };
  });
  const covered = rows.filter((r) => r.billUsd !== null);
  const oursUsd = covered.reduce((s, r) => s + r.oursUsd, 0);
  const billUsd = covered.reduce((s, r) => s + (r.billUsd ?? 0), 0);
  return {
    rows,
    totals: {
      oursUsd,
      billUsd,
      diffUsd: oursUsd - billUsd,
      diffPct: billUsd > 0 ? (oursUsd - billUsd) / billUsd : null,
      daysCovered: billDays.size,
      oursNotYetBilledUsd: rows
        .filter((r) => r.billUsd === null)
        .reduce((s, r) => s + r.oursUsd, 0),
    },
  };
}
