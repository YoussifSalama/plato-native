// Home (design board 2a): the pure rules behind GET /job-seeker/home, so every number has one named period
// and one definition (SPEC D2, D5, D7, D12). No database here; home.service.ts reads, these decide.

export const DAY_MS = 86_400_000;
/** "This week" everywhere (Home's tiles, Applications' "Sent this week", the Jobs badge): the last 7 days. */
export const WEEK_DAYS = 7;
/** The applications funnel (sent / viewed / interview) and the interviews tile: the last 30 days. */
export const FUNNEL_DAYS = 30;
/** The greeting's "since yesterday" line. */
export const SUMMARY_HOURS = 24;
export const DEFAULT_WEEKLY_GOAL = 10;
export const MAX_WEEKLY_GOAL = 100;

export type AppStatus =
  | 'QUEUED'
  | 'IN_PROGRESS'
  | 'NEEDS_INPUT'
  | 'NEEDS_USER_VERIFICATION'
  | 'SUBMITTED'
  | 'FAILED'
  | 'EXPIRED'
  | 'SKIPPED'
  | 'EXTENSION_ACTIVE';
export type AppOutcome = 'VIEWED' | 'INTERVIEW' | 'OFFER' | 'REJECTED';

export type AppRow = {
  id: string;
  job_id: string;
  status: AppStatus;
  outcome: AppOutcome | null;
  outcome_at: Date | null;
  submitted_at: Date | null;
  created_at: Date;
  updated_at: Date;
  needs_input: unknown;
};

type NeedsInput = {
  reason?: string;
  message?: string;
  questions?: { label?: string }[];
};
const needsOf = (a: Pick<AppRow, 'needs_input'>) =>
  (a.needs_input && typeof a.needs_input === 'object'
    ? a.needs_input
    : {}) as NeedsInput;

/**
 * Waiting on the seeker: the same rule as the sidebar's amber badge and the Applications page's "Needs you"
 * (frontend lib/jobs/application-status needsAttention), so the three show one number.
 */
export const needsYou = (a: Pick<AppRow, 'status' | 'needs_input'>) =>
  a.status === 'NEEDS_INPUT' ||
  a.status === 'NEEDS_USER_VERIFICATION' ||
  (a.status === 'EXTENSION_ACTIVE' &&
    needsOf(a).reason === 'verify_submission');

/** When it was sent: the submit time, else (older rows) the last change. */
export const sentAt = (a: Pick<AppRow, 'submitted_at' | 'updated_at'>) =>
  a.submitted_at ?? a.updated_at;

const within = (at: Date, days: number, now: number) =>
  now - at.getTime() < days * DAY_MS;

const viewedOrBetter = (o: AppOutcome | null) =>
  o === 'VIEWED' || o === 'INTERVIEW' || o === 'OFFER';
const interviewOrBetter = (o: AppOutcome | null) =>
  o === 'INTERVIEW' || o === 'OFFER';

/**
 * The week's numbers and the 30-day funnel. Funnel stages nest: every viewed one was sent, every interview was
 * viewed. "Viewed", "interview" and "offer" are what the seeker marked on a sent application (Plato can't read
 * employer replies yet), so they only count on sent ones.
 */
export function applicationStats(apps: AppRow[], now = Date.now()) {
  const sent = apps.filter((a) => a.status === 'SUBMITTED');
  const sent30 = sent.filter((a) => within(sentAt(a), FUNNEL_DAYS, now));
  return {
    sentThisWeek: sent.filter((a) => within(sentAt(a), WEEK_DAYS, now)).length,
    funnel: {
      days: FUNNEL_DAYS,
      sent: sent30.length,
      viewed: sent30.filter((a) => viewedOrBetter(a.outcome)).length,
      interview: sent30.filter((a) => interviewOrBetter(a.outcome)).length,
    },
    total: apps.length,
  };
}

export type EventKind =
  | 'offer'
  | 'interview'
  | 'viewed'
  | 'rejected'
  | 'sent'
  | 'applying'
  | 'queued'
  | 'needs_you'
  | 'failed';

/** One line per application, the way the board reads it ("Mozn invited you to interview"), and its own time. */
export function applicationEvent(a: AppRow): { kind: EventKind; at: Date } {
  if (a.status === 'SUBMITTED') {
    if (a.outcome) {
      const kind = (
        {
          OFFER: 'offer',
          INTERVIEW: 'interview',
          VIEWED: 'viewed',
          REJECTED: 'rejected',
        } as const
      )[a.outcome];
      return { kind, at: a.outcome_at ?? sentAt(a) };
    }
    return { kind: 'sent', at: sentAt(a) };
  }
  if (needsYou(a)) return { kind: 'needs_you', at: a.updated_at };
  if (a.status === 'IN_PROGRESS' || a.status === 'EXTENSION_ACTIVE')
    return { kind: 'applying', at: a.updated_at };
  if (a.status === 'QUEUED') return { kind: 'queued', at: a.updated_at };
  return { kind: 'failed', at: a.updated_at };
}

/** The newest few events, by each one's own time (SPEC D12: one timestamp, shown relative everywhere). */
export function recentEvents(apps: AppRow[], take = 3) {
  return apps
    .map((a) => ({ app: a, ...applicationEvent(a) }))
    .sort((x, y) => y.at.getTime() - x.at.getTime())
    .slice(0, take);
}

/** "Waiting for you": what the apply flow needs from the seeker, newest first. */
export function waitingItems(apps: AppRow[]) {
  return apps
    .filter(needsYou)
    .sort((x, y) => y.updated_at.getTime() - x.updated_at.getTime())
    .map((a) => {
      const n = needsOf(a);
      const reason =
        a.status === 'NEEDS_USER_VERIFICATION'
          ? 'human_check'
          : (n.reason ?? 'questions');
      return {
        app: a,
        reason,
        message: typeof n.message === 'string' ? n.message : null,
        questions: (Array.isArray(n.questions) ? n.questions : [])
          .map((q) => (typeof q?.label === 'string' ? q.label.trim() : ''))
          .filter(Boolean),
      };
    });
}

/** What Plato did lately, for the greeting line ("Since yesterday Plato applied to 2 jobs..."). */
export function recentActivity(apps: AppRow[], now = Date.now()) {
  const since = new Date(now - SUMMARY_HOURS * 3_600_000);
  return {
    since,
    sent: apps.filter(
      (a) => a.status === 'SUBMITTED' && sentAt(a).getTime() >= since.getTime(),
    ).length,
  };
}

export const weeklyGoal = (stored: number | null | undefined) =>
  stored && stored > 0
    ? Math.min(Math.round(stored), MAX_WEEKLY_GOAL)
    : DEFAULT_WEEKLY_GOAL;

/** "Youssif" from "YOUSSIF SALAMA"; "" when there is no name. */
export function firstName(full: string | null | undefined) {
  const f = full?.trim().split(/\s+/)[0] ?? '';
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : '';
}
