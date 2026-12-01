// USD per 1M tokens, standard tier, from https://developers.openai.com/api/docs/pricing
// (checked 1 Dec 2026). The admin "AI bills" page compares what these give with OpenAI's bill.
const M = 1_000_000;

interface Price {
  in: number;
  out: number;
  cached: number; // input read from OpenAI's prompt cache
}
const TEXT: Record<string, Price> = {
  'gpt-4o': { in: 2.5, out: 10, cached: 1.25 },
  'gpt-4.1': { in: 2, out: 8, cached: 0.5 },
  'gpt-4.1-mini': { in: 0.4, out: 1.6, cached: 0.1 },
  // ponytail: nano is not on the pricing page any more; a quarter of input, like the rest of 4.1
  'gpt-4.1-nano': { in: 0.1, out: 0.4, cached: 0.025 },
};

// OpenAI's hosted web search tool (Responses API "Web search", what the Agents SDK's webSearchTool()
// calls): $10 per 1k calls, its content tokens billed with the model's tokens (pricing page, 1 Dec 2026).
export const WEB_SEARCH_USD_PER_CALL = 0.01;

/** `inTok` counts every input token; `cachedTok` of them were read from the cache (cheaper). */
export function llmCost(
  model: string | undefined,
  inTok = 0,
  outTok = 0,
  cachedTok = 0,
) {
  const p = model && TEXT[model];
  if (!p) return null;
  const cached = Math.min(cachedTok, inTok);
  return ((inTok - cached) * p.in + cached * p.cached + outTok * p.out) / M;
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

export function voiceCost(model: string, u: VoiceUsage) {
  const p = VOICE[model] ?? VOICE['gpt-realtime-mini'];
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
