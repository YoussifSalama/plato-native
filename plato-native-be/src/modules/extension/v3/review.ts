import { z } from 'zod';
import { fieldQuestion, labelOf, rulesFor, type FieldCtx } from './field-context';
import { askQuestionSchema, REVIEW_SOURCES, type AskQuestion, type Review, type ReviewField, type ReviewSource, type SensitiveCategory } from './v3-contract';

// Review before Submit: the field list the model sends with SUBMIT_READY, checked against the sources the backend
// itself gave the model. The model's claimed source is a claim; `verified` is what the backend found. Pure: no I/O.

/** A keyed source line: a saved answer ("question" -> value), a PROFILE line ("Key: value"), or the seeker's words here. */
export interface Entry {
  key?: string;
  value: string;
}
export interface ReviewContext {
  cv: string; // the CV text (and the CV JSON the prompt carried)
  answers: Entry[]; // apply_answers, apply_facts, and what the seeker said in this conversation
  profile: Entry[]; // the PROFILE block the prompt was given, one entry per line
  job: string; // title, company, location, description as the prompt had them
  today: string; // yyyy-mm-dd
  coverLetter: boolean; // the seeker's settings allow a written cover letter
  resumeUploaded: boolean; // a file_upload ran in this session (only the staged resume can be uploaded: refuse())
  coverLetterUploaded?: boolean; // the cover-letter PDF went into a cover-letter upload field (refuse() allows it only there)
}

export const REASK = 'List every field you filled as the JSON block, then SUBMIT_READY again.';

const claimedSchema = z.object({
  label: z.string().trim().min(1).max(300),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]).transform((v) => (Array.isArray(v) ? v.join(', ') : String(v)).slice(0, 4000)),
  // a source outside the six is no source at all; "placeholder" = a dummy value that only passes the form's check
  source: z.preprocess((v) => {
    const s = (typeof v === 'string' ? v : '').trim().toLowerCase();
    return s === 'placeholder' || (REVIEW_SOURCES as readonly string[]).includes(s) ? s : 'guess';
  }, z.enum([...REVIEW_SOURCES, 'placeholder'])),
  evidence: z.string().max(2000).optional().nullable().transform((v) => v?.trim().slice(0, 300) || undefined),
  ask: askQuestionSchema.optional().catch(undefined), // a STEP note's placeholder field: the question it will need
});
// ref / ctx: set by the server, never the model: the element it typed into and what the page tree says around it
export type ClaimedField = { label: string; value: string; source: ReviewSource | 'placeholder'; evidence?: string; ask?: AskQuestion; ref?: string; ctx?: FieldCtx };
const listSchema = z.object({ fields: z.array(claimedSchema).max(150) });

/** The ```json {"fields":[…]} block after the last SUBMIT_READY (or a bare object). null = missing or invalid. */
export function parseFieldList(text: string): ClaimedField[] | null {
  const at = text.search(/SUBMIT_READY(?![\s\S]*SUBMIT_READY)/i);
  const body = at >= 0 ? text.slice(at) : text;
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(body);
  const open = body.indexOf('{');
  const raw = fence?.[1] ?? (open >= 0 ? body.slice(open, body.lastIndexOf('}') + 1) : '');
  if (!raw) return null;
  try {
    const p = listSchema.safeParse(JSON.parse(raw));
    return p.success ? p.data.fields : null;
  } catch {
    return null;
  }
}

/** A STEP note (the fields of one form page, written as the model leaves it): `STEP <title>` and the same JSON block.
 * `unreadable`: the marker is there but its block is not (cut off at the token limit, broken JSON). */
