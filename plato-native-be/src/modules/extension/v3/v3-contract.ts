import { z } from 'zod';

// Engine v3 wire contract between the backend (the brain: it talks to Claude) and the extension (the executor: it
// runs each browser action in the seeker's own browser). One HTTP exchange per model turn:
//   POST /extension/v1/items/:id/v3/turn  { event, results?, text? }  ->  { calls } | { outcome }
// The call/result shapes mirror Anthropic's browser use tool members, so the executor is a plain driver.

export const V3_CONTRACT_VERSION = 1;
export const PAGE_KINDS = [
  'APPLICATION_FORM',
  'ACCOUNT_SIGNUP',
  'LOGIN',
  'EMAIL_VERIFICATION',
  'CAPTCHA',
  'SUBMITTED',
  'JOB_DESCRIPTION',
  'UNKNOWN',
] as const;

/** The page an application starts on: apply_url when the job has one, else the listing. Board jobs (LinkedIn) store apply_url as '' (not null); `??` kept it and `new URL('')` threw (2026-10-30). */
export const applyPageOf = (job: {
  apply_url?: string | null;
  url: string;
}): string =>
  // the first link a browser can open: a mailto: or junk apply_url falls back to the posting
  [job.apply_url, job.url].find(
    (u) => !!u && URL.canParse(u) && /^https?:$/.test(new URL(u).protocol),
  ) ?? job.url;

export const callResultSchema = z.object({
  call_id: z.string().min(1).max(64),
  ok: z.boolean(),
  // what the member returned, as the tool contract renders it (text for most members, image for screenshot/zoom)
  text: z.string().max(60_000).optional(),
  image: z
    .object({
      media_type: z.enum(['image/png', 'image/jpeg', 'image/webp']),
      data: z.string().max(6_000_000),
    })
    .optional(),
  // the open tabs after the call (exactly one active) and what changed; omitted on an error
  state: z
    .object({
      tabs: z
        .array(
          z.object({
            tab_id: z.string().max(64),
            title: z.string().max(4096),
            url: z.string().max(4096),
            active: z.boolean().optional(),
          }),
        )
        .max(100),
      state_changes: z
        .array(z.record(z.string(), z.unknown()))
        .max(200)
        .optional(),
    })
    .optional(),
  error: z.string().max(600).optional(),
  // the executor really pressed a gated control (Submit, or one that leaves the form) after Submit was allowed
  submit_pressed: z.boolean().optional(),
});
export type CallResult = z.infer<typeof callResultSchema>;

export const turnRequestSchema = z.object({
  // start: open the conversation. results: the previous turn's calls were run. seeker_answer: the seeker answered an ASK.
  // solved: the seeker cleared a human check. submit: the item is armed, the model may press Submit once.
  // continue: the seeker did what the site needed (made the account, signed in, confirmed the email) or looked at the page; carry on from it.
  // replay: the job's tab was closed before the end and opened again: a fresh conversation that first refills the recorded pages by script.
  event: z.enum([
    'start',
    'replay',
    'results',
    'seeker_answer',
    'solved',
    'submit',
    'check',
    'continue',
    'shots',
  ]),
  results: z.array(callResultSchema).max(64).optional(),
  text: z.string().max(4000).optional(),
  // seeker_answer: the structured answers behind `text` (one per question the brain asked), when the panel's form collected them
  answers: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().min(1).max(300),
        value: z.string().max(2000),
      }),
    )
    .max(20)
    .optional(),
  // shots: the pictures of the fields the last response asked for (TurnResponse.shots), a small JPEG each; nothing else
  shots: z
    .array(
      z.object({
        key: z.string().regex(/^[a-f0-9]{24}$/),
        image: z.string().min(16).max(560_000),
      }),
    )
    .max(10)
    .optional(),
  // submit: the seeker approved the review list the panel showed them. Required while that review holds Submit.
  approved: z.boolean().optional(),
  // the page as the extension's classifier sees it now (plato-extension src/dom/page-state.ts): a hint for the brain, and the log
  page: z
    .object({
      kind: z.enum(PAGE_KINDS),
      url: z.string().max(4096),
      fields: z.number().int().min(0).max(10_000),
    })
    .optional(),
});
export type TurnRequest = z.infer<typeof turnRequestSchema>;

export interface BrowserCall {
  call_id: string;
  name: string; // member name: navigate, read_page, left_click, type, form_input, file_upload, screenshot, ...
  input: Record<string, unknown>;
}

