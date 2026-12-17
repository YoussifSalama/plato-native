import { Agent, run } from '@openai/agents';
import { metered } from '../../usage/usage';
import { JdAnalysis } from '../jd-analyzer';
import { Fact } from '../truth-extractor';
import { PickedFact, pickFacts } from './pick';
import { BANNED, cleanTitle, paragraphsOf, qaLetter, QaResult } from './qa';

// COVER LETTER ENGINE. Code picks the 2 facts (pick.ts) and checks the letter (qa.ts); the small model
// only writes the 3 paragraphs, from the 2 facts + the title, company and company line. Nothing else
// reaches it: no CV, no posting. Budget: 800 tokens in and out for the whole engine, a retry included.

export const COVER_MODEL = 'gpt-4o-mini';
export const BUDGET = 800;
const MAX_OUT = 340; // 220 words is about 290 tokens
const MIN_OUT = 260; // less room than this cannot hold a full letter: no call
const est = (chars: number) => Math.ceil(chars / 3.8) + 20; // tokens for a prompt (English runs ~4 chars a token), with message overhead

const INSTRUCTIONS = `Write a cover letter body: plain text, first person, exactly 3 paragraphs split by a blank line, 150-190 words, no greeting, sign-off or placeholders.
P1: the exact role title and company as given, one point from the company note, and how it links to the facts. Don't open with "I am writing".
P2: each fact in 1-2 sentences, naming the requirement it answers; keep its numbers exactly.
P3: ask directly for an interview, using the word "interview"; say what I bring, from the facts only.
Add no employer, tool, skill, number, years or claim beyond the facts. Never write: ${BANNED.join(', ')}.`;

export interface CoverLetterUsage {
  model: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  budget: number;
}
export interface FactUsed {
  fact_id: string;
  requirement: string;
  requirement_line: string | null;
  value: string;
}
export type CoverLetterResult =
  | {
      status: 'ok';
      letter: string;
      signature: string | null;
      facts_used: FactUsed[];
      qa: QaResult;
      usage: CoverLetterUsage;
    }
  | {
      status: 'blocked';
      reasons: string[];
      facts_used: FactUsed[];
      qa: QaResult | null;
      usage: CoverLetterUsage;
    };

const cut = (s: string, n: number) =>
  s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s;

export async function coverLetter(
  facts: Fact[],
  jd: JdAnalysis,
  name?: string,
): Promise<CoverLetterResult> {
  const used = pickFacts(facts, jd, 2);
  const facts_used: FactUsed[] = used.map((u: PickedFact) => ({
    fact_id: u.fact_id,
    requirement: u.requirement,
    requirement_line: u.requirement_line,
    value: u.value,
  }));
  const usage: CoverLetterUsage = {
    model: COVER_MODEL,
    calls: 0,
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    budget: BUDGET,
  };
  if (used.length < 2)
    return {
      status: 'blocked',
      reasons: [
        `only ${used.length} JD requirement(s) proven by an experience fact; 2 needed`,
      ],
      facts_used,
      qa: null,
      usage,
    };

  const title = cleanTitle(jd.title);
  const prompt = [
    `Role title: ${title}`,
    `Company: ${jd.company}`,
    jd.company_specific ? `Company note: ${cut(jd.company_specific, 320)}` : '',
    ...used.map(
      (u, i) =>
        `Fact ${i + 1}, answers the requirement "${u.requirement}": ${cut(u.value, 360)}`,
    ),
  ]
    .filter(Boolean)
    .join('\n');

  const write = async (input: string, maxTokens: number) => {
    const agent = new Agent({
      name: 'Cover letter',
      instructions: INSTRUCTIONS,
      model: COVER_MODEL,
      modelSettings: { temperature: 0, maxTokens },
    });
    const result = metered(
      'resume_v2.cover_letter',
      COVER_MODEL,
      await run(agent, input),
    );
    for (const r of result.rawResponses) {
      usage.input_tokens += r.usage.inputTokens;
      usage.output_tokens += r.usage.outputTokens;
    }
    usage.calls++;
    usage.total_tokens = usage.input_tokens + usage.output_tokens;
    return paragraphsOf(String(result.finalOutput ?? '')).join('\n\n');
  };
  const check = (letter: string) =>
    qaLetter({
      letter,
      title,
      company: jd.company,
      company_specific: jd.company_specific,
      used,
      facts,
    });

  const first = est(INSTRUCTIONS.length + prompt.length);
  if (BUDGET - first < MIN_OUT)
    return {
      status: 'blocked',
      reasons: ['prompt does not fit the 800-token budget'],
      facts_used,
      qa: null,
      usage,
    };
  let letter = await write(prompt, Math.min(MAX_OUT, BUDGET - first));
  let qa = check(letter);

  // One retry with the QA reasons, only if it still fits the budget.
  if (!qa.passed) {
    const again = `${prompt}\n\nYour last draft failed: ${qa.reasons.join('; ')}. Write it again.`;
    const room =
      BUDGET - usage.total_tokens - est(INSTRUCTIONS.length + again.length);
    if (room >= MIN_OUT) {
      letter = await write(again, Math.min(MAX_OUT, room));
      qa = check(letter);
    }
  }
  if (usage.total_tokens > BUDGET)
    qa = {
      ...qa,
      passed: false,
      reasons: [
        ...qa.reasons,
        `tokens: ${usage.total_tokens}, budget ${BUDGET}`,
      ],
    };
  if (!qa.passed)
    return { status: 'blocked', reasons: qa.reasons, facts_used, qa, usage };
  return {
    status: 'ok',
    letter,
    signature: name?.trim() || null,
    facts_used,
    qa,
    usage,
  };
}
