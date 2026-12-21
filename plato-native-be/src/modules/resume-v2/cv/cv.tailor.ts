import { JdAnalysis } from '../jd-analyzer';
import { matchJd } from '../match';
import { Fact, Job } from '../truth-extractor';
import {
  allBullets,
  Contact,
  Reach,
  EducationEntry,
  missingContact,
  gapList,
  keywordRows,
  keywordTable,
  planCv,
  qaBullet,
  qaCv,
  renderCv,
  Score,
  scoreCv,
  strongVerb,
  opensWithOwnership,
} from './cv.engine';
import { rephraseBullets, RephraseUsage } from './cv.rephrase';

// The CV engine end to end: code plans the CV, the small model rewrites the picked bullets, code checks
// every rewrite (a failed one keeps the fact's own words), then checks the whole CV (a failure BLOCKS),
// scores it, and builds the keyword table and gap list from matchJd.

export class ContactMissingError extends Error {
  constructor(public readonly missing: string[]) {
    super(`contact missing: ${missing.join(', ')}`);
  }
}

export class CvBlockedError extends Error {
  constructor(public readonly reasons: string[]) {
    super(`CV blocked by QA: ${reasons.join('; ')}`);
  }
}

/** The checked CV in parts, for the PDF: the same words as the Markdown. */
export interface CvParts {
  headline: string;
  held: boolean; // the headline is the job's title, from a role really held
  summary: string;
  skills: string[];
  experience: {
    title: string;
    company: string;
    date: string;
    bullets: string[];
  }[];
  projects: { title: string; link: string | null; bullets: string[] }[];
}

export interface CvResult {
  markdown: string;
  parts: CvParts;
  keyword_table: string;
  keywords: { keyword: string; found: boolean; where: string }[];
  match: string; // "Match: X of Y"
  gaps: { skill: string; need: 'must' | 'nice' }[];
  score: Score;
  bullets: {
    id: string;
    fact_id: string;
    xyz: boolean;
    owner: string | null;
    retried: boolean;
    code: string;
    ai: string | null;
    used: 'ai' | 'code';
    rejected: string[];
  }[];
  usage: RephraseUsage & {
    total_tokens: number;
    budget: number;
    errors: string[];
  };
}

export const CV_TOKEN_BUDGET = 1200;

export async function tailorCv(
  input: {
    name: string;
    facts: Fact[];
    jobs: Job[];
    jd: JdAnalysis;
    contact?: Contact | null;
    projects?: { title: string; link: string | null }[];
    education?: EducationEntry[];
    languages?: string[];
    noJobTitle?: string;
    now?: Date;
    // The contact fields this CV cannot go out without; all three unless the caller says less.
    need?: readonly Reach[];
  },
  rephrase: typeof rephraseBullets = rephraseBullets,
): Promise<CvResult> {
  // No CV without a way to reach the candidate: checked before any model call.
  const missing = missingContact(input.contact, input.need);
  if (missing.length) throw new ContactMissingError(missing);
  const plan = planCv(input);
  const bullets = allBullets(plan);
  // The model sees only JD skills the candidate has: never a gap.
  const jdWords = [...plan.ctx.jdSkills.keys()].filter((s) =>
    plan.ctx.skills.has(s),
  );
  // The model gets only bullets that need it: an XYZ fact, or one that does not open with a strong verb. A fact that already reads verb + what + result keeps its own words.
  // A fact that opens with its ownership ("Sole developer of...") is a strong opening too: it keeps its
  // own words and never reaches the model, so "sole" cannot drift. Only a mid-sentence ownership word
  // goes to the model, with the keep-ownership instruction.
  const toAi = bullets.filter(
    (b) => !opensWithOwnership(b.text) && (b.xyz || !strongVerb(b.text)),
  );
  const ai = toAi.length
    ? await rephrase(toAi, jdWords)
    : {
        texts: new Map<string, string>(),
        usage: { model: 'none', calls: 0, input_tokens: 0, output_tokens: 0 },
        errors: [],
      };

  // QA every rewrite. A bullet that lost its ownership word ("sole") is sent back once with the reason;
  // if it fails again it keeps the fact's own words, which hold the word.
  const check = (b: (typeof bullets)[number], text: string | null) =>
    text === null
      ? [
          toAi.includes(b)
            ? 'no rewrite'
            : 'kept: the fact already reads verb + what + result',
        ]
      : qaBullet(text, b.text, plan.ctx, b.xyz, b.owner);
  const retry = toAi.filter((b) => {
    const t = ai.texts.get(b.id) ?? null;
    return t !== null && check(b, t).some((x) => x.startsWith('ownership'));
  });
  const retried = new Set<string>();
  if (retry.length) {
    const notes = new Map(
      retry.map((b) => [
        b.id,
        `open with "Sole" or "Solely"; the fact says "${b.owner}"`,
      ]),
    );
    const again = await rephrase(retry, jdWords, notes);
    for (const [id, t] of again.texts) {
      ai.texts.set(id, t);
      retried.add(id);
    }
    ai.usage.calls += again.usage.calls;
    ai.usage.input_tokens += again.usage.input_tokens;
    ai.usage.output_tokens += again.usage.output_tokens;
    ai.errors.push(...again.errors);
  }

  const rewrites = new Map<string, string>();
  const report: CvResult['bullets'] = bullets.map((b) => {
    const text = ai.texts.get(b.id) ?? null;
    const rejected = check(b, text);
    if (text !== null && !rejected.length) rewrites.set(b.id, text);
    return {
      id: b.id,
      fact_id: b.fact_id,
      xyz: b.xyz,
      owner: b.owner,
      retried: retried.has(b.id),
      code: b.text,
      ai: text,
      used: rejected.length ? 'code' : 'ai',
      rejected,
    };
  });

  let markdown = renderCv(plan, rewrites);
  let blocked = qaCv(markdown, plan, input.jobs, rewrites);
  // A rewrite got past its own check but not the whole CV's: the facts' own words go out instead.
  if (blocked.length && rewrites.size) {
    rewrites.clear();
    for (const b of report) b.used = 'code';
    markdown = renderCv(plan);
    blocked = qaCv(markdown, plan, input.jobs);
  }
  if (blocked.length) throw new CvBlockedError(blocked);

  const match = matchJd(input.jd, input.facts, input.jobs);
  const rows = keywordRows(markdown, input.jd, match);
  const table = keywordTable(rows);
  const words = (list: { id: string; text: string }[]) =>
    list.map((b) => rewrites.get(b.id) ?? b.text);
  return {
    markdown,
    parts: {
      headline: plan.headline,
      held: plan.heldRole,
      summary: plan.summary.join(' '),
      skills: plan.skills.flatMap((g) => g.items),
      experience: plan.experience.map((e) => ({
        title: e.title,
        company: e.company,
        date: e.date,
        bullets: words(e.bullets),
      })),
      projects: plan.projects.map((x) => ({
        title: x.title,
        link: x.date || null,
        bullets: words(x.bullets),
      })),
    },
    keyword_table: table,
    keywords: rows,
    match: table.split('\n').pop()!,
    gaps: gapList(match),
    score: scoreCv(markdown, plan, input.jd, match),
    bullets: report,
    usage: {
      ...ai.usage,
      total_tokens: ai.usage.input_tokens + ai.usage.output_tokens,
      budget: CV_TOKEN_BUDGET,
      errors: ai.errors,
    },
  };
}
