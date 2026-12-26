import Anthropic from '@anthropic-ai/sdk';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { recordUsage } from '../usage/usage';

// The AI check of the answers the seeker typed on Plato (owner 26 Dec): ONE request for every answer of a submit, not
// one per question. Each answer goes with its question, why it was asked, the field's kind / choices / limits, the
// job and the form page, and comes back ok, fixed (reshaped to fit that field: "three years" -> "3", "yes I can" ->
// "Yes") or wrong (a short reason and a suggestion). No CV or profile goes with it, the output is capped, and a
// question + answer + field kind checked before is not asked again (cache). The free checks (answer-rules.ts) ran first.

export const ANSWER_CHECK_CLIENT = 'ANSWER_CHECK_CLIENT';
const MODEL = () => process.env.ANSWER_CHECK_MODEL ?? 'claude-haiku-5-5';
// USD per 1M tokens (the same as the v3 engine's table for this model)
const PRICE: Record<string, { in: number; out: number }> = {
  'claude-haiku-5-5': { in: 0.1, out: 0.5 },
  'claude-sonnet-5-5': { in: 2, out: 10 },
};
const CACHE_MAX = 2000;

export interface CheckItem {
  id: string; // the caller's own id for this answer (a job's question)
  question: string;
  why?: string;
  place?: string; // which field it is, in words
  type: string;
  options?: string[];
  input?: string;
  min?: string;
  max?: string;
  maxLength?: number;
  job?: string; // "Title at Company"
  page?: string; // the form page it is on
  answer: string;
}
export type Verdict =
  | { verdict: 'ok' }
  | { verdict: 'fixed'; value: string }
  | { verdict: 'wrong'; reason: string; suggestion?: string };

const SYSTEM = `You check answers a job seeker typed for job application form fields, before Plato types them into the forms.
For each answer decide:
- "ok": it fits the field as written.
- "fixed": it means a valid answer but must be reshaped to fit the field: give "value" exactly as the field should hold it (a number of years "3" for "three years", "Yes" for "yes I can", one of the options exactly as written, a single number when the field wants one number and the seeker gave a range: take the middle, a date as yyyy-mm-dd). Never invent facts the seeker did not give.
- "wrong": it does not answer the question, cannot fit the field, or is clearly a mistake. Give "reason" (one short sentence, plain words, to the seeker) and "tip" (what to write instead, e.g. "Try 30").
Respect the field's type, options and limits. Answer in the language of the question. JSON only.`;
const SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          i: { type: 'integer' },
          v: { type: 'string', enum: ['ok', 'fixed', 'wrong'] },
          value: { type: 'string' },
          reason: { type: 'string' },
          tip: { type: 'string' },
        },
        required: ['i', 'v'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
};

const norm = (s?: string) =>
  (s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** Same question, same answer, same kind of field: the same verdict. */
export const checkKey = (x: CheckItem) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        norm(x.question),
        x.type,
        (x.options ?? []).map(norm).sort(),
        x.input ?? '',
        x.min ?? '',
        x.max ?? '',
        x.maxLength ?? 0,
        x.answer.trim(),
      ]),
    )
    .digest('hex');

@Injectable()
export class AnswerCheckService {
  private readonly log = new Logger('AnswerCheck');
  private readonly cache = new Map<string, Verdict>();
  private own?: Pick<Anthropic, 'messages'>;
  constructor(
    @Optional()
    @Inject(ANSWER_CHECK_CLIENT)
    private readonly injected?: Pick<Anthropic, 'messages'>,
  ) {}
  private get client() {
    return this.injected ?? (this.own ??= new Anthropic());
  }

  /** Every answer's verdict, by its id. One model call at most; when the model cannot be reached the answers pass as
   * typed (they already passed the free checks): a check that fails is never a reason to hold the seeker back. */
  async check(
    items: CheckItem[],
    who: { jobSeekerId: string },
  ): Promise<Map<string, Verdict>> {
    const out = new Map<string, Verdict>();
    const ask: { key: string; item: CheckItem }[] = [];
    for (const item of items) {
      const key = checkKey(item);
      const hit = this.cache.get(key);
      if (hit) out.set(item.id, hit);
      else if (!ask.some((a) => a.key === key)) ask.push({ key, item });
    }
    if (ask.length) {
      const got = await this.ask(
        ask.map((a) => a.item),
        who,
      ).catch((e: Error) => {
        this.log.warn(
          `answer check failed, answers pass as typed: ${e.message}`,
        );
        return null;
      });
      ask.forEach((a, i) => {
        const v = got?.[i];
        if (!v) return;
        this.cache.delete(a.key);
        this.cache.set(a.key, v);
        if (this.cache.size > CACHE_MAX)
          this.cache.delete(this.cache.keys().next().value);
      });
      for (const item of items) {
        if (out.has(item.id)) continue;
        const i = ask.findIndex((a) => a.key === checkKey(item));
        out.set(item.id, got?.[i] ?? { verdict: 'ok' });
      }
    }
    return out;
  }

  private async ask(
    items: CheckItem[],
    who: { jobSeekerId: string },
  ): Promise<(Verdict | undefined)[]> {
    const model = MODEL();
    const answers = items.map((x, i) => ({
      i,
      q: x.question.slice(0, 300),
      ...(x.why && { why: x.why.slice(0, 200) }),
      ...(x.place && { field: x.place.slice(0, 200) }),
      type: x.input ?? x.type,
      ...(x.options?.length && { opts: x.options.slice(0, 20) }),
      ...(x.min && { min: x.min }),
      ...(x.max && { max: x.max }),
      ...(x.maxLength && { len: x.maxLength }),
      ...(x.job && { job: x.job.slice(0, 120) }),
      ...(x.page && { page: x.page.slice(0, 80) }),
      a: x.answer.slice(0, 1000),
    }));
    const r = await this.client.messages.create({
      model,
      max_tokens: Math.min(4000, 200 + 90 * items.length),
      system: SYSTEM,
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: JSON.stringify({ answers }) }],
    } as Anthropic.MessageCreateParamsNonStreaming);
    const p = PRICE[model] ?? PRICE['claude-sonnet-5-5'];
    recordUsage({
      feature: 'extension.answer-check',
      model,
      input_tokens: r.usage.input_tokens,
      output_tokens: r.usage.output_tokens,
      cost_usd:
        (r.usage.input_tokens * p.in + r.usage.output_tokens * p.out) / 1e6,
      meta: { answers: items.length, job_seeker_id: who.jobSeekerId },
    });
    const text = r.content.find(
      (b): b is Anthropic.TextBlock => b.type === 'text',
    )?.text;
    if (!text) throw new Error(`no answer (${r.stop_reason})`);
    const parsed = JSON.parse(text) as {
      results?: {
        i: number;
        v: string;
        value?: string;
        reason?: string;
        tip?: string;
      }[];
    };
    const res: (Verdict | undefined)[] = items.map(() => undefined);
    for (const x of parsed.results ?? []) {
      if (!(x.i >= 0 && x.i < items.length)) continue;
      if (x.v === 'fixed' && x.value?.trim())
        res[x.i] = { verdict: 'fixed', value: x.value.trim().slice(0, 2000) };
      else if (x.v === 'wrong')
        res[x.i] = {
          verdict: 'wrong',
          reason: (
            x.reason?.trim() || 'This answer does not fit the field.'
          ).slice(0, 300),
          ...(x.tip?.trim() && { suggestion: x.tip.trim().slice(0, 200) }),
        };
      else if (x.v === 'ok') res[x.i] = { verdict: 'ok' };
    }
    return res;
  }
}
