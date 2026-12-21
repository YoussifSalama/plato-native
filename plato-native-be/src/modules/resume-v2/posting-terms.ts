import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import { metered } from '../usage/usage';
import { BLACKLIST, SOFT } from './own-terms';

// What a posting asks for, in any profession: a small model copies the skills out of the posting, and code keeps only
// the ones the posting really says. Run once per posting; the answer is cached with the JD analysis.

const MODEL = 'gpt-4o-mini';
const MAX_CHARS = 9000;
export const MAX_TERMS = 20;

const out = z.object({ skills: z.array(z.string()) });
const INSTRUCTIONS = `List the skills this job posting asks for, most important first, at most ${MAX_TERMS}. Any profession.
A skill is something a CV can show: a hard skill, method, tool, software, standard, licence, certificate, procedure or field of knowledge ("financial reporting", "IFRS", "wound care", "lesson planning", "cold calling", "forklift operation").
Copy each one from the posting word for word, 1 to 4 words, without words like "strong", "knowledge of" or "experience in".
List joined ones apart ("BLS and ACLS certification" is "BLS", "ACLS").
Leave out personality and soft skills, degrees, years, languages, benefits, and what the company does or sells.
Reply JSON {"skills": [...]}.`;

const flat = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim()} `;

/** Only what the posting says, as a skill a CV can hold. */
export function keepTerms(terms: string[], posting: string): string[] {
  const text = flat(posting);
  const kept = terms
    .map((t) =>
      t
        .replace(/\s+/g, ' ')
        .trim()
        .replace(
          /^((valid|good|strong|solid|basic|proven|excellent) )?((knowledge|understanding|experience|command) (of|in|with) )?/i,
          '',
        )
        // "Infection control policies" asks for infection control; "ERP system" for ERP.
        .replace(
          /(?<=\S)\s+(policies|procedures|processes|skills|certifi(cate|cation)s?)$/i,
          '',
        )
        .replace(/(?<=^[A-Z]{2,5})\s+(systems?|software|tools?)$/i, ''),
    )
    .filter(
      (t) =>
        flat(t).trim().length > 1 &&
        t.split(' ').length <= 5 &&
        !/^\d+$/.test(t) &&
        text.includes(flat(t)) &&
        !BLACKLIST.has(t.toLowerCase()) &&
        !SOFT.test(t),
    );
  return [...new Set(kept)].slice(0, MAX_TERMS);
}

export async function postingTerms(job: {
  title: string;
  description: string;
}): Promise<{
  terms: string[];
  input_tokens: number;
  output_tokens: number;
}> {
  const agent = new Agent({
    name: 'Posting skills',
    instructions: INSTRUCTIONS,
    model: MODEL,
    outputType: out,
    modelSettings: { temperature: 0, maxTokens: 300 },
  });
  const result = metered(
    'resume_v2.posting_terms',
    MODEL,
    await run(
      agent,
      `Job title: ${job.title}\n\n${job.description.slice(0, MAX_CHARS)}`,
    ),
  );
  const sum = (k: 'inputTokens' | 'outputTokens') =>
    result.rawResponses.reduce((a, r) => a + r.usage[k], 0);
  return {
    terms: keepTerms(result.finalOutput?.skills ?? [], job.description),
    input_tokens: sum('inputTokens'),
    output_tokens: sum('outputTokens'),
  };
}
