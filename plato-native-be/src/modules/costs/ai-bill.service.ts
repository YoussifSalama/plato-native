import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { tzDay } from '../usage/tz';
import { UsageRollupService } from '../usage/usage-rollup.service';
import { ejDate, providerOf, type Range } from '../usage/usage-stats';
import {
  AI_PROVIDERS,
  anthropicCostRows,
  anthropicUsageRows,
  compare,
  normModel,
  openaiCostRows,
  openaiUsageRows,
  parseBillFile,
  sumRows,
  type AiProvider,
  type BillRow,
  type OursRow,
} from './ai-bills';
import { job, jobFailed } from '../health/jobs';

// AI bill check (docs/pricing/05-ai-bill-check.md). Once a day, and on demand, reads what OpenAI
// and Anthropic billed per day and model from their admin APIs into provider_bill_days; until a key
// exists a super admin uploads the dashboard's export instead. Read only against the providers;
// seekers' balances never change. The admin keys never leave this file: not logged, not returned.
const EVERY_MS = 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const PULL_DAYS = 31; // Anthropic's analytics API spans at most 31 days a request
const TIMEOUT_MS = 30_000;
// Claude Sonnet 5.5 cache reads cost $0.10 per 1M tokens; until 1 Dec 2026 we priced them at $0.20.
const SONNET = 'claude-sonnet-5-5';
const OLD_CACHE_READ = 0.2;
const CACHE_READ = 0.1;

const keyOf = (p: AiProvider) =>
  (p === 'openai'
    ? process.env.OPENAI_ADMIN_KEY
    : process.env.ANTHROPIC_ADMIN_KEY
  )?.trim() || null;

export const uploadSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  fileName: z.string().trim().min(1).max(200),
  text: z.string().max(10_000_000),
  save: z.boolean().default(false),
});

type Page = { has_more?: boolean; next_page?: string | null };
type LastPull = { at: string; days?: number; error?: string };

