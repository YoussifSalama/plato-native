// Where one application of the extension stands, in the words the seeker reads. One place, so the Applications
// page, "Plato at work", the top-bar pill and Home always say the same thing about the same job. Pure.
export type Stage =
  | 'needs'
  | 'working'
  | 'ready' // waiting for its turn, the CV is there
  | 'tailoring' // its tailored CV is being made, or is next to be made
  | 'sent'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface StageItem {
  state: string;
  resume_choice?: string | null;
  resume_state?: string | null;
  waiting?: unknown;
  web_answer?: unknown;
}

/** What the run stopped for (ApplyBatchItem.waiting). */
export interface Waiting {
  kind: 'ask' | 'review' | 'captcha' | 'site' | 'stop' | 'verify';
  text: string;
  questions?: {
    id: string;
    label: string;
    type: string;
    options?: string[];
    other?: boolean;
    why?: string;
    required?: boolean;
    suggested?: string;
    fields?: string[];
    place?: string; // which form field it is, in words (v3/field-context.ts)
    shot?: string; // the key of that field's picture (field-shots.service.ts)
    solo?: boolean; // about this form's own unnamed field: never grouped with another form's question
    input?: 'number' | 'date' | 'email' | 'url' | 'phone'; // what the field accepts (answer-rules.ts)
    min?: string;
    max?: string;
    maxLength?: number;
    pattern?: string;
  }[];
  // The AI check of the seeker's answers on Plato (answer-check.service.ts), per question id: how many rounds it had,
  // and why the last answer did not fit (shown with the question again)
  checks?: Record<
    string,
    { rounds: number; answer?: string; reason?: string; suggestion?: string }
  >;
  at?: string;
  given?: { id: string; value: string }[]; // answers given so far, one question at a time (round-questions.ts)
  looped?: boolean; // the extension's batch looped every job: the platform may ask now (owner, 23 Dec)
}

/** What the seeker did on Plato about it (ApplyBatchItem.web_answer), for the browser that holds the job. */
export interface WebAnswer {
  answers: { id: string; label: string; value: string }[];
  skip?: boolean; // let the job go
  go?: boolean; // "Try again" / "I did it, continue"
  submit?: boolean; // with go: they checked the answers, send it
  at: string;
}
// Rows written before 24 Dec hold `{ unset: true }` in these two fields (Prisma stores it as the value of a Json
// field instead of clearing it): only a value with its own words counts.
export const asked = (i: { waiting?: unknown }) => {
  const w = i.waiting as Waiting | null | undefined;
  return w?.text ? w : null;
};
export const webAnswer = (i: { web_answer?: unknown }) => {
  const a = i.web_answer as WebAnswer | null | undefined;
  return a?.at ? a : null;
};

/** Why a queued job may not start yet: its CV is still being made, or the seeker wants to see it first. */
export function heldBy(
  item: StageItem,
  batch: { hold?: boolean | null } | null | undefined,
  approved: boolean,
): 'tailoring' | 'review' | null {
  if (item.state !== 'PENDING' || item.resume_choice !== 'tailored')
    return null;
  if (item.resume_state === 'waiting' || item.resume_state === 'tailoring')
    return 'tailoring';
  return batch?.hold && !approved ? 'review' : null;
}

const WORKING: Record<string, [number, string]> = {
  CLAIMED: [55, 'Opening the job page'],
  PREPARING: [60, 'Opening the job page'],
  FILLING: [80, 'Filling the form'],
  REVIEW: [80, 'Filling the form'],
  AWAITING_SUBMIT: [95, 'Sending now'],
};

export function stageOf(
  item: StageItem,
  held: 'tailoring' | 'review' | null = null,
): { stage: Stage; percent: number; step: string } {
  const st = item.state;
  if (st === 'SUBMITTED_CONFIRMED' || st === 'SUBMITTED_ATTESTED')
    return { stage: 'sent', percent: 100, step: 'Sent' };
  if (st === 'FAILED')
    return { stage: 'failed', percent: 0, step: "Didn't go through" };
  if (st === 'SKIPPED')
    return { stage: 'skipped', percent: 0, step: 'Skipped' };
  if (st === 'CANCELLED')
    return { stage: 'cancelled', percent: 0, step: 'Removed' };
  // Its browser went away while it waited for the seeker (the lease ran out): still theirs to answer, nothing starts it.
  if (st === 'PENDING' && asked(item)?.looped && !webAnswer(item))
    return { stage: 'needs', percent: 80, step: 'Needs you' };
  if (st === 'PENDING') {
    if (held === 'tailoring')
      return item.resume_state === 'tailoring'
        ? { stage: 'tailoring', percent: 35, step: 'Tailoring your CV' }
        : { stage: 'tailoring', percent: 10, step: 'Next in line' };
    if (held === 'review')
      return {
        stage: 'ready',
        percent: 45,
        step: 'CV ready, waiting for your OK',
      };
    return item.resume_choice === 'tailored' && item.resume_state === 'ready'
      ? { stage: 'ready', percent: 45, step: 'CV ready, next in line' }
      : { stage: 'ready', percent: 15, step: 'Next in line' };
  }
  const [percent, step] = WORKING[st] ?? [80, 'Filling the form'];
  // Questions are asked without a change of state (the run carries on when they are answered).
  if (st === 'NEEDS_USER' || st === 'VERIFY' || asked(item))
    return { stage: 'needs', percent, step: 'Needs you' };
  return { stage: 'working', percent, step };
}

/** What the seeker is asked, from the run's own words; null = nothing is asked. */
export function waitingOf(item: {
  state: string;
  waiting?: unknown;
  detail?: unknown;
}): Waiting | null {
  if (item.state === 'VERIFY')
    return {
      kind: 'verify',
      text: 'Plato pressed Send but the site never confirmed it. Check the page to be sure.',
    };
  const w = asked(item);
  if (w) return w;
  if (item.state !== 'NEEDS_USER') return null;
  const last = (item.detail as { last?: { message?: string } } | null)?.last;
  return {
    kind: 'stop',
    text: last?.message ?? 'One step on the site needs you.',
  };
}

/**
 * Nothing is asked mid-batch (owner, 23 Dec): a job waiting for the seeker reads as still in progress until the
 * extension says its batch looped every job (waiting.looped), or no linked browser is working (offline). VERIFY is
 * not a question of the batch: it always shows.
 */
export function quiet(
  s: ReturnType<typeof stageOf>,
  item: StageItem,
  online: boolean,
): ReturnType<typeof stageOf> {
  if (s.stage !== 'needs' || item.state === 'VERIFY' || !online) return s;
  if (asked(item)?.looped) return s;
  return { stage: 'working', percent: s.percent, step: 'Filling the form' };
}
