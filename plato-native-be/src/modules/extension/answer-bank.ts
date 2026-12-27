import { INTAKE, matchOption } from '../apply/intake';
import { countryOf, dobFromFact } from '../preferences/profile-answers';
import { levelOf } from './v3/known-facts';

// The seeker's question bank (owner 27 Dec): the answers to form questions Plato could not answer from the profile. An
// answer goes to three places: the form (as before), the profile field the question is about when there is one (so it
// is no longer missing there), and the bank, with the job it was asked for. The bank is searched by the apply model
// (search_saved_answers) instead of being put into its prompt. Pure: AnswersService and the v3 session do the I/O.

export interface BankRow {
  key: string;
  question: string;
  value: string;
  job_title?: string | null;
  company?: string | null;
}
/** The bank's key for a question: normalizeLabel's, with letters of every script kept (an Arabic question is no empty key). */
export const bankKey = (question: string) =>
  question
    .toLowerCase()
    .replace(/\(required\)|\*/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export const jobLabel = (r: Pick<BankRow, 'job_title' | 'company'>) =>
  [r.job_title, r.company].filter(Boolean).join(' at ');

// ---- the profile field a question is about --------------------------------------------------------------------

/** What an answer writes into the seeker's profile: an onboarding answer (apply_facts), the date of birth column, the
 * notice period. Only when the question is about that field AND the answer fits what the field keeps; else nothing (the
 * bank still keeps it). "14" for "Date of Birth Day" is no date of birth. */
export interface ProfileWrite {
  facts?: Record<string, string>;
  birth_date?: Date;
  availability?: string;
}
const NOTICE_Q =
  /\bnotice( period)?\b|when can you (start|join)|\bavailab(le|ility) to (start|join)\b/i;
export function noticeValue(v: string): string | undefined {
  const t = v.toLowerCase();
  if (
    /\b(immediate(ly)?|now|right away|asap|available now|0 days?)\b|فور/.test(t)
  )
    return 'immediately';
  if (/\b(2|two) weeks?\b|\b1[45] days?\b/.test(t)) return 'two_weeks';
  if (/\b(1|one) month\b|\b30 days?\b|\b(4|four) weeks?\b/.test(t))
    return 'one_month';
  if (/\b([2-9]|two|three) months?\b|\b(60|90) days?\b/.test(t))
    return 'three_plus_months';
  return undefined;
}
export function profileWrite(
  question: string,
  value: string,
): ProfileWrite | null {
  const v = value.trim();
  if (!v) return null;
  const out: ProfileWrite = {};
  const q = INTAKE.find((x) => x.labels.test(question));
  if (q) {
    let fact: string | undefined;
    if (q.key === 'date_of_birth') {
      fact = dobFromFact(v) || undefined;
      if (fact) out.birth_date = new Date(`${fact}T00:00:00Z`);
    } else if (q.key === 'highest_degree') fact = levelOf(v) || undefined;
    else if (q.key === 'nationality') {
      const parts = v.split(/\s*[,;/&]\s*|\s+and\s+/).filter(Boolean);
      const names = parts.map(countryOf);
      fact =
        names.length && names.every(Boolean)
          ? [...new Set(names)].join(', ')
          : undefined;
    } else if (q.type === 'choice' && q.options)
      fact = matchOption(q.options, v);
    else if (q.type === 'number')
      fact = /^\d+(\.\d+)?$/.test(v.replace(/[, ]/g, ''))
        ? v.replace(/[, ]/g, '')
        : undefined;
    else if (q.type === 'date')
      fact = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
    else fact = v.slice(0, 1000);
    if (fact) out.facts = { [q.key]: fact };
  }
  if (NOTICE_Q.test(question)) {
    const a = noticeValue(v);
    if (a) out.availability = a;
  }
  return out.facts || out.birth_date || out.availability ? out : null;
}

// ---- search by words (the vectors are off, or as a second opinion) -------------------------------------------------

const STOP = new Set([
  'the',
  'you',
  'your',
  'are',
  'and',
  'for',
  'with',
  'this',
  'that',
  'have',
  'what',
  'which',
  'please',
  'any',
  'our',
  'of',
  'in',
  'on',
  'to',
  'do',
  'does',
  'is',
  'a',
  'an',
  'or',
  'if',
  'how',
  'did',
  'were',
  'was',
  'from',
  'at',
  'by',
  'be',
  'can',
  'will',
  'would',
]);
const words = (s: string) =>
  bankKey(s)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP.has(t))
    .map((t) => (t.length > 5 ? t.slice(0, 5) : t));

/** Bank entries sharing the question's words, scored 0–1 like a similarity (1 = the same question). */
export function bankByWords(
  rows: BankRow[],
  question: string,
  k = 5,
): (BankRow & { sim: number })[] {
  const key = bankKey(question);
  const q = [...new Set(words(question))];
  if (!q.length) return [];
  return rows
    .map((r) => {
      if (r.key === key) return { ...r, sim: 1 };
      const have = new Set(words(r.question));
      const hit = q.filter((x) => have.has(x)).length;
      const sim = hit / Math.max(q.length, have.size);
      return { ...r, sim: Math.round(sim * 100) / 100 };
    })
    .filter((r) => r.sim > 0)
    .sort((a, b) => b.sim - a.sim)
    .slice(0, k);
}

// A vector similarity from this up, or words this close, is offered to the model; it decides whether it means the same.
export const BANK_MIN_SIM = 0.45;
// From this up the server itself sends the model back to a saved answer before the seeker is asked.
export const BANK_SURE_SIM = 0.7;

/** The tool's answer: the matches, best first, with the job they were asked for; or plainly none. */
export function bankAnswer(
  question: string,
  hits: (BankRow & { sim: number })[],
): string {
  const good = hits.filter((h) => h.sim >= BANK_MIN_SIM);
  if (!good.length)
    return `No saved answer matches "${question}". If the seeker's data (CV, PROFILE) does not answer it either, it is a question for the seeker.`;
  return [
    `Saved answers closest to "${question}" (the seeker's own, from earlier forms). Use one only if it answers the same question; its source is "answer":`,
    ...good.map(
      (h, i) =>
        `${i + 1}. "${h.question}": ${h.value} (similarity ${h.sim.toFixed(2)}${jobLabel(h) ? `; asked for ${jobLabel(h)}` : ''})`,
    ),
  ].join('\n');
}

/** Merges vector and word hits by entry, keeping the higher score. */
export function mergeHits(
  a: (BankRow & { sim: number })[],
  b: (BankRow & { sim: number })[],
  k = 5,
) {
  const by = new Map<string, BankRow & { sim: number }>();
  for (const h of [...a, ...b]) {
    const old = by.get(h.key);
    if (!old || h.sim > old.sim) by.set(h.key, h);
  }
  return [...by.values()].sort((x, y) => y.sim - x.sim).slice(0, k);
}
