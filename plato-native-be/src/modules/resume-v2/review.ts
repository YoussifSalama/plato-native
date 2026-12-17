import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import { metered } from '../usage/usage';
import { JdAnalysis } from './jd-analyzer';
import { skillsIn } from './terms';

// The JD Analyzer's only AI step: a small model reviews the order of the keywords the code found and
// names OR groups among them. It answers with numbers that point at the code's list, so it cannot add
// a keyword or rename one. Budget: 500 tokens in and out; the posting lines it sees are cut to fit.

export const REVIEW_MODEL = 'gpt-4o-mini';
const BUDGET = 500;
const MAX_OUT = 80;
// ~4 characters a token for English; the prompt is sized to stay under BUDGET - MAX_OUT.
const MAX_PROMPT_CHARS = (BUDGET - MAX_OUT) * 4 - 400; // minus the instructions

const out = z.object({
  order: z.array(z.number().int()),
  or_groups: z.array(z.array(z.number().int())),
});

const INSTRUCTIONS = `Rank job keywords for an ATS. Reply JSON only.
order: the keyword numbers, most important for this job first (all of them, each once).
or_groups: groups of keyword numbers the posting accepts as alternatives ("X or Y", "one of X, Y"). Empty if none.`;

export interface ReviewUsage {
  model: string;
  input_tokens: number;
  output_tokens: number;
}

export async function reviewKeywords(
  jd: JdAnalysis,
  description: string,
): Promise<{ jd: JdAnalysis; usage: ReviewUsage }> {
  const kws = jd.top_keywords;
  // Only the posting lines that name a skill: the requirements. Cut to the budget.
  let lines = description
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && skillsIn(l).length)
    .join('\n');
  if (lines.length > MAX_PROMPT_CHARS) lines = lines.slice(0, MAX_PROMPT_CHARS);
  const prompt = `Keywords:\n${kws.map((k, i) => `${i}. ${k}`).join('\n')}\n\nRequirements:\n${lines}`;

  const agent = new Agent({
    name: 'JD keyword review',
    instructions: INSTRUCTIONS,
    model: REVIEW_MODEL,
    outputType: out,
    modelSettings: { temperature: 0, maxTokens: MAX_OUT },
  });
  const result = metered(
    'resume_v2.jd_review',
    REVIEW_MODEL,
    await run(agent, prompt),
  );
  const usage = result.rawResponses.reduce(
    (u, r) => ({
      ...u,
      input_tokens: u.input_tokens + r.usage.inputTokens,
      output_tokens: u.output_tokens + r.usage.outputTokens,
    }),
    { model: REVIEW_MODEL, input_tokens: 0, output_tokens: 0 },
  );
  const r = result.finalOutput;
  if (!r) return { jd, usage };

  // Keep only valid numbers; anything the model left out keeps its code place at the end.
  const valid = (i: number) => Number.isInteger(i) && i >= 0 && i < kws.length;
  const order = [...new Set(r.order.filter(valid))];
  for (let i = 0; i < kws.length; i++) if (!order.includes(i)) order.push(i);
  // An OR group the model names is kept only if one posting line names all of them with "or",
  // "one of" or "either": "Azure DevOps & CI/CD" is both, not either (the model said otherwise once).
  const postingLines = description.split(/\r?\n/);
  const saysOr = (g: string[]) =>
    postingLines.some(
      (l) =>
        /\b(or|one of|either)\b/i.test(l) &&
        g.every((k) => skillsIn(l).includes(k)),
    );
  const groups = r.or_groups
    .map((g) => [...new Set(g.filter(valid))].map((i) => kws[i]))
    .filter(
      (g) => g.length >= 2 && g.every((k) => skillsIn(k).length) && saysOr(g),
    );
  const key = (g: string[]) => [...g].sort().join('|');
  const or_groups = [...jd.or_groups];
  for (const g of groups)
    if (!or_groups.some((x) => key(x) === key(g))) or_groups.push(g);

  return {
    jd: { ...jd, top_keywords: order.map((i) => kws[i]), or_groups },
    usage,
  };
}
