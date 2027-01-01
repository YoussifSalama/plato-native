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

/** "5 January 2027". */
export const dayWords = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);

export interface News {
  status: string;
  tone: 'success' | 'info' | 'warning';
  title: string;
  lines: string[];
  button: string;
}

const count = (n: number) => Math.round(Math.abs(n)).toLocaleString('en-US');

/** What a token movement means to the seeker; null for the ones they made themselves or are told of elsewhere. */
export function ledgerNews(
  r: { kind: string; amount: number; meta: unknown },
  label: (plan: string) => string,
): News | null {
  const m = (r.meta ?? {}) as Record<string, string | undefined>;
  const n = count(r.amount);
  if (r.kind === 'grant' && m.reason === 'plan_lapsed')
    return {
      status: 'PLAN_ENDED',
      tone: 'warning',
      title: `Your ${label(m.from_plan ?? '')} plan has ended`,
      lines: [
        'You are on the Free plan now. Your applications, CV and any tokens you bought are still here.',
      ],
      button: 'See plans',
    };
  if (r.kind === 'grant' && m.reason === 'plan_change' && m.admin) {
    const until = m.paid_until
      ? ` It runs until ${dayWords(new Date(m.paid_until))}.`
      : '';
    return {
      status: 'PLAN_CHANGED',
      tone: 'success',
      title: `You are on the ${label(m.plan ?? 'free')} plan now`,
      lines: [`The Plato team set up your plan.${until}`],
      button: 'See my plan',
    };
  }
  // Only what the team did by hand: the reason they wrote is for the team.
  if ((r.kind === 'topup' || r.kind === 'adjust') && m.admin && n !== '0')
    return r.amount > 0
      ? {
          status: 'TOKENS_ADDED',
          tone: 'success',
          title: `${n} tokens were added`,
          lines: [`The Plato team added ${n} tokens to your account.`],
          button: 'See my tokens',
        }
      : {
          status: 'TOKENS_REMOVED',
          tone: 'info',
          title: `${n} tokens were removed`,
          lines: [`The Plato team removed ${n} tokens from your account.`],
          button: 'See my tokens',
        };
  return null;
}

/** Out of tokens, or under 15% of the plan's month; null while there is enough. */
export function tokensNews(balance: number, monthly: number): News | null {
  if (balance < 1)
    return {
      status: 'TOKENS_OUT',
      tone: 'warning',
      title: 'You are out of tokens',
      lines: [
        "Plato can't search or apply for you until you have more.",
        'Add tokens or change your plan, and it carries on.',
      ],
      button: 'Get more tokens',
    };
  if (monthly > 0 && balance < monthly * 0.15)
    return {
      status: 'TOKENS_LOW',
      tone: 'info',
      title: `${count(Math.floor(balance))} tokens left`,
      lines: [
        'Your tokens are running low. When they run out, Plato stops searching and applying.',
      ],
      button: 'See plans and top-ups',
    };
  return null;
}

/** A finished round of applications, in one line; null when nothing in it was sent or failed. */
export function batchNews(states: string[]) {
  const sent = states.filter((s) => s.startsWith('SUBMITTED')).length;
  const failed = states.filter((s) => s === 'FAILED').length;
  if (states.length < 2 || !(sent + failed)) return null;
  return {
    title: sent
      ? `Plato sent ${sent} application${sent === 1 ? '' : 's'}`
      : 'Your applications are done',
    body: failed
      ? `${sent ? `${sent} sent. ` : ''}${failed} didn't go through: open Applications to see why.`
      : 'Everything in this round was sent.',
    tab: failed ? (sent ? null : 'problems') : 'applied',
    sent: sent > 0,
  };
}