const STEP_LINE = /^[\s*#>_`-]*STEP\b\**[:\s]*(.*)$/m;
export function parseStep(text: string): { step: string; fields: ClaimedField[] } | 'unreadable' | null {
  const m = STEP_LINE.exec(text);
  if (!m) return null;
  const body = text.slice(m.index).split(/^(?=[\s*#>_`-]*(?:SUBMIT_READY\b|ASK\s*:))/m)[0];
  const fields = parseFieldList(body);
  return fields ? { step: m[1].replace(/[*_`]+/g, '').trim().slice(0, 200), fields } : 'unreadable';
}

// ---- placeholders (owner 2026-12-23) ------------------------------------------
// A required field no source answers gets a dummy value so the form moves on; the question is collected and asked at
// the end. A placeholder is never sent: the backend keeps its own record of each one (page, label, dummy value) and only
// a later STEP note of the SAME page clears it, with a changed value from a real source or the seeker's own answer.

export const PLACEHOLDER_TEXT = 'Pending'; // the free-text dummy the rules prescribe: typed anywhere, it is a placeholder
export const FINAL_PAGE = 'final page'; // the page of a placeholder seen outside a STEP note (SUBMIT_READY, ASK, a typed dummy)
export type AskedQuestion = AskQuestion & { answer?: string }; // answer '' = answered in the seeker's own words
export interface Placeholder {
  step: string;
  label: string;
  value: string;
  ref?: string; // the element, while its page is open: where the field's picture is taken
  ctx?: FieldCtx; // what is around it on the page, to explain which field it is
  shot?: string; // the key of its picture (field-shots.service.ts), once asked for
}
// Field kinds that never get a dummy (owner 2026-12-23): a required one with no source parks the job there with an ASK.
// One typed anyway is a hard stop: only the seeker's own answer clears it. Edit here; the prompt lists the names.
// Field names only: "Certifications", "Mobile development experience" or "Design of consent flows" are not these.
export const NEVER_PLACEHOLDER: [name: string, label: RegExp][] = [
  ['email', /\be-?mail\b|البريد/],
  ['phone', /\b(tele)?phone\b|\bmobile (number|phone|no)\b|^\W*(mobile|cell)( ?(phone|number|no))?\W*$|\bcell ?(phone|number)\b|\bwhats ?app\b|هاتف|جوال|رقم (التواصل|الموبايل|المحمول)/],
  [
    'legal declarations, signatures and consent attestations',
    /^\W*(e-?)?signature\W*$|\b(e-?|electronic |digital |your |applicant'?s? )signature\b|\bsign here\b|\bdeclar(e|ation)\b|\battest(ation)?\b|\bi (hereby )?(certify|confirm|declare|acknowledge|agree)\b|\bconsent\b.*\b(agree|declare|attest|confirm)|\b(agree|declare|attest|confirm)\w*\b.*\bconsent\b|اقرار|توقيع|^اقر\b/,
  ],
  ['work authorization', /authori[sz]\w*\b.*\bwork\b|work authori[sz]|eligib\w* to work|right to work|work permit|legally (able|permitted|allowed) to work|تصريح (عمل|العمل)|مصرح|يحق لك العمل|اذن عمل/],
  ['visa / sponsorship', /\bvisas?\b|\bsponsor(ship|ed|ing)?\b|تاشيره|كفاله|كفيل/],
];
export const hardPlaceholder = (label: string) => NEVER_PLACEHOLDER.some(([, re]) => re.test(labelText(label)));
const same = (a: string, b: string) => norm(a) === norm(b);
const digits = (v: string) => asciiDigits(v).replace(/\D/g, '');
export const phoneLabel = (label: string) => NEVER_PLACEHOLDER.find(([n]) => n === 'phone')![1].test(labelText(label));
// Words that only restate a Yes / No ("Yes, I do", "No, I am not"); anything else makes it another answer.
const RESTATE = new Set(['i', 'im', 'do', 'dont', 'don', 't', 'not', 'am', 'is', 'it', 'does', 'have', 'sure', 'of', 'course', 'yes', 'no', 'نعم', 'لا']);
const plainYesNo = (v: string) => polarity(v) !== undefined && tokens(v).slice(1).every((t) => RESTATE.has(t));
/** The same answer written another way: case and spacing, "Yes, I do" for a bare Yes (never "Yes, with sponsorship"
 * for "Yes, without"), and for a phone field the same national number (1001234567 for +20 100 123 4567). Salaries
 * and other numbers compare exactly. */
export function looseSame(a: string, b: string, phone = false): boolean {
  if (same(a, b)) return true;
  const one = (v: string) => tokens(v).length === 1;
  if (polarity(a) !== undefined && polarity(a) === polarity(b) && ((one(a) && plainYesNo(b)) || (one(b) && plainYesNo(a)))) return true;
  if (!phone) return false;
  const nat = (v: string) => digits(v).replace(/^0+/, ''); // 0100… and +20 100… end the same
  const [da, db] = [nat(a), nat(b)];
  const bare = (v: string) => !/\p{L}/u.test(v);
  return bare(a) && bare(b) && Math.min(da.length, db.length) >= 8 && (da.endsWith(db) || db.endsWith(da));
}

const items = (v: string) => v.split(/\s*[,;|]\s*/).map(norm).filter(Boolean);
const sameSet = (a: string, b: string) => {
  const [x, y] = [items(a), items(b)];
  return x.length === y.length && x.every((i) => y.includes(i));
};
const site = (v: string) => norm(v.replace(/^\s*(https?:\/\/)?(www\.)?/i, '').replace(/\/+\s*$/, ''));
/** The seeker's answer as the site rewrote it: a date in another format, a number without its unit ("25000 EGP" →
 * "25000", "30 days" → "30"), picks in another order, a link with or without https://www. and the last slash. A unit
 * change ("1 month" → "30") is not the same: the seeker is shown the form's value to confirm (placeholderQuestions). */
export function reformatted(a: string, b: string): boolean {
  if (onlyDate(a) && onlyDate(b)) {
    const kb = dateKeys(b);
    return [...dateKeys(a)].some((k) => k.length === 10 && kb.has(k));
  }
  const num = (v: string) => {
    const t = norm(v);
    const n = t.match(/\d+(\.\d+)?/g);
    const unit = t.replace(/\d+(\.\d+)?/, '').trim();
    return n?.length === 1 && !/\s/.test(unit) ? { n: Number(n[0]), unit } : undefined;
  };
  const [na, nb] = [num(a), num(b)];
  if (na && nb) return na.n === nb.n && (!na.unit || !nb.unit || na.unit === nb.unit);
  const link = (v: string) => /^\S+\.\S+$/.test(v.trim());
  if (link(a) && link(b)) return site(a) === site(b);
  return items(a).length > 1 && sameSet(a, b);
}

/** The record after a STEP note of `step` (null: a SUBMIT_READY list or an ASK, which only add). A placeholder clears
 * when its page's note (any page's, for one seen outside a note) lists the label again with
 * - source "answer", once the seeker answered it: their answer written any way (looseSame), or anything but the dummy
 *   when they answered in their own words;
 * - cv / profile / rule, a value other than the dummy that the source really holds (`backed`, the review's own check);
 *   never for a NEVER_PLACEHOLDER field, and "guess" never clears. */
export function trackPlaceholders(open: Placeholder[], fields: ClaimedField[], step: string | null, asked: AskedQuestion[], backed: (f: ClaimedField) => boolean = () => false): Placeholder[] {
  let out = [...open];
  for (const f of fields) {
    if (f.source === 'placeholder') {
      if (step === null && out.some((p) => same(p.label, f.label))) continue;
      const p: Placeholder = { step: step ?? FINAL_PAGE, label: f.label, value: f.value, ...(f.ref && { ref: f.ref }), ...(f.ctx && { ctx: f.ctx }) };
      const old = out.find((x) => same(x.step, p.step) && same(x.label, p.label));
      if (old?.shot) p.shot = old.shot;
      if (old?.ctx && !p.ctx) p.ctx = old.ctx;
      out = [...out.filter((x) => x !== old), p];
      continue;
    }
    if (step === null || f.source === 'guess') continue;
    const q = asked.find((x) => x.answer !== undefined && x.fields?.some((l) => same(l, f.label)));
    const answer = q?.answer;
    // a choice: the exact option the seeker picked; several picks in any order; else any writing of the same value
    const matches = (a: string) =>
      q?.type === 'multi' ? sameSet(f.value, a) : q?.options?.length ? same(f.value, a) : looseSame(f.value, a, phoneLabel(f.label)) || reformatted(f.value, a);
    const clears = (p: Placeholder) =>
      f.source === 'answer'
        ? answer !== undefined && (answer ? matches(answer) : !same(f.value, p.value))
        : !hardPlaceholder(p.label) && !same(f.value, p.value) && backed(f);
    out = out.filter((p) => !((same(p.step, step) || same(p.step, FINAL_PAGE)) && same(p.label, f.label) && clears(p)));
  }
  return out;
}

/** What the server saw typed on a page that the model's own list does not account for: a field holding exactly the
 * placeholder text, or a labelled field it filled and never listed. A value the list or the seeker's data holds (any
 * way it is written) is accounted for. Conservative: a false alarm only asks one more question. */
export function suspectFills(fills: { ref: string; label?: string; value: string; ctx?: FieldCtx }[], fields: ClaimedField[], known: (v: string) => boolean = () => false): ClaimedField[] {
  const last = new Map(fills.map((f) => [f.ref, f])); // the last value typed into each element
  return [...last.values()]
    .filter((f) => {
      if (same(f.value, PLACEHOLDER_TEXT)) return true;
      if (!f.label || !norm(f.value) || known(f.value)) return false;
      return !fields.some((x) => same(x.label, f.label!) || norm(x.value).startsWith(norm(f.value)) || looseSame(x.value, f.value, phoneLabel(f.label!)));
    })
    // a field with no name of its own is called by what is around it (field-context.ts), never ""
    .map((f) => ({ label: (labelOf(f.label) && f.label) || f.ctx?.name || `unnamed field ${f.ref}`, value: f.value, source: 'placeholder' as const, ref: f.ref, ...(f.ctx && { ctx: f.ctx }) }));
}

/** What the server knows of a field: what is around it, its page, its picture. */
export interface FieldInfo {
  ctx?: FieldCtx;
  step?: string;
  page?: number;
  shot?: string;
}
/** The questions for the labels still holding a placeholder: the model's own (from its ASK or STEP notes), else one made
 * from the label and what is around the field (field-context.ts). Never empty when `open` is not; never a "" name. */
export function placeholderQuestions(open: string[], asked: AskedQuestion[], noted: ClaimedField[], info: (label: string) => FieldInfo | undefined = () => undefined): AskQuestion[] {
  const out: AskQuestion[] = [];
  open.forEach((label, i) => {
    if (out.some((q) => q.fields?.some((f) => same(f, label)))) return;
    const own = asked.find((q) => q.fields?.some((f) => same(f, label))) ?? noted.find((n) => n.ask && same(n.label, label))?.ask;
    const at = info(label);
    const made = fieldQuestion(label, at?.ctx, at ?? {});
    const q: AskedQuestion = own
      ? { ...own, fields: own.fields?.length ? own.fields : [label], ...(/""/.test(own.label) && { label: made.label }) }
      : { id: `field${i + 1}`, label: made.label, type: 'text', why: made.why, fields: [label] };
    q.place = made.place;
    if (made.solo) q.solo = true;
    Object.assign(q, rulesFor(label, at?.ctx));
    if (at?.shot) q.shot = at.shot;
    // answered, but the form shows it another way ("1 month" → "30"): never the same question again; the form's value to confirm
    const answer = asked.find((x) => x.fields?.some((f) => same(f, label)))?.answer;
    const shown = answer ? noted.findLast((n) => same(n.label, label) && n.source !== 'placeholder' && !same(n.value, PLACEHOLDER_TEXT))?.value : undefined;
    if (shown && answer)
      Object.assign(q, { label: `The form shows "${shown}" for ${labelOf(label) ? `"${labelOf(label)}"` : 'this field'} (you answered "${answer}"). Is that right?`, type: 'text', options: undefined, suggested: shown, why: 'The site wrote your answer its own way. Keep it, or type what it should say.' });
    delete q.answer;
    out.push({ ...q, id: out.some((x) => x.id === q.id) ? `${q.id}-${i}`.slice(0, 40) : q.id, required: true });
  });
  return out.slice(0, 20);
}

// ---- normalising ------------------------------------------------------------

const asciiDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
/** Case, punctuation, spacing; Arabic diacritics and letter variants; "3,000" -> "3000". */
export const norm = (s: string) =>
  asciiDigits(s.normalize('NFKC'))
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/(\d)[,٬](?=\d{3}(?!\d))/g, '$1')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const tokens = (s: string) => norm(s).split(' ').filter(Boolean);
const STOP = new Set(['the', 'you', 'your', 'are', 'and', 'for', 'with', 'this', 'that', 'have', 'will', 'can', 'our', 'any', 'what', 'which', 'please', 'هل', 'في', 'من', 'علي', 'الي', 'ما', 'هو', 'هي']);
const content = (s: string) => tokens(s).filter((t) => !STOP.has(t) && !/^\d+$/.test(t) && t.length >= 2);

/** Every whole number the text states, also with its thousands or phone separators taken out. */
function numbersIn(text: string): Set<string> {
  const t = asciiDigits(text);
  const runs = (s: string) => s.match(/\d+/g) ?? [];
  return new Set([...runs(t), ...runs(t.replace(/(\d)[,.٬](?=\d{3}(?!\d))/g, '$1')), ...runs(t.replace(/(\d)[\s\-().]+(?=\d)/g, '$1'))]);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const pad = (n: number) => String(n).padStart(2, '0');
/** The dates a text states, as yyyy-mm-dd and yyyy-mm keys. dd/mm and mm/dd are both kept when both are valid. */
export function dateKeys(text: string): Set<string> {
  const t = asciiDigits(text).toLowerCase();
  const out = new Set<string>();
  const add = (y: number, m: number, d?: number) => {
    if (m < 1 || m > 12 || y < 1900 || y > 2100 || (d !== undefined && (d < 1 || d > 31))) return;
    out.add(`${y}-${pad(m)}`);
    if (d !== undefined) out.add(`${y}-${pad(m)}-${pad(d)}`);
  };
  const each = (re: string, f: (g: string[]) => void) => {
    for (const x of t.matchAll(new RegExp(re, 'g'))) f(x.slice(1));
  };
  each('\\b(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})\\b', ([y, m, d]) => add(+y, +m, +d));
  each('\\b(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4})\\b', ([a, b, y]) => (add(+y, +a, +b), add(+y, +b, +a)));
  each('\\b(\\d{4})[-/.](\\d{1,2})\\b(?![-/.]\\d)', ([y, m]) => add(+y, +m));
  each('(?<![\\d/.-])(\\d{1,2})[-/.](\\d{4})\\b', ([m, y]) => add(+y, +m));
  each(`\\b${MON}\\s+(?:(\\d{1,2})(?:st|nd|rd|th)?,?\\s+)?(\\d{4})\\b`, ([mon, d, y]) => add(+y, MONTHS.indexOf(mon) + 1, d ? +d : undefined));
  each(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON},?\\s+(\\d{4})\\b`, ([d, mon, y]) => add(+y, MONTHS.indexOf(mon) + 1, +d));
  return out;
}
/** The value is a date and nothing else ("03/2019", "26 Nov 2026"). */
const onlyDate = (v: string) => dateKeys(v).size > 0 && !/[\p{L}\p{N}]/u.test(asciiDigits(v).toLowerCase().replace(new RegExp(MON, 'g'), '').replace(/\d+(st|nd|rd|th)?/g, ''));

const YES = new Set(['yes', 'y', 'true', 'نعم', 'اجل']);
const NO = new Set(['no', 'n', 'false', 'لا']);
/** Yes / No by the leading word ("No, I do not need sponsorship" is No); undefined = not a yes/no answer. */
export const polarity = (v: string): boolean | undefined => {
  const first = tokens(v)[0];
  return first === undefined ? undefined : YES.has(first) ? true : NO.has(first) ? false : undefined;
};

/** The value is stated in the text: dates and numbers exactly, a short value as a phrase, a long one by strong overlap. */
export function foundIn(value: string, text: string): boolean {
  if (!value.trim() || !text.trim()) return false;
  if (onlyDate(value)) {
    const have = dateKeys(text);
    return [...dateKeys(value)].some((k) => have.has(k));
  }
  const vt = tokens(value);
  if (!vt.length) return false;
  const nums = vt.filter((x) => /^\d+$/.test(x));
  if (nums.length) {
    const have = numbersIn(text);
    if (!nums.every((n) => have.has(n))) return false;
    if (vt.length - nums.length <= 3) return true; // "3000 USD per month": the number is the fact, the rest its unit
  }
  if (vt.length <= 4) return ` ${norm(text)} `.includes(` ${vt.join(' ')} `);
  const words = [...new Set(content(value))];
  if (!words.length) return false;
  const have = new Set(tokens(text));
  return words.filter((w) => have.has(w)).length / words.length >= 0.8;
}

/** The label and a source line's key talk about the same thing ("authorized to work" ~ "Work authorization"). */
const sameTopic = (label: string, key: string) => {
  const a = content(label);
  const b = content(key);
  return a.some((x) => b.some((y) => x === y || (x.length >= 5 && y.length >= 5 && x.slice(0, 5) === y.slice(0, 5))));
};

/** A keyed source holds the value. A bare Yes / No only counts from a line about the same question. */
function inEntries(label: string, value: string, entries: Entry[]): boolean {
  const pol = polarity(value);
  if (pol !== undefined) return entries.some((e) => polarity(e.value) === pol && (e.key ? sameTopic(label, e.key) : tokens(e.value).length === tokens(value).length));
  return entries.some((e) => foundIn(value, e.value));
}

// ---- rules the RULES make the model fill itself -------------------------------

// The other answers the model writes itself ("about you", "why this role", a message to the hiring team).
const WRITTEN =
  /about (you|yourself|me)\b|introduce yourself|tell us|\bwhy\b|message|hiring (team|manager)|anything else|additional (info|information|comments)|personal statement|نبذه|عرفنا|لماذا|رساله/;
/** A written answer is kept short (a cover letter: 250-400 words) and states no number the CV, the job or the seeker's
 * own answers do not: an invented "30% faster" is shown to the seeker as unverified. */
export const WRITTEN_MAX_WORDS = 450;
export function writtenOk(v: string, c: ReviewContext): boolean {
  const words = v.trim().split(/\s+/).filter(Boolean).length;
  if (!words || words > WRITTEN_MAX_WORDS) return false;
  const stated = asciiDigits(v).replace(/(\d)[,٬](?=\d{3}(?!\d))/g, '$1').match(/\d+/g) ?? [];
  if (!stated.length) return true;
  const have = numbersIn([c.cv, c.job, lines(c.answers), lines(c.profile)].join('\n'));
  return stated.every((n) => have.has(n));
}

const COVER = /cover letter|motivation|رساله (تغطيه|تحفيزيه)|خطاب (التقديم|تغطيه)/;
const RULE_FILLS: { label: RegExp; ok: (v: string, c: ReviewContext, label: string) => boolean }[] = [
  { label: /postal|\bzip\b|post ?code|الرمز البريدي|رمز بريدي/, ok: (v) => /^[a-z0-9 -]{3,10}$/i.test(v.trim()) },
  { label: /availab|start date|start on|earliest start|when can you start|joining date|تاريخ (البدء|المباشره|الالتحاق)|متي يمكنك/, ok: (v, c) => dateKeys(v).has(c.today) },
  { label: /location|office|city|site|مكان|موقع|مدينه|فرع/, ok: (v, c) => foundIn(v, c.job) },
  { label: COVER, ok: (v, c) => c.coverLetter && writtenOk(v, c) },
  { label: WRITTEN, ok: (v, c, l) => !COVER.test(l) && writtenOk(v, c) }, // a cover letter stays under its setting
];
// lower case and Arabic letter variants only: the label regexes below need their spaces and hyphens
const labelText = (label: string) =>
  label.normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

// ---- sensitive questions, by the label (the model's say does not count) --------

const SENSITIVE: [SensitiveCategory, RegExp][] = [
  ['pay', /\b(salary|salaries|compensation|pay|wages?|ctc)\b|\brates?\b(?!\s+your)|راتب|رواتب|(^|\s)(ال)?اجر(?!ا)|تعويض|مرتب/],
  ['work_auth', /authori[sz]\w*\b.*\bwork\b|work authori[sz]|eligib\w* to work|right to work|work permit|legally (able|permitted|allowed) to work|تصريح (عمل|العمل)|مصرح|يحق لك العمل|اذن عمل/],
  ['sponsorship', /\bvisas?\b|sponsor|تاشيره|كفاله|كفيل/],
  ['legal', /criminal|convict|felon|misdemeanou?r|background check|non-?compete|جنائي|ادانه|سوابق|صحيفه الحاله الجنائيه|عدم المنافسه|التحقق من الخلفيه/],
  // The seeker's own name: a made-up or copied part ("Doe", "N/A", the first name again) is never sent unchecked.
  ['identity', /\b(first|last|middle|family|given|full|legal|preferred)[\s-]*name\b|\bsurname\b|^(your )?name\W*$|الاسم (الاول|الاخير|الكامل|بالكامل)|اسم العائله|^الاسم\W*$/],
  ['demographic', /gender|\bsex\b|\brace\b|racial|ethnic|disabilit|disabled|veteran|pronoun|الجنس|النوع الاجتماعي|العرق|عرقي|اعاقه|الاعاقه|محارب|المحاربين القدامي/],
];
export function sensitivity(label: string): SensitiveCategory | undefined {
  const l = labelText(label);
  return SENSITIVE.find(([, re]) => re.test(l))?.[0];
}

const FILE = /\.(pdf|docx?|rtf|odt|txt)$/i;
// The resume claimed as attached: not on the page = never auto-submitted.
const isResume = (f: { source: string; value: string }) => f.source === 'cv' && FILE.test(f.value.trim());
// The cover-letter PDF Plato wrote, listed as uploaded: real only when the upload ran.
const isLetterFile = (f: { source: string; value: string; label: string }) => f.source === 'rule' && FILE.test(f.value.trim()) && COVER.test(labelText(f.label));

/** The value itself is in the claimed source. */
function valueOk(f: ClaimedField, c: ReviewContext): boolean {
  switch (f.source) {
    case 'cv':
      return polarity(f.value) === undefined && foundIn(f.value, c.cv); // a CV states facts, never a Yes or a No
    case 'answer':
      return inEntries(f.label, f.value, c.answers);
    case 'profile':
      return inEntries(f.label, f.value, c.profile);
    case 'job':
      return foundIn(f.value, c.job);
    case 'rule': {
      const l = labelText(f.label);
      return RULE_FILLS.some((r) => r.label.test(l) && r.ok(f.value, c, l));
    }
    case 'guess':
    case 'placeholder':
      return false;
  }
}

const lines = (es: Entry[]) => es.map((e) => (e.key ? `${e.key}: ${e.value}` : e.value)).join('\n');
/** The text an evidence quote is looked up in. Saved answers also as PROFILE shows them ("Answered before: …"). */
function sourceText(source: ClaimedField['source'], c: ReviewContext): string | null {
  if (source === 'cv') return c.cv;
  if (source === 'job') return c.job;
  if (source === 'profile') return lines(c.profile);
  if (source === 'answer') return `${lines(c.answers)}\n${lines(c.profile.filter((e) => /^(Answered before|Seeker's answer for forms)\b/.test(e.key ?? '')))}`;
  return null;
}
const phraseIn = (quote: string, text: string) => !!norm(quote) && ` ${norm(text)} `.includes(` ${norm(quote)} `);

function verify(f: ClaimedField, c: ReviewContext, sensitive: boolean): boolean {
  if (f.source === 'cv' && FILE.test(f.value.trim())) return c.resumeUploaded;
  if (isLetterFile(f)) return c.coverLetter && !!c.coverLetterUploaded;
  const direct = valueOk(f, c);
  const text = f.evidence ? sourceText(f.source, c) : null;
  if (!f.evidence || text === null) return direct;
  // The quote the model relied on: it backs a Yes/No or a derived value, but a number only when the quote holds that
  // number. A sensitive field still needs its value itself in the source.
  const quoted = phraseIn(f.evidence, text);
  const nums = onlyDate(f.value) ? [] : tokens(f.value).filter((t) => /^\d+$/.test(t));
  if (nums.length) {
    const inQuote = numbersIn(f.evidence);
    return quoted && nums.every((n) => inQuote.has(n)) && (!sensitive || direct);
  }
  if (sensitive) return direct;
  // A quote backs a bare Yes/No (the CV states the fact, not the word), or a value the quote itself contains. A real
  // quote never verifies a different answer ("heard via LinkedIn" does not back "Social media").
  const backs = YES_NO.test(norm(f.value)) || phraseIn(f.value, f.evidence);
  return direct || (quoted && backs);
}
const YES_NO = /^(yes|no|y|n|true|false|نعم|لا|اه|ايوه)$/;

export const CHECK_DATE = 'Check this date: the site may read day and month the other way round.';
export function checkField(f: ClaimedField, c: ReviewContext): ReviewField {
  const category = sensitivity(f.label);
  // "01/02/2027" is 1 Feb or 2 Jan: never taken as the seeker's date by itself; the review holds for them to look
  // written exactly as in its source: no doubt. A CV or profile date only gets the note; a seeker's answer (a former
  // placeholder) holds the review, since the site may have rewritten it the other way round
  const exact = c.answers.some((e) => same(e.value, f.value)) || (f.source === 'cv' && c.cv.includes(f.value.trim())) || (f.source === 'profile' && c.profile.some((e) => same(e.value, f.value)));
  const odd = onlyDate(f.value) && [...dateKeys(f.value)].filter((k) => k.length === 10).length > 1 && !exact;
  const verified = !(odd && f.source === 'answer') && verify(f, c, !!category);
  const evidence = odd ? CHECK_DATE : f.evidence;
  return {
    label: f.label,
    value: f.value.slice(0, 2000),
    source: f.source === 'placeholder' ? 'guess' : f.source, // never reached: a list with a placeholder is not reviewed
    ...(evidence && { evidence }),
    verified,
    status: f.source === 'guess' || f.source === 'placeholder' ? 'guess' : verified ? 'ok' : 'unverified',
    sensitive: !!category,
    ...(category && { category }),
  };
}

// ---- what stops a complete form (owner, 27 Dec) ---------------------------------
// Plato always sends a complete form. It stops before Submit only for:
// - a visa / sponsorship, criminal record / background, or work authorisation answer that is guessed or not found in
//   the seeker's data ('sensitive');
// - a CV upload that never took, or a cover-letter file whose upload never ran: the form would go out broken ('upload');
// - a date the seeker gave that the form shows in an order that reads both ways (01/02/2027): it may go out as the wrong
//   date ('date');
// - no field list at all: none of the checks above can be made ('no_list').
// Every other answer (name, gender, pay found in the profile, a plain guess like "How did you hear about us?") is sent.
// Salary is never guessed and never a stop here: an amount the seeker's data does not hold is a question (payQuestions).
export const HOLD_CATEGORIES: readonly SensitiveCategory[] = ['work_auth', 'sponsorship', 'legal'];

/** The answers checked before Submit, and whether Plato stops for the seeker (above). `fields` null = no valid list. */
export function buildReview(fields: ClaimedField[] | null, c: ReviewContext): Review {
  const checked = (fields ?? []).map((f) => checkField(f, c));
  const complete = fields !== null;
  const off = (f: ReviewField) => f.status !== 'ok';
  const holdReason: Review['holdReason'] = !complete
    ? 'no_list'
    : checked.some((f) => off(f) && !!f.category && HOLD_CATEGORIES.includes(f.category))
      ? 'sensitive'
      : checked.some((f) => off(f) && (isResume(f) || isLetterFile(f)))
        ? 'upload'
        : checked.some((f) => off(f) && f.evidence === CHECK_DATE)
          ? 'date'
          : undefined;
  return { fields: checked, complete, hold: !!holdReason, ...(holdReason && { holdReason }) };
}

/** Salary is never guessed (owner, 27 Dec): it comes from the seeker's own data (the profile's expected salary, their
 * answers). A pay field whose value none of it holds becomes a placeholder with a question for the seeker, so the form
 * waits for their answer (needs you) and is never sent with a made-up amount. Other fields are returned as they are. */
export function payQuestions(fields: ClaimedField[], c: ReviewContext): ClaimedField[] {
  return fields.map((f) =>
    f.source !== 'placeholder' && sensitivity(f.label) === 'pay' && checkField(f, c).status !== 'ok'
      ? {
          ...f,
          source: 'placeholder' as const,
          ask: f.ask ?? {
            id: 'salary',
            label: `What should Plato enter for "${f.label.slice(0, 200)}"?`,
            type: 'text' as const,
            why: 'Plato never guesses a salary, and your profile has no amount it can use for this field.',
            fields: [f.label],
          },
        }
      : f,
  );
}

/** PROFILE text -> keyed entries: `Key: value`, or `Seeker's answer for forms: "question": value`. */
export const profileEntries = (summary: string): Entry[] =>
  summary
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      const m = /^(.*?"[^"]*"|[^:]*):\s(.*)$/.exec(l);
      return m ? { key: m[1], value: m[2] } : { value: l };
    });

/** What the seeker typed in this conversation: their structured answers, and each "label: value" part of their text. */
export const saidEntries = (text: string | undefined, answers: { label: string; value: string }[] | undefined): Entry[] => [
  ...(answers ?? []).map((a) => ({ key: a.label, value: a.value })),
  ...(text ?? '')
    .split(/[;\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((seg) => {
      const i = seg.lastIndexOf(':');
      return i > 0 && seg.slice(i + 1).trim() ? { key: seg.slice(0, i), value: seg.slice(i + 1).trim() } : { value: seg };
    }),
];
