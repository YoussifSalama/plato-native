// What is worth a reminder, and how it reads. No database here: reminders.service.ts gathers, this decides.

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** A thing is reminded about this many times at most, this far apart; then Plato lets it be. */
export const TIMES = 2;
export const APART_MS = 3 * DAY;

// In this order: a seeker gets one of these a day at most, the first that applies.
export const KINDS = ['needs', 'outcome', 'setup', 'saved', 'quiet'] as const;
export type Kind = (typeof KINDS)[number];
/** One thing left waiting. `what` is "Accountant at Acme". */
export interface Waiting {
  kind: Kind;
  ref: string;
  what: string;
}
export interface Told {
  refs: string[];
  created_at: Date;
}

export const refOf = (w: Pick<Waiting, 'kind' | 'ref'>) => `${w.kind}:${w.ref}`;

/** The reminder to send a seeker today, or null. `told` = their earlier reminders. */
export function pick(waiting: Waiting[], told: Told[], now: Date) {
  for (const kind of KINDS) {
    const last = told.filter((t) =>
      t.refs.some((r) => r.startsWith(`${kind}:`)),
    );
    if (last.some((t) => now.getTime() - t.created_at.getTime() < APART_MS))
      continue;
    const due = waiting.filter(
      (w) =>
        w.kind === kind &&
        last.filter((t) => t.refs.includes(refOf(w))).length < TIMES,
    );
    if (due.length) return { kind, due };
  }
  return null;
}

const list = (w: Waiting[]) =>
  w.length === 1
    ? w[0].what
    : w.length === 2
      ? `${w[0].what} and ${w[1].what}`
      : `${w[0].what}, ${w[1].what} and ${w.length - 2} more`;

export function words(kind: Kind, due: Waiting[]) {
  const n = due.length;
  const one = n === 1;
  switch (kind) {
    case 'needs':
      return {
        title: one
          ? 'An application is waiting for you'
          : `${n} applications are waiting for you`,
        body: `${list(due)}. ${one ? 'It needs' : 'They need'} a quick answer from you.`,
        button: 'See what Plato needs',
        href: '/applications?tab=needs',
      };
    case 'outcome':
      return {
        title: 'How did your interview go?',
        body: `${list(due)}. Mark what you heard, so your results stay right.`,
        button: 'Mark the result',
        href: one ? `/applications/${due[0].ref}` : '/applications?tab=applied',
      };
    case 'setup':
      return {
        title: 'Finish setting up Plato',
        body: 'A few answers are left. Then Plato can find jobs that fit you and apply to them.',
        button: 'Continue',
        href: '/onboarding',
      };
    case 'saved':
      return {
        title: one
          ? 'A job you saved is still open'
          : `${n} jobs you saved are still open`,
        body: `${list(due)}. Apply before ${one ? 'it closes' : 'they close'}.`,
        button: 'Open saved jobs',
        href: '/jobs?tab=saved',
      };
    case 'quiet':
      return {
        title: 'No reply yet? Follow up',
        body: `${list(due)}. A short, polite message after ten days can help.`,
        button: one ? 'Open the application' : 'See sent applications',
        href: one ? `/applications/${due[0].ref}` : '/applications?tab=applied',
      };
  }
}

/** Which interview reminder is due now: the day before, or within the hour. */
export function interviewDue(at: Date, now: Date): 'day' | 'soon' | null {
  const left = at.getTime() - now.getTime();
  if (left <= 0) return null;
  if (left <= 75 * 60_000) return 'soon';
  return left > 2 * HOUR && left <= DAY ? 'day' : null;
}

/** "Tue 5 Jan, 3:00 pm (Cairo time)": the same words whoever reads them, whenever. */
export const timeWords = (at: Date, zone: string) =>
  `${new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(at)} (${zone.split('/')[1]} time)`;
