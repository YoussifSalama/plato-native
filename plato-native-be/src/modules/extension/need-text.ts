import type { Waiting } from './stage';

// What a job waits for, in words every seeker understands (owner, 26 Dec: never the model's own text such as "You told
// me twice to leave it empty... SUBMIT_READY"). One mapping, used by the Applications page and the extension panel
// alike, so both say the same sentence about the same job. A server problem carries its error code. Pure.

/** The last stop a run reported (ApplyBatchItem.detail.stops[-1]): why it stopped, as one code, and the seeker's code. */
export interface StopNote {
  reason?: string;
  code?: string;
  at?: string;
}

const TAB = 'the job’s tab';
const CONTINUE = 'then press “I did it, continue” on Plato';
const TRY = 'then press Try again on Plato';
// Plato's own failures: the seeker can only try again, and sends us the code if it happens again.
const SERVER = new Set(['server-error', 'ai-error']);
const ALREADY =
  /already (been )?(used to )?appl(y|ied)|already (submitted|sent)|duplicate application/i;
const FILE =
  /\b(upload|attach)|\bfile\b|document|portfolio|references?\b|transcript|certificate/i;

const BY_REASON: Record<string, string> = {
  'account-signup': `The job’s site wants you to create an account there. Create it in ${TAB}, ${CONTINUE}.`,
  login: `The job’s site asks you to sign in to your account there. Sign in in ${TAB}, ${CONTINUE}.`,
  'email-verification': `The job’s site sent a code or a link to your email. Enter it in ${TAB}, ${CONTINUE}.`,
  'login-or-captcha': `The job’s site wants you to sign in or to prove you’re a person. Do it in ${TAB}, ${CONTINUE}.`,
  captcha: `The job’s site wants to check that you’re a person. Do the check in ${TAB}, ${CONTINUE}.`,
  'unknown-page': `Plato couldn’t tell what the job’s page is showing, so it stopped instead of guessing. Look at ${TAB}, ${TRY}.`,
  page_not_ready: `The job’s page didn’t finish loading. Look at ${TAB}, ${TRY}.`,
  site_access: `Plato isn’t allowed on this job’s site yet. Press “Allow Plato on job sites” in the Plato extension, ${TRY}.`,
  access: `Plato isn’t allowed on this job’s site yet. Press “Allow Plato on job sites” in the Plato extension, ${TRY}.`,
  loop: `Plato got stuck on a step of this form and stopped. Nothing was sent. Look at ${TAB}, ${TRY}, or skip the job.`,
  'too-many-steps': `This form took longer than Plato goes on its own, so it stopped. Nothing was sent. Look at ${TAB}, ${TRY}.`,
  navigation: `Plato couldn’t move this form to its next page. Nothing was sent. Look at ${TAB}, ${TRY}, or skip the job.`,
  blocked: `Plato got stuck on this form and stopped. Nothing was sent. Look at ${TAB}, ${TRY}, or skip the job.`,
  'ai-asked': `Plato got stuck on this form and stopped. Nothing was sent. Look at ${TAB}, ${TRY}, or skip the job.`,
  refused: `The job’s site refused the application when Plato sent it, so it wasn’t counted as sent. Look at ${TAB}, ${TRY}, or skip the job.`,
  'page-lost': `Plato lost the job’s tab (it was closed or stopped answering). Nothing was sent. Press Try again on Plato.`,
  'out-of-tokens':
    'You’ve used all your Plato tokens, so Plato stopped here. Nothing was sent. Get more tokens on Plato, then press Try again.',
  'email-unverified':
    'Confirm your email on Plato to use your free tokens, then press Try again. Nothing was sent.',
  'sent-with-placeholder': `The site may have received this application while some answers were still temporary, so Plato didn’t count it as sent. Look at ${TAB}.`,
  'resume-choice':
    'Plato doesn’t know which CV to send for this job. Choose one on Plato, then press Try again.',
  'unanswered-fields':
    'The form has required questions Plato can’t answer from your profile. Answer them on Plato and Plato finishes the form.',
  questions:
    'The form has required questions Plato can’t answer from your profile. Answer them on Plato and Plato finishes the form.',
  'server-error':
    'Plato’s server had a problem, so it stopped. Nothing was sent. Press Try again on Plato.',
  'ai-error':
    'Plato’s server had a problem, so it stopped. Nothing was sent. Press Try again on Plato.',
};

const quote = (t: string) =>
  `“${t.trim().replace(/\s+/g, ' ').replace(/[“”"]/g, '').slice(0, 120)}”`;

/** The last stop, when it belongs to what the job waits for now (an older run's stop does not). */
export function stopOf(
  detail: unknown,
  w?: { at?: string } | null,
): StopNote | null {
  const last = (detail as { stops?: StopNote[] } | null)?.stops?.at(-1);
  if (!last) return null;
  const at = Date.parse(last.at ?? '');
  const since = Date.parse(w?.at ?? '');
  return Number.isFinite(at) && Number.isFinite(since) && at < since - 5_000
    ? null
    : last;
}

/** The sentence a seeker reads about a job that needs them, and the error code when Plato itself failed. */
export function plainNeed(
  w: Pick<Waiting, 'kind' | 'text' | 'questions'>,
  stop?: StopNote | null,
): { text: string; code?: string } {
  if (w.kind === 'verify')
    return {
      text: 'Plato pressed Send, but the site never confirmed it got the application. Look at the job’s page and tell Plato on Plato whether it was sent.',
    };
  if (w.kind === 'review')
    return {
      text: 'The form is filled. Check Plato’s answers on Plato, then Plato sends it.',
    };
  if (w.kind === 'ask') {
    const qs = w.questions ?? [];
    const file = qs.find((q) => FILE.test(q.label));
    if (file)
      return {
        text: `The form needs a file Plato doesn’t have for you: ${quote(file.label)}. Add it on Plato, or skip this job.`,
      };
    if (qs.length === 1)
      return {
        text: `The form asks something Plato can’t answer from your profile: ${quote(qs[0].label)}. Answer it on Plato and Plato finishes the form.`,
      };
    if (qs.length > 1)
      return {
        text: `The form asks ${qs.length} things Plato can’t answer from your profile, like ${quote(qs[0].label)}. Answer them on Plato and Plato finishes the form.`,
      };
    return {
      text: 'The form asks something Plato can’t answer from your profile. Answer it on Plato and Plato finishes the form.',
    };
  }
  const reason = stop?.reason ?? '';
  const code = SERVER.has(reason) && stop?.code ? stop.code : undefined;
  if (w.kind === 'captcha' && !BY_REASON[reason])
    return { text: BY_REASON.captcha };
  if (ALREADY.test(w.text ?? '') && !code)
    return {
      text: `The job’s site says you already applied to this job. If you did it yourself, skip it on Plato; if not, look at ${TAB}, ${TRY}.`,
    };
  const text =
    BY_REASON[reason] ??
    (w.kind === 'site'
      ? `This job’s site needs you for one step. Look at ${TAB}, ${CONTINUE}.`
      : `Plato stopped on a step it can’t do alone. Nothing was sent. Look at ${TAB}, ${TRY}, or skip the job.`);
  return code ? { text: `${text} Error code: ${code}.`, code } : { text };
}
