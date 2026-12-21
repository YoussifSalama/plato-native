import { Agent, run } from '@openai/agents';
import { metered } from '../../usage/usage';
import { JdAnalysis } from '../jd-analyzer';
import { Fact } from '../truth-extractor';
import { PickedFact, pickFacts } from './pick';
import { inline } from '../cv/cv.engine';
import { areaOf, factPhrase } from './phrase';
import { skillsIn } from '../terms';
import {
  cleanTitle,
  GENERIC,
  P1_START,
  P2_START,
  P3_START,
  qaLetter,
  QaResult,
} from './qa';

// COVER LETTER ENGINE. Code picks the 2 facts (pick.ts), writes all 3 paragraphs on the owner's
// templates from the facts' own words (phrase.ts), adds the signature, and checks the letter (qa.ts).
// The small model does one thing: pick the phrase of the company line that paragraph 1 quotes. It sees
// that line only (no facts, no CV, no name or contact), and every word it returns must be the line's.
// Budget: 800 tokens in and out, a retry included.

export const COVER_MODEL = 'gpt-4o-mini';
export const BUDGET = 800;
const MAX_OUT = 40;
const est = (chars: number) => Math.ceil(chars / 4.2) + 20; // tokens for a prompt (English runs ~4 chars a token), with message overhead

// Puff words left out of the company line before the model sees it.
const PUFF =
  /\b(cutting[- ]edge|evolving|innovative|state-of-the-art|world-class|industry-leading)\s+/gi;

const INSTRUCTIONS = `From the company note, copy one specific thing it says the company's people or team do, 4-12 words, as a noun phrase that reads after "your" (e.g. "focus on X"), never starting with a verb. Use only the note's own words. Never: ${GENERIC.slice(0, 13).join(', ')}. Reply with the phrase only.`;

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

// "your focus on cases connects", "your intensive care cases connect".
const agree = (point: string) => {
  const head = point.split(/\s+(?:of|on|in|for|to|with|at|from|by)\s+/i)[0];
  return /[^su]s$/i.test(head) && !/is$/i.test(head) ? 'connect' : 'connects';
};
const cut = (s: string, n: number) =>
  s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s;