// A question the brain cannot answer from the profile, shaped so the panel can draw the right control instead of a
// text box: Yes/No pills, a choice list, several picks, a short value, or a sentence. The brain asks them all at once.
export const askQuestionSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9_-]+$/i),
  label: z.string().min(1).max(300), // a complete question the seeker can answer without seeing the page
  type: z.enum(['boolean', 'choice', 'multi', 'text', 'textarea']),
  options: z.array(z.string().min(1).max(120)).max(20).optional(),
  other: z.boolean().optional(), // "Something else" with a free text box, beside the options
  why: z.string().max(300).optional(), // the form field behind it and the fact the profile lacks
  required: z.boolean().optional(), // default true
  fields: z.array(z.string().min(1).max(300)).max(20).optional(), // the form labels that hold a placeholder until this is answered
  // Set by the backend, never the model: the seeker's closest earlier answer (semantic search), pre-filled.
  suggested: z.string().max(1000).optional(),
  suggestedFrom: z.string().max(300).optional(),
  // Set by the backend, never the model (field-context.ts, field-shots.service.ts): which field it is in words, the key
  // of its picture, and whether it is this one form's own unnamed field (never grouped with another form's question).
  place: z.string().max(400).optional(),
  shot: z
    .string()
    .regex(/^[a-f0-9]{24}$/)
    .optional(),
  solo: z.boolean().optional(),
  // What the field accepts (field-context.ts FieldRules): the answer is checked against it before it is sent
  input: z.enum(['number', 'date', 'email', 'url', 'phone']).optional(),
  min: z.string().max(40).optional(),
  max: z.string().max(40).optional(),
  maxLength: z.number().int().positive().max(100_000).optional(),
  pattern: z.string().max(80).optional(),
});
export type AskQuestion = z.infer<typeof askQuestionSchema>;
export const askSchema = z.object({
  questions: z.array(askQuestionSchema).min(1).max(20),
});

export const REVIEW_SOURCES = [
  'cv',
  'answer',
  'profile',
  'job',
  'rule',
  'guess',
] as const;
export type ReviewSource = (typeof REVIEW_SOURCES)[number];
export type SensitiveCategory =
  'pay' | 'work_auth' | 'sponsorship' | 'legal' | 'identity' | 'demographic';
/** One field the model filled, as the backend checked it (review.ts): the model's label alone is never trusted. */
export interface ReviewField {
  label: string;
  value: string;
  source: ReviewSource;
  evidence?: string;
  verified: boolean; // the backend found the value in the claimed source
  status: 'ok' | 'unverified' | 'guess';
  sensitive: boolean;
  category?: SensitiveCategory;
}
export interface Review {
  fields: ReviewField[];
  complete: boolean; // false when the model never sent a valid list
  hold: boolean; // the extension must stop before Submit
  holdReason?: 'sensitive' | 'upload' | 'date' | 'no_list'; // why Plato stops before Submit (review.ts buildReview)
}
/** The Review as kept on the item (detail.review) and the application (evidence.review). */
export type StoredReview = Review & {
  summary?: string;
  at?: string;
  approvedBy?: 'user' | 'auto';
  approvedAt?: string;
};

export type Outcome =
  | { kind: 'submit_ready'; summary: string; review: Review }
  | { kind: 'ask'; question: string; questions: AskQuestion[] } // question: the one-line summary; questions: what the panel draws
  | { kind: 'captcha'; text: string }
  | { kind: 'closed'; reason: string }
  | { kind: 'blocked'; reason: string }
  | {
      kind: 'site';
      page: 'ACCOUNT_SIGNUP' | 'LOGIN' | 'EMAIL_VERIFICATION' | 'UNKNOWN';
      reason: string;
    } // the seeker must act on the site first, or the brain cannot tell what the page is
  | { kind: 'confirmed'; quote: string }
  | { kind: 'refused'; quote: string }
  | { kind: 'unconfirmed'; text: string }
  | { kind: 'error'; message: string; fatal?: boolean; code?: string }; // fatal: the request itself is wrong (a 4xx other than 429), retrying cannot help; code: errorCode(), in the server log and the seeker's stop

/** parseOutcome's result: a SUBMIT_READY becomes an Outcome once the backend has checked its field list (review.ts). */
export type ParsedOutcome =
  | Exclude<Outcome, { kind: 'submit_ready' }>
  | { kind: 'submit_ready'; summary: string };

export type TurnResponse =
  | {
      version: 1;
      turn: number;
      calls: BrowserCall[];
      submit_allowed: boolean;
      shots?: FieldShot[]; // before running the calls: picture these fields (a question will be about them)
      placeholders?: string[]; // form labels still holding a placeholder: the executor never presses Submit while any
      careful?: true; // none open, but answers were put in: a step press on a page with no fields is refused (it may send)
    }
  | { version: 1; turn: number; outcome: Outcome; shots?: FieldShot[] };
/** A field the extension pictures in its place on the form (a small JPEG around it) and uploads under `key`. */
export interface FieldShot {
  key: string;
  ref: string;
}

const KEYWORD =
  /^(?:(?:SUBMIT_READY|UNCONFIRMED|CONFIRMED|REFUSED|CAPTCHA|CLOSED|BLOCKED|ACCOUNT_REQUIRED|LOGIN_REQUIRED|VERIFY_EMAIL|UNKNOWN_PAGE)\b|ASK\s*:)/i;
