import { NotificationTone, SeekerNotification } from './notifications.bus';

// The only place that decides how a run / application reads as a
// notification, so the stored feed and the live stream can never disagree.

interface RunLike {
  id: string;
  thread_id: string | null;
  status: string;
  query: unknown;
  matched: number;
  progress: unknown;
  error: string | null;
  started_at: Date;
  finished_at: Date | null;
}

interface ApplicationLike {
  id: string;
  status: string;
  // Extension engine: the attempt whose VERIFY the seeker is being told about.
  verify_attempt?: string | null;
  error: string | null;
  updated_at: Date;
  // Set each time the extension engine ends it; missing on older rows and on the server worker's.
  notified_at?: Date | null;
  submitted_at?: Date | null;
  needs_input: unknown;
  job: { title: string; company: string };
}

export function runNotification(run: RunLike): SeekerNotification {
  const q = run.query as {
    titles?: string[];
    requestedTitles?: string[];
  } | null;
  const titles = q?.requestedTitles ?? q?.titles ?? [];
  const what = titles.join(', ') || 'Job search';
  const ranked =
    (run.progress as { ranked?: number | null } | null)?.ranked ?? run.matched;
  const [tone, title, body]: [NotificationTone, string, string] =
    run.status === 'DONE'
      ? ['success', `${ranked} jobs ready`, `Your search for ${what} finished.`]
      : run.status === 'FAILED'
        ? [
            'error',
            'Search stopped',
            run.error ?? `The search for ${what} could not finish.`,
          ]
        : ['info', 'Searching…', `Plato is searching for ${what}.`];
  return {
    id: `run:${run.id}:${run.status}`,
    kind: 'run',
    status: run.status,
    tone,
    title,
    body,
    href: run.thread_id ? `/jobs/${run.thread_id}?run=${run.id}` : '/jobs',
    at: (run.finished_at ?? run.started_at).toISOString(),
  };
}

// Statuses the seeker should hear about. QUEUED / IN_PROGRESS are noise.
export const NOTIFY_APPLICATION_STATUSES = [
  'NEEDS_INPUT',
  'NEEDS_USER_VERIFICATION',
  'SUBMITTED',
  'FAILED',
  'EXPIRED',
];

export function applicationNotification(
  app: ApplicationLike,
): SeekerNotification {
  const job = `${app.job.title} at ${app.job.company}`;
  // The browser extension could not establish whether it was submitted. The
  // id carries the attempt, so one VERIFY is one notification however often
  // it is replayed, and a later attempt is a new one.
  if (app.status === 'EXTENSION_ACTIVE')
    return {
      id: `app:${app.id}:VERIFY:${app.verify_attempt ?? ''}`,
      kind: 'application',
      status: 'VERIFY',
      tone: 'warning',
      title: 'Check this application',
      body: `${job}: Plato cannot tell whether it was sent. Check the site or your email before applying again.`,
      href: `/applications?focus=${app.id}`,
      at: app.updated_at.toISOString(),
    };
  const needs = app.needs_input as {
    reason?: string;
    questions?: unknown[];
  } | null;
  const [tone, title, body]: [NotificationTone, string, string] =
    app.status === 'SUBMITTED'
      ? ['success', 'Application sent', `Plato applied to ${job}.`]
      : app.status === 'NEEDS_USER_VERIFICATION'
        ? [
            'warning',
            'Human verification required',
            `${job} is asking to verify you are human. Complete it, then continue.`,
          ]
        : app.status === 'NEEDS_INPUT'
          ? [
              'warning',
              needs?.reason === 'captcha'
                ? 'Finish this one yourself'
                : needs?.reason === 'tokens'
                  ? 'Out of Plato tokens'
                  : 'Plato needs your answers',
              needs?.reason === 'captcha'
                ? `${job} asked for a human check. Open it and submit.`
                : needs?.reason === 'tokens'
                  ? `${job} is waiting. Plato sends it as soon as you have tokens.`
                  : `${job} asks ${needs?.questions?.length ?? 'a few'} question(s). Review the drafts to continue.`,
            ]
          : app.status === 'EXPIRED'
            ? [
                'info',
                'Posting closed',
                `${job} closed before Plato could apply.`,
              ]
            : [
                'error',
                'Application failed',
                `${job}: ${app.error ?? 'something went wrong'}`,
              ];
  return {
    id: `app:${app.id}:${app.status}${app.notified_at ? `:${app.notified_at.getTime()}` : ''}`,
    kind: 'application',
    status: app.status,
    tone,
    title,
    body,
    href: `/applications?focus=${app.id}`,
    // not updated_at: a later write (a reply marked, a proof uploaded) is not news about this
    at: (
      app.notified_at ??
      (app.status === 'SUBMITTED' ? app.submitted_at : null) ??
      app.updated_at
    ).toISOString(),
  };
}

interface ReplyLike {
  id: string;
  application_id: string;
  kind: string;
  received_at: Date;
  job: { title: string; company: string };
}

// Kinds of employer email the seeker hears about; a receipt or a rejection only shows on the application.
export const NOTIFY_REPLY_KINDS = ['interview', 'offer', 'follow_up'];

/** An employer's email found in the connected mailbox. Null for the kinds that stay quiet. */
export function replyNotification(mail: ReplyLike): SeekerNotification | null {
  if (!NOTIFY_REPLY_KINDS.includes(mail.kind)) return null;
  const job = `${mail.job.title} at ${mail.job.company}`;
  const [tone, title, body]: [NotificationTone, string, string] =
    mail.kind === 'interview'
      ? [
          'success',
          'Interview invitation',
          `You have an invitation for ${job}.`,
        ]
      : mail.kind === 'offer'
        ? ['success', 'You may have an offer', `Read the email about ${job}.`]
        : ['info', 'The employer wrote back', `New email about ${job}.`];
  return {
    id: `reply:${mail.id}`,
    kind: 'application',
    status: mail.kind.toUpperCase(),
    tone,
    title,
    body,
    href: `/applications?focus=${mail.application_id}`,
    at: mail.received_at.toISOString(),
  };
}

interface DigestLike {
  id: string;
  job_ids: string[];
  headline: string;
  created_at: Date;
}

// A job-alert digest: one bell entry for many jobs, never one per job.
export function alertNotification(digest: DigestLike): SeekerNotification {
  const n = digest.job_ids.length;
  return {
    id: `alert:${digest.id}`,
    kind: 'alert',
    status: 'NEW_JOBS',
    tone: 'info',
    title: n === 1 ? 'A new job for you' : `${n} new jobs for you`,
    body: digest.headline,
    href: `/insights?digest=${digest.id}`,
    at: digest.created_at.toISOString(),
  };
}