export async function coverLetter(
  facts: Fact[],
  jd: JdAnalysis,
  name?: string | null,
  contact?: Contact | null,
  // The apply flow: a letter from whatever the CV holds. With fewer than 2 requirements proven its strongest facts
  // stand in, and a company phrase the model got wrong is left out instead of blocking the letter.
  lenient = false,
): Promise<CoverLetterResult> {
  const used = pickFacts(facts, jd, 2, lenient);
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
  const note = jd.company_specific
    ?.replace(PUFF, '')
    .replace(/\s+/g, ' ')
    .trim();
  // "ETIC, Full Stack Developer (Node.js + React), Senior Associate" -> "Full Stack Developer (Node.js + React)".
  const roleTitle =
    title
      .split(/,\s+|\s+[-–—|]\s+/)
      .find((p) => jd.role && p.includes(jd.role)) ??
    jd.role ??
    title;
  const [f1, f2] = used.map((u) => factPhrase(u.value));
  const at = (p: { project: string | null }) =>
    p.project ? ` for ${p.project}` : '';

  // P2 (locked): "In my recent project, [Project], I [Fact 1]. [Fact 2]." Each fact as written.
  const p2 = [
    f1.project
      ? `${P2_START} project, ${f1.project}, I ${f1.full}.`
      : `${P2_START} work, I ${f1.full}.`,
    f2.project && f2.project !== f1.project
      ? `In ${f2.project}, I ${f2.full}.`
      : `I ${f2.full}.`,
  ].join(' ');
  // P3: the facts by NAME only (no scope, no numbers, no fact sentence: P2 has those), then the role
  // and the facts' own skill areas, never the title's skills. The JD Analysis names no team: none is invented.
  const titleSkills = skillsIn(title);
  const areas = [
    ...new Set(used.map((u) => areaOf(u.value, u.requirement, titleSkills))),
  ];
  // Facts that built one nameable thing each are named ("the Acme Fleet backend"). Any other work is named by the
  // skill it shows and where it was done: "how I handled bank reconciliation and accounts payable at Delta Foods".
  const named = f1.named && f2.named;
  const both = (xs: (string | null)[]) =>
    [...new Set(xs.filter((x): x is string => !!x))].join(' and ');
  const topics = both(used.map((u) => u.topic && inline(u.topic)));
  const places = both(
    used.map((u) => u.company?.split(/\s+[–—-]\s+/)[0] ?? null),
  );
  const p3 = named
    ? `${P3_START} built ${f1.name} and ${f2.name}, and how I would apply the same approach to ${roleTitle} work at ${jd.company}, specifically ${areas.join(' and ')}.`
    : `${P3_START} handled ${topics || 'this work'}${places ? ` at ${places}` : ''}, and how I would apply the same approach to ${roleTitle} work at ${jd.company}.`;

  const call = async (input: string) => {
    const agent = new Agent({
      name: 'Cover letter company point',
      instructions: INSTRUCTIONS,
      model: COVER_MODEL,
      modelSettings: { temperature: 0, maxTokens: MAX_OUT },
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
    return String(result.finalOutput ?? '')
      .trim()
      .replace(/^["']|["'.]+$/g, '')
      .replace(/^your\s+/i, '');
  };
  // The point must be the note's own words (every word of 4+ letters is in the note).
  const noteWords = new Set(
    (note ?? '').toLowerCase().match(/[a-z][a-z-]+/g) ?? [],
  );
  const pointReasons = (point: string) => {
    const foreign = (
      point.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []
    ).filter((w) => !noteWords.has(w));
    const n = point.split(/\s+/).length;
    return [
      ...(foreign.length
        ? [`point words not in the company line: ${foreign.join(', ')}`]
        : []),
      ...(n < 3 || n > 14 ? [`point is ${n} words, want 4-12`] : []),
      ...(/^\w+ing\b/i.test(point)
        ? [
            'point starts with a verb; want a noun phrase after "your" (e.g. "focus on ...")',
          ]
        : []),
      ...GENERIC.filter((g) => point.toLowerCase().includes(g)).map(
        (g) => `generic phrase: "${g}"`,
      ),
    ];
  };

  const p1For = (point: string | null) =>
    point
      ? `${P1_START} ${title} at ${jd.company} because your ${point} ${agree(point)} to how I ${f1.ref}${at(f1)}.`
      : `${P1_START} ${title} at ${jd.company} because how I ${f1.ref}${at(f1)} ${used[0].requirement ? `directly matches your ${used[0].requirement.split(' / ').map(inline).join(' / ')} requirement` : 'fits this role'}.`;

  let point: string | null = null;
  let pointWhy: string[] = [];
  if (note) {
    const prompt = `Company note: ${cut(note, 400)}`;
    if (est(INSTRUCTIONS.length + prompt.length) + MAX_OUT > BUDGET)
      return {
        status: 'blocked',
        reasons: ['prompt does not fit the 800-token budget'],
        facts_used,
        qa: null,
        usage,
      };
    point = await call(prompt).catch((e) => {
      if (!lenient) throw e;
      return '';
    });
    pointWhy = pointReasons(point);
    // One retry with the reasons, only if it fits the budget.
    const again = `${prompt}\nYour last answer failed: ${pointWhy.join('; ')}.`;
    if (
      point &&
      pointWhy.length &&
      usage.total_tokens + est(INSTRUCTIONS.length + again.length) + MAX_OUT <=
        BUDGET
    ) {
      point = await call(again).catch((e) => {
        if (!lenient) throw e;
        return '';
      });
      pointWhy = pointReasons(point);
    }
  }

  const check = (point: string | null, note: string | null) => {
    const body = [p1For(point), p2, p3].join('\n\n');
    const r = qaLetter({
      letter: body,
      title,
      company: jd.company,
      company_specific: note,
      used,
      facts,
      posting: [roleTitle],
      named,
    });
    return { body, r };
  };
  let { body, r } = check(point, jd.company_specific);
  if (lenient && (pointWhy.length || !r.passed)) {
    pointWhy = [];
    ({ body, r } = check(null, null));
  }
  const reasons = [...pointWhy, ...r.reasons];
  if (usage.total_tokens > BUDGET)
    reasons.push(`tokens: ${usage.total_tokens}, budget ${BUDGET}`);
  const qa: QaResult = { ...r, reasons, passed: reasons.length === 0 };
  if (!qa.passed) return { status: 'blocked', reasons, facts_used, qa, usage };
  return {
    status: 'ok',
    letter: `${body}\n\n${signature}`,
    signature,
    facts_used,
    qa,
    usage,
  };
}
