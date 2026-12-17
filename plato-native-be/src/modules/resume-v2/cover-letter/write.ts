import { Agent, run } from '@openai/agents';
import { metered } from '../../usage/usage';
import { JdAnalysis } from '../jd-analyzer';
import { Fact } from '../truth-extractor';
import { PickedFact, pickFacts } from './pick';
import {
  BANNED,
  cleanTitle,
  GENERIC,
  P1_START,
  P3_START,
  qaLetter,
  paragraphsOf,
  QaResult,
} from './qa';

// COVER LETTER ENGINE. Code picks the 2 facts (pick.ts), fixes paragraphs 1 and 3 to templates the
// model only fills in, adds the signature, and checks the letter (qa.ts). The model sees the 2 facts +
// the title, company and company line, nothing else (no CV, no posting, no name or contact).
// Budget: 800 tokens in and out for the whole engine, a retry included.

export const COVER_MODEL = 'gpt-4o-mini';
export const BUDGET = 800;
const MAX_OUT = 300; // 220 words is about 290 tokens
const MIN_OUT = 230; // less room than this cannot hold a full letter: no call
const est = (chars: number) => Math.ceil(chars / 4.2) + 20; // tokens for a prompt (English runs ~4 chars a token), with message overhead

const PUFF =
  /\b(cutting[- ]edge|evolving|innovative|state-of-the-art|world-class|industry-leading)\s+/gi;

// Paragraphs 1 and 3 are templates: the model fills each <...> from the given text, keeps the rest.
const instructions = (hasNote: boolean) =>
  `Write a cover letter body: plain text, first person, exactly 3 paragraphs split by a blank line, 120-180 words. No greeting or sign-off. In P1 and P3 keep the template words exactly and fill each <...> from the given text only.
P1: "${P1_START} <role title> at <company> because ${
    hasNote
      ? 'your <one specific thing the company note says, 4-12 words> connects to how I built <fact 1, 5-12 words>.'
      : 'how I built <fact 1, 5-12 words> directly matches your <requirement 1> requirement.'
  }"
P2: each fact in 1-2 sentences, naming the requirement it answers; keep its numbers exactly.
P3: "${P3_START} <fact 1, 5-12 words> and <fact 2, 5-12 words>, and how I would apply the same approach to <${hasNote ? 'the team or work the company note names' : 'the role'}>."
Add no employer, tool, skill, number, years or claim beyond the facts. Never write: ${[...BANNED, ...GENERIC.slice(0, 3), 'mission', 'contribute to'].join(', ')}.`;

export interface Contact {
  email?: string | null;
  phone?: string | null;
  linkedin?: string | null;
  city?: string | null;
}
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
      letter: string; // the 3 paragraphs, then the signature
      signature: string;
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
  name?: string | null,
  contact?: Contact | null,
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
  // The signature: the seeker's name and contact from Engine 1, as written. Never sent to the model.
  const fullName = name?.trim();
  if (!fullName)
    return {
      status: 'blocked',
      reasons: ['no name in the facts: no letter without a signature'],
      facts_used,
      qa: null,
      usage,
    };
  const reach = [contact?.email, contact?.phone]
    .map((x) => x?.trim())
    .filter(Boolean)
    .join(' | ');
  const signature = ['Sincerely,', fullName, reach].filter(Boolean).join('\n');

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
  // The company line without its puff words, so the model cannot copy them into paragraph 1.
  const note = jd.company_specific
    ?.replace(PUFF, '')
    .replace(/\s+/g, ' ')
    .trim();
  const prompt = [
    `Role title: ${title}`,
    `Company: ${jd.company}`,
    note ? `Company note: ${cut(note, 320)}` : '',
    ...used.map(
      (u, i) =>
        `Fact ${i + 1}, answers the requirement "${u.requirement}": ${cut(u.value, 360)}`,
    ),
  ]
    .filter(Boolean)
    .join('\n');

  const INSTRUCTIONS = instructions(!!note);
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
    // Quotes the model may copy from the templates.
    return paragraphsOf(String(result.finalOutput ?? ''))
      .map((p) => p.replace(/^"|"$/g, ''))
      .join('\n\n');
  };
  const check = (body: string) =>
    qaLetter({
      letter: body,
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
  let body = await write(prompt, Math.min(MAX_OUT, BUDGET - first));
  let qa = check(body);

  // One retry with the QA reasons, only if it still fits the budget.
  if (!qa.passed) {
    const again = `${prompt}\n\nYour last draft failed: ${qa.reasons.join('; ')}. Write it again.`;
    const room =
      BUDGET - usage.total_tokens - est(INSTRUCTIONS.length + again.length);
    if (room >= MIN_OUT) {
      body = await write(again, Math.min(MAX_OUT, room));
      qa = check(body);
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
    letter: `${body}\n\n${signature}`,
    signature,
    facts_used,
    qa,
    usage,
  };
}