const SITE = {
  ACCOUNT_REQUIRED: 'ACCOUNT_SIGNUP',
  LOGIN_REQUIRED: 'LOGIN',
  VERIFY_EMAIL: 'EMAIL_VERIFICATION',
  UNKNOWN_PAGE: 'UNKNOWN',
} as const;

/** The model's final text, mapped to an outcome the state machine understands. The keyword may follow a sentence
 * of its own ("All fields hold a value.\nSUBMIT_READY …"): the LAST line that starts with one is the answer. */
export function parseOutcome(text: string): ParsedOutcome {
  const lines = text.trim().split('\n');
  const at = lines.findLastIndex((l) => KEYWORD.test(l.trim()));
  const t = (at >= 0 ? lines.slice(at).join('\n') : text).trim();
  const m = (re: RegExp) => re.exec(t)?.[1]?.trim() ?? '';
  // the field list (a ```json block or a bare object) follows the summary; it is read by review.ts, not shown here
  if (/^SUBMIT_READY\b/i.test(t))
    return {
      kind: 'submit_ready',
      summary: m(/^SUBMIT_READY[:\s\-—–]*([^`{]*)/i)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 400),
    };
  if (/^CONFIRMED\b/i.test(t))
    return {
      kind: 'confirmed',
      quote: m(/^CONFIRMED[:\s\-—–]*([\s\S]*)$/i).slice(0, 300),
    };
  if (/^REFUSED\b/i.test(t))
    return {
      kind: 'refused',
      quote: m(/^REFUSED[:\s\-—–]*([\s\S]*)$/i).slice(0, 300),
    };
  if (/^UNCONFIRMED\b/i.test(t))
    return { kind: 'unconfirmed', text: t.slice(0, 300) };
  if (/^CAPTCHA\b/i.test(t)) return { kind: 'captcha', text: t.slice(0, 300) };
  if (/^ASK\s*:/i.test(t)) return parseAsk(m(/^ASK\s*:\s*([\s\S]*)$/i));
  if (/^CLOSED\b/i.test(t))
    return {
      kind: 'closed',
      reason: m(/^CLOSED[:\s\-—–]*([\s\S]*)$/i).slice(0, 300),
    };
  const site =
    /^(ACCOUNT_REQUIRED|LOGIN_REQUIRED|VERIFY_EMAIL|UNKNOWN_PAGE)\b[:\s\-—–]*([\s\S]*)$/i.exec(
      t,
    );
  if (site)
    return {
      kind: 'site',
      page: SITE[site[1].toUpperCase() as keyof typeof SITE],
      reason: site[2].trim().slice(0, 300),
    };
  if (/^BLOCKED\b/i.test(t))
    return {
      kind: 'blocked',
      reason: m(/^BLOCKED[:\s\-—–]*([\s\S]*)$/i).slice(0, 300),
    };
  // no keyword: the model stopped talking; treat as blocked with its words, never as success
  return {
    kind: 'blocked',
    reason: (t || 'The model ended without a result.').slice(0, 300),
  };
}

/** `ASK: <one line>` followed by a ```json {"questions":[…]} block (or a bare object). A missing or malformed block
 * still asks: the line becomes one free-text question, so the seeker is never shown nothing. */
export function parseAsk(body: string): Extract<Outcome, { kind: 'ask' }> {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(body);
  const open = body.indexOf('{');
  const raw =
    fence?.[1] ??
    (open >= 0 ? body.slice(open, body.lastIndexOf('}') + 1) : '');
  const line = (
    fence ? body.slice(0, fence.index) : open >= 0 ? body.slice(0, open) : body
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
  let questions: AskQuestion[] | undefined;
  if (raw) {
    try {
      const parsed = askSchema.safeParse(JSON.parse(raw));
      if (parsed.success) questions = parsed.data.questions;
    } catch {
      /* not JSON: the line alone is asked */
    }
  }
  const seen = new Set<string>();
  questions = questions
    ?.filter((q) => !seen.has(q.id) && seen.add(q.id))
    .map((asked) => {
      const q = { ...asked }; // place, shot and solo are the backend's own, never the model's
      delete q.place;
      delete q.shot;
      delete q.solo;
      const options =
        q.type === 'boolean' ? ['Yes', 'No'] : q.options?.filter(Boolean);
      // a choice with no options is a free answer; a boolean always has its two
      const type =
        (q.type === 'choice' || q.type === 'multi') && !options?.length
          ? 'text'
          : q.type;
      return {
        ...q,
        type,
        ...(options?.length && { options }),
        required: q.required !== false,
      };
    });
  const question =
    line ||
    questions?.map((q) => q.label).join(' ') ||
    'Plato needs an answer from you to finish this application.';
  return {
    kind: 'ask',
    question,
    questions: questions?.length
      ? questions
      : [{ id: 'answer', label: question, type: 'textarea', required: true }],
  };
}

/** POST items/:id/v3/email-code: the page asking for an emailed code or link, and since when to look. */
export const emailCodeSchema = z
  .object({
    url: z.url({ protocol: /^https?$/ }).max(4096),
    since: z.iso.datetime(),
  })
  .strict();
