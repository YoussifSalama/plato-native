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
  }[];
  at?: string;
  given?: { id: string; value: string }[]; // answers given so far, one question at a time (round-questions.ts)
  looped?: boolean; // the extension's batch looped every job: the platform may ask now (owner, 23 Dec)
}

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
  if (st === 'NEEDS_USER' || st === 'VERIFY' || item.waiting)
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
  const w = item.waiting as Waiting | null | undefined;
  if (w?.text) return w;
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
  if ((item.waiting as Waiting | null | undefined)?.looped) return s;
  return { stage: 'working', percent: s.percent, step: 'Filling the form' };
}
