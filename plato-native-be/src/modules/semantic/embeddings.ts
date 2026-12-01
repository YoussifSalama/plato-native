import { recordUsage } from '../usage/usage';

// One vector per text, from OpenAI's small embedding model, cut to 512 dimensions
// (the model is trained so a shorter prefix keeps its meaning; a third of the storage).
export const EMBED_MODEL = 'text-embedding-3-small';
export const EMBED_DIMS = 512;
// $0.02 per 1M input tokens (OpenAI list price, Dec 2026).
const USD_PER_TOKEN = 0.02 / 1_000_000;
const BATCH = 96;

/** Embeds texts in batches; the i-th vector belongs to the i-th text. Throws on an API error. */
export async function embed(
  texts: string[],
  feature = 'semantic.embed',
): Promise<number[][]> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error('OPENAI_API_KEY is not set');
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const input = texts.slice(i, i + BATCH).map((t) => t.slice(0, 6000) || ' ');
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: EMBED_MODEL,
        input,
        dimensions: EMBED_DIMS,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok)
      throw new Error(
        `embeddings ${res.status}: ${(await res.text()).slice(0, 200)}`,
      );
    const body = (await res.json()) as {
      data: { index: number; embedding: number[] }[];
      usage?: { prompt_tokens?: number };
    };
    for (const d of body.data.sort((a, b) => a.index - b.index))
      out.push(d.embedding);
    const tokens = body.usage?.prompt_tokens ?? 0;
    recordUsage({
      feature,
      model: EMBED_MODEL,
      input_tokens: tokens,
      cost_usd: tokens * USD_PER_TOKEN,
      meta: { texts: input.length },
    });
  }
  return out;
}

/** pgvector's text form of a vector: "[0.1,0.2,…]". */
export const toPgVector = (v: number[]) => `[${v.join(',')}]`;