@Injectable()
export class AiBillService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AiBills');
  private timers: NodeJS.Timeout[] = [];
  private running = false;
  private last: Partial<Record<AiProvider, LastPull>> = {};

  constructor(
    private readonly prisma: PrismaService,
    private readonly rollup: UsageRollupService,
  ) {}

  onModuleInit() {
    if (process.env.AI_BILL_CHECK === 'off') return;
    const run = job('ai-bills', EVERY_MS, () => this.run());
    const first = setTimeout(run, 90_000);
    const loop = setInterval(run, EVERY_MS);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }

  /** Which providers have a key, and how the last pull went. No key material. */
  status() {
    return Object.fromEntries(
      AI_PROVIDERS.map((p) => [
        p,
        { key: !!keyOf(p), last: this.last[p] ?? null },
      ]),
    ) as Record<AiProvider, { key: boolean; last: LastPull | null }>;
  }

  /** One pass: the old Claude cache price fixed (once), then every provider with a key pulled. */
  async run() {
    if (this.running) return this.status();
    this.running = true;
    try {
      await this.fixOldClaudeCachePrice().catch((e: Error) =>
        this.logger.warn(`Claude cache-price fix skipped: ${e.message}`),
      );
      for (const p of AI_PROVIDERS) {
        if (!keyOf(p)) continue;
        try {
          const days = await this.pull(p);
          this.last[p] = { at: new Date().toISOString(), days };
          this.logger.log(`AI bill pull: ${p} ${days} day(s)`);
        } catch (e) {
          // the message never holds the key: we only put status codes and the provider's text in it
          const error = (e as Error).message.slice(0, 300);
          this.last[p] = { at: new Date().toISOString(), error };
          jobFailed(`${p}: ${error}`);
          this.logger.warn(`AI bill pull: ${p} failed (${error})`);
        }
      }
      return this.status();
    } finally {
      this.running = false;
    }
  }

  // ---------- providers ----------

  private async get(url: URL, headers: Record<string, string>) {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok)
      throw new Error(
        `${url.pathname} ${res.status} ${(await res.text()).slice(0, 200)}`,
      );
    return (await res.json()) as unknown;
  }

  /** Every page of one endpoint (both providers page with `page` = the last `next_page`). */
  private async pages(
    url: URL,
    headers: Record<string, string>,
  ): Promise<unknown[]> {
    const out: unknown[] = [];
    for (let i = 0; i < 50; i++) {
      const page = (await this.get(url, headers)) as Page;
      out.push(page);
      if (!page.has_more || !page.next_page) break;
      url.searchParams.set('page', page.next_page);
    }
    return out;
  }

  /** Pulls the last PULL_DAYS whole UTC days and stores them. Returns the days stored. */
  async pull(p: AiProvider, now = new Date()): Promise<number> {
    const key = keyOf(p);
    if (!key) throw new Error(`no ${p} admin key`);
    const end = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS); // today 00:00 UTC
    const start = new Date(end.getTime() - PULL_DAYS * DAY_MS);
    const rows =
      p === 'openai'
        ? await this.pullOpenai(key, start, end)
        : await this.pullAnthropic(key, start, end);
    // A day with no spend has no rows: store a zero line, so it reads "billed $0", not "not billed yet".
    const days = new Set(rows.map((r) => r.day));
    for (let t = start.getTime(); t < end.getTime(); t += DAY_MS) {
      const day = new Date(t).toISOString().slice(0, 10);
      if (!days.has(day)) rows.push({ day, model: '', usd: 0 });
    }
    // The API's figures for these days replace the last pull's whole (a renamed line item leaves nothing stale).
    await this.prisma.providerBillDay.deleteMany({
      where: {
        provider: p,
        source: 'api',
        day: { in: [...days, ...rows.map((r) => r.day)] },
      },
    });
    await this.store(p, rows, 'api');
    return PULL_DAYS;
  }

  // OpenAI admin API (developers.openai.com/api/reference/resources/admin/subresources/organization/
  // subresources/usage): GET /v1/organization/costs and /v1/organization/usage/{completions,embeddings},
  // Bearer admin key, start_time/end_time in Unix seconds, 1d buckets, `page` cursor.
  private async pullOpenai(key: string, start: Date, end: Date) {
    const headers = { Authorization: `Bearer ${key}` };
    const url = (path: string, groupBy: string) => {
      const u = new URL(`https://api.openai.com/v1/organization/${path}`);
      u.searchParams.set('start_time', String(start.getTime() / 1000));
      u.searchParams.set('end_time', String(end.getTime() / 1000));
      u.searchParams.set('bucket_width', '1d');
      u.searchParams.set('limit', String(PULL_DAYS));
      u.searchParams.append('group_by', groupBy);
      for (const id of (process.env.OPENAI_BILL_PROJECT_IDS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean))
        u.searchParams.append('project_ids', id);
      return u;
    };
    const [costs, completions, embeddings] = await Promise.all([
      this.pages(url('costs', 'line_item'), headers),
      this.pages(url('usage/completions', 'model'), headers),
      this.pages(url('usage/embeddings', 'model'), headers),
    ]);
    return sumRows([
      ...costs.flatMap(openaiCostRows),
      ...completions.flatMap(openaiUsageRows),
      ...embeddings.flatMap(openaiUsageRows),
    ]);
  }

  // Anthropic Usage and Cost Analytics API (platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api):
  // GET /v1/organizations/analytics/{cost,usage}, x-api-key admin key, the beta header, 1d buckets.
  private async pullAnthropic(key: string, start: Date, end: Date) {
    const headers = {
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'analytics-usage-cost-2026-08-24',
    };
    const url = (path: string) => {
      const u = new URL(
        `https://api.anthropic.com/v1/organizations/analytics/${path}`,
      );
      u.searchParams.set('starting_at', start.toISOString());
      u.searchParams.set('ending_at', end.toISOString());
      u.searchParams.set('time_bucket_width', '1d');
      u.searchParams.append('group_by[]', 'model');
      u.searchParams.set('limit', '1000');
      return u;
    };
    const [cost, usage] = await Promise.all([
      this.pages(url('cost'), headers),
      this.pages(url('usage'), headers),
    ]);
    return sumRows([
      ...cost.flatMap(anthropicCostRows),
      ...usage.flatMap(anthropicUsageRows),
    ]);
  }

  private async store(
    provider: AiProvider,
    rows: BillRow[],
    source: 'api' | 'upload',
    fileName?: string,
  ) {
    for (const r of rows) {
      const data = {
        usd: r.usd,
        input_tokens: r.input_tokens ?? null,
        output_tokens: r.output_tokens ?? null,
        cached_input_tokens: r.cached_input_tokens ?? null,
        cache_write_tokens: r.cache_write_tokens ?? null,
        file_name: fileName ?? null,
      };
      await this.prisma.providerBillDay.upsert({
        where: {
          provider_day_model_source: {
            provider,
            day: r.day,
            model: r.model,
            source,
          },
        },
        create: { provider, day: r.day, model: r.model, source, ...data },
        update: data,
      });
    }
  }

  // ---------- upload ----------

  /** Reads an export file; with `save` stores it. Super admin only (controller). */
  async upload(body: unknown) {
    const p = uploadSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues);
    const { provider, fileName, text, save } = p.data;
    const parsed = parseBillFile(provider, fileName, text);
    if (save) {
      if (!parsed.rows.length)
        throw new BadRequestException(
          'Nothing to save: no rows were read from the file.',
        );
      await this.store(provider, parsed.rows, 'upload', fileName);
    }
    const days = new Set(parsed.rows.map((r) => r.day));
    return {
      saved: save,
      provider,
      fileName,
      ...parsed,
      totals: {
        rows: parsed.rows.length,
        days: days.size,
        usd: parsed.rows.reduce((s, r) => s + r.usd, 0),
        from: [...days].sort()[0] ?? null,
        to: [...days].sort().at(-1) ?? null,
      },
    };
  }

  // ---------- the comparison ----------

  /** Ours against the bill for one provider, by UTC day and model, over the range. */
  async compare(provider: AiProvider, range: Range) {
    const fromDay = range.from.toISOString().slice(0, 10);
    const toDay = range.to.toISOString().slice(0, 10);
    const stored = await this.prisma.providerBillDay.findMany({
      where: { provider, day: { gte: fromDay, lte: toDay } },
    });
    // Per day, the API's figures replace an upload's.
    const apiDays = new Set(
      stored.filter((r) => r.source === 'api').map((r) => r.day),
    );
    const bill = stored
      .filter((r) => r.source === 'api' || !apiDays.has(r.day))
      .filter((r) => r.model !== '' || r.usd !== 0)
      .map((r) => ({
        day: r.day,
        model: r.model,
        usd: r.usd,
        input_tokens: r.input_tokens ?? undefined,
        output_tokens: r.output_tokens ?? undefined,
        cached_input_tokens: r.cached_input_tokens ?? undefined,
        cache_write_tokens: r.cache_write_tokens ?? undefined,
        source: r.source,
      }));
    const billDays = new Set(stored.map((r) => r.day));
    // whole UTC days, as the bills count them
    const utc = {
      from: new Date(`${fromDay}T00:00:00.000Z`),
      to: new Date(`${toDay}T23:59:59.999Z`),
    };
    const result = compare(await this.ours(provider, utc), bill, billDays);
    const uploads = [
      ...new Set(
        stored
          .filter((r) => r.source === 'upload')
          .map((r) => r.file_name ?? ''),
      ),
    ].filter(Boolean);
    return { provider, ...result, uploads, status: this.status()[provider] };
  }

  /** Our recorded cost and tokens per UTC day and model for one provider (bills count UTC days). */
  async ours(provider: AiProvider, range: Range): Promise<OursRow[]> {
    const rows = (await this.prisma.usageEvent.aggregateRaw({
      pipeline: [
        {
          $match: {
            created_at: { $gte: ejDate(range.from), $lte: ejDate(range.to) },
          },
        },
        {
          $group: {
            _id: {
              day: {
                $dateToString: { format: '%Y-%m-%d', date: '$created_at' },
              },
              model: '$model',
            },
            usd: { $sum: { $ifNull: ['$cost_usd', 0] } },
            input: { $sum: { $ifNull: ['$input_tokens', 0] } },
            output: { $sum: { $ifNull: ['$output_tokens', 0] } },
            cached: {
              $sum: {
                $add: [
                  { $ifNull: ['$meta.cached_input_tokens', 0] },
                  { $ifNull: ['$meta.cache_read', 0] },
                ],
              },
            },
          },
        },
      ],
    })) as unknown as {
      _id: { day: string; model: string | null };
      usd: number;
      input: number;
      output: number;
      cached: number;
    }[];
    const merged = new Map<string, OursRow>();
    for (const r of rows) {
      if (providerOf({ model: r._id.model }) !== provider) continue;
      const model = normModel(r._id.model);
      const k = `${r._id.day}|${model}`;
      const cur = merged.get(k);
      merged.set(k, {
        day: r._id.day,
        model,
        usd: (cur?.usd ?? 0) + r.usd,
        input_tokens: (cur?.input_tokens ?? 0) + r.input,
        output_tokens: (cur?.output_tokens ?? 0) + r.output,
        cached_input_tokens: (cur?.cached_input_tokens ?? 0) + r.cached,
      });
    }
    return [...merged.values()];
  }

  // ---------- one-time fix ----------

  /**
   * Claude Sonnet 5.5 apply steps recorded before 1 Dec 2026 priced cache reads at $0.20 per 1M
   * tokens instead of $0.10. Those rows (no meta.cache_read_price) get $0.10 x their cache reads
   * taken off, once, and the admin's daily totals are rebuilt for their days. Seekers untouched.
   */
  async fixOldClaudeCachePrice() {
    // ponytail: reads every v3 step row's meta; an index on meta.cache_read_price if this passes ~100k rows
    const rows = await this.prisma.usageEvent.findMany({
      where: { feature: 'extension.v3.turn', model: SONNET },
      select: { id: true, cost_usd: true, meta: true, created_at: true },
    });
    const days = new Set<string>();
    let fixed = 0;
    for (const r of rows) {
      const meta = (r.meta ?? {}) as Record<string, unknown>;
      if (meta.cache_read_price !== undefined) continue;
      const read = Number(meta.cache_read) || 0;
      const was = r.cost_usd ?? 0;
      const now = Math.max(
        0,
        was - (read * (OLD_CACHE_READ - CACHE_READ)) / 1e6,
      );
      await this.prisma.usageEvent.update({
        where: { id: r.id },
        data: {
          cost_usd: now,
          meta: {
            ...meta,
            cache_read_price: CACHE_READ,
            recorded_usd: was,
          },
        },
      });
      if (now !== was) days.add(tzDay(r.created_at));
      fixed++;
    }
    if (!fixed) return 0;
    const redone = await this.rollup.redo([...days]);
    this.logger.log(
      `Claude cache-price fix: ${fixed} apply step(s) repriced, ${redone} day(s) re-rolled`,
    );
    return fixed;
  }
}
