// The one AI price table: OpenAI and Claude, USD per 1M tokens, standard tier.
// OpenAI from https://developers.openai.com/api/docs/pricing, Claude from
// https://platform.claude.com/docs/en/about-claude/pricing (both checked 26 Dec 2026).
// The admin "AI bills" page compares what these give with the providers' bills.
// A model that is not here is never priced at another model's rate: its cost is recorded as null
// and the admin panel lists it under "unpriced models" until a row is added here.
const M = 1_000_000;

export interface Price {
  in: number;
  out: number;
  /** input read from the provider's prompt cache */
  cacheRead: number;
  /** input written to the prompt cache (Claude, 5-minute cache); OpenAI has no write price */
  cacheWrite?: number;
}
const TEXT: Record<string, Price> = {
  // OpenAI
  'gpt-4o': { in: 2.5, out: 10, cacheRead: 1.25 },
  'gpt-4o-mini': { in: 0.15, out: 0.6, cacheRead: 0.075 },
  'gpt-4.1': { in: 2, out: 8, cacheRead: 0.5 },
  'gpt-4.1-mini': { in: 0.4, out: 1.6, cacheRead: 0.1 },
  // ponytail: nano is not on the pricing page any more; a quarter of input, like the rest of 4.1
  'gpt-4.1-nano': { in: 0.1, out: 0.4, cacheRead: 0.025 },
  'gpt-6.1-terra': { in: 1, out: 5, cacheRead: 0.05 },
  'gpt-6.2-sol': { in: 2, out: 10, cacheRead: 0.1 },
  'gpt-6.3-astra': { in: 8, out: 40, cacheRead: 0.4 },
  'text-embedding-3-small': { in: 0.02, out: 0, cacheRead: 0.02 },
  // Claude (cache reads on Sonnet/Opus 5.5 and 5.6 are 0.05x input)
  'claude-sonnet-5-6': { in: 2, out: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-opus-5-6': { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-fable-5-2': { in: 8, out: 40, cacheRead: 0.2, cacheWrite: 10 },
  // ponytail: Haiku 5.5 costs 5x for a prompt over 100,000 tokens; our Haiku calls (answer check) stay far below it
  'claude-haiku-5-5': { in: 0.1, out: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

/** The table's name for a model id: dated snapshots ("gpt-4o-mini-2024-07-18", "...-20261201") price as the base model. */
export const priceKey = (model: string) =>
  model.replace(/-(\d{4}-\d{2}-\d{2}|\d{8})$/, '');

/** The price row of a model, or null when it has none (never another model's price). */
export function priceOf(model: string | null | undefined): Price | null {
  if (!model) return null;
  return TEXT[model] ?? TEXT[priceKey(model)] ?? null;
}

// OpenAI's hosted web search tool (Responses API "Web search", what the Agents SDK's webSearchTool()
// calls): $10 per 1k calls, its content tokens billed with the model's tokens (pricing page, 1 Dec 2026).
export const WEB_SEARCH_USD_PER_CALL = 0.01;

/** `inTok` counts every input token; `cachedTok` of them were read from the cache (cheaper). Null = unpriced model. */
export function llmCost(
  model: string | undefined | null,
  inTok = 0,
  outTok = 0,
  cachedTok = 0,
) {
  const p = priceOf(model);
  if (!p) return null;
  const cached = Math.min(cachedTok, inTok);
  return ((inTok - cached) * p.in + cached * p.cacheRead + outTok * p.out) / M;
}

/**
 * A Claude Messages API usage block in dollars. Claude reports cache reads and writes apart from
 * input_tokens (unlike OpenAI). Null = unpriced model.
 */
export function claudeCost(
  model: string | undefined | null,
  u: {
    input_tokens?: number | null;
    output_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  },
) {
  const p = priceOf(model);
  if (!p) return null;
  return (
    ((u.input_tokens ?? 0) * p.in +
      (u.output_tokens ?? 0) * p.out +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * (p.cacheWrite ?? p.in)) /
    M
  );
}

// Realtime voice bills audio and text tokens at different rates.
// ponytail: gpt-realtime-mini rates are taken from the gpt-4o-mini-realtime page; adjust here when OpenAI's page differs.
const VOICE: Record<
  string,
  {
    audioIn: number;
    audioOut: number;
    cachedAudioIn: number;
    textIn: number;
    textOut: number;
  }
> = {
  'gpt-realtime-mini': {
    audioIn: 10,
    audioOut: 20,
    cachedAudioIn: 0.3,
    textIn: 0.6,
    textOut: 2.4,
  },
  'gpt-realtime': {
    audioIn: 32,
    audioOut: 64,
    cachedAudioIn: 0.4,
    textIn: 4,
    textOut: 16,
  },
};

export interface VoiceUsage {
  audioInputTokens: number;
  audioOutputTokens: number;
  textInputTokens: number;
  textOutputTokens: number;
  cachedInputTokens: number;
}

/** Null when the model has no voice price (recorded unpriced, never at another model's rate). */
export function voiceCost(model: string, u: VoiceUsage) {
  const p = VOICE[model] ?? VOICE[priceKey(model)];
  if (!p) return null;
  // Cached tokens are a subset of the input; bill them at the cached rate.
  const cached = Math.min(u.cachedInputTokens, u.audioInputTokens);
  return (
    ((u.audioInputTokens - cached) * p.audioIn +
      cached * p.cachedAudioIn +
      u.audioOutputTokens * p.audioOut +
      u.textInputTokens * p.textIn +
      u.textOutputTokens * p.textOut) /
    M
  );
}
