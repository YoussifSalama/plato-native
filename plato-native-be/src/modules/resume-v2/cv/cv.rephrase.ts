import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import { metered } from '../../usage/usage';
import { PlannedBullet } from './cv.engine';

// The CV engine's only AI step: rewrite the bullets CODE already picked, in the JD's words, 5 at a time.
// Code marks each bullet XYZ (its fact states action, result and means) or PLAIN; only XYZ may use the formula. The model sees only the bullets and the JD skills the candidate has (never a gap,
// so it is not tempted to claim one). It cannot choose facts, add bullets or reorder: the answer is a
// list in the same order, and every line then goes through qaBullet() in code.

export const CV_MODEL = 'gpt-4o-mini';
export const BATCH = 5;
const OUT_PER_BULLET = 45; // tokens; 25 words is ~35

const out = z.object({ b: z.array(z.string()) });

const INSTRUCTIONS = `Rewrite each CV bullet for the job, one line each, at most 22 words, starting with a strong past-tense verb, no "I".
[XYZ] bullets: write "Accomplished X, as measured by Y, by doing Z" only if it reads naturally; else use the PLAIN form.
[PLAIN] bullets: verb + what was done + the result or number. Never write "as measured by".
[OWN] bullets: the first word must be "Sole" or "Solely" ("Sole developer of...", "Solely built..."); never drop it.
Keep every number with the thing it measures, exactly as written. Use the job keywords only where the bullet already supports them.
Add no number, tool, skill, employer, result, benefit or claim that the bullet does not state.
Reply JSON {"b": [...]} with one line per bullet, same order.`;

export interface RephraseUsage {
  model: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
}

export async function rephraseBullets(
  bullets: PlannedBullet[],
  jdWords: string[],
  notes: Map<string, string> = new Map(), // a retry: why the last rewrite was rejected
): Promise<{
  texts: Map<string, string>;
  usage: RephraseUsage;
  errors: string[];
}> {
  const usage: RephraseUsage = {
    model: CV_MODEL,
    calls: 0,
    input_tokens: 0,
    output_tokens: 0,
  };
  const texts = new Map<string, string>();
  const errors: string[] = [];
  const batches: PlannedBullet[][] = [];
  for (let i = 0; i < bullets.length; i += BATCH)
    batches.push(bullets.slice(i, i + BATCH));

  await Promise.all(
    batches.map(async (batch) => {
      const agent = new Agent({
        name: 'CV bullet rephrase',
        instructions: INSTRUCTIONS,
        model: CV_MODEL,
        outputType: out,
        modelSettings: {
          temperature: 0,
          maxTokens: OUT_PER_BULLET * batch.length + 20,
        },
      });
      const prompt = `Job keywords: ${jdWords.join(', ')}\n${batch.map((b, i) => `${i + 1}. [${b.xyz ? 'XYZ' : 'PLAIN'}${b.owner ? ', OWN' : ''}] ${b.text}${notes.has(b.id) ? ` (fix: ${notes.get(b.id)})` : ''}`).join('\n')}`;
      try {
        const result = metered(
          'resume_v2.cv_rephrase',
          CV_MODEL,
          await run(agent, prompt),
        );
        usage.calls++;
        for (const r of result.rawResponses) {
          usage.input_tokens += r.usage.inputTokens;
          usage.output_tokens += r.usage.outputTokens;
        }
        const lines = result.finalOutput?.b ?? [];
        // A short or long answer cannot be lined up with the bullets: keep the code's bullets.
        if (lines.length !== batch.length)
          return void errors.push(
            `batch of ${batch.length} answered with ${lines.length} lines`,
          );
        batch.forEach((b, i) =>
          texts.set(b.id, lines[i].trim().replace(/^[-•*]\s*/, '')),
        );
      } catch (e) {
        errors.push(`rephrase failed: ${(e as Error).message}`); // the CV still ships with the code's bullets
      }
    }),
  );
  return { texts, usage, errors };
}
