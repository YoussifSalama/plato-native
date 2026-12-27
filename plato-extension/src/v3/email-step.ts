// The emailed code or link a job site asks for after Plato made an account there, when the seeker connected their
// mailbox on Plato: wait for it, put it in, and let the run carry on. Pure and injected, like run.ts.
//
// The model never sees the code: the page helper types it (content/v3-reader.ts code_fill) and the run only goes on once
// that page is gone, so it reaches neither the saved conversation nor the journal, a stop record or a log.
import type { PageState } from '../dom/page-state';

/** The backend's answer (plato-native-be src/modules/email/email.types.ts VerificationResult). */
export type EmailCode = { status: 'not_connected' } | { status: 'waiting' } | { status: 'found'; code?: string; link?: string };

export interface EmailStepDeps {
  emailCode(url: string, since: string): Promise<EmailCode>;
  enterCode(code: string): Promise<boolean>; // true: the code was taken and its box is gone from the page
  open(url: string): Promise<boolean>; // the job's tab goes there
  look(): Promise<PageState | undefined>;
  jot(line: string): void;
  sleep(ms: number): Promise<void>;
}

const POLL_MS = 5000;
const POLLS = 18; // about 90 seconds
const MAX_TRIES = 2; // per run, each on another page
const BEFORE_MS = 2 * 60_000; // the site may send its email just before it shows the page
export const WAITING_LINE = 'Waiting for the site’s email with your code';

// ---- the same site ----
// Mirrors plato-native-be v3-session.service.ts registrable(): a country second level keeps three labels.
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'go']);
const registrable = (host: string) => {
  const p = host.toLowerCase().split('.');
  return p.slice(p.length >= 3 && p.at(-1)!.length === 2 && SECOND_LEVEL.has(p.at(-2)!) ? -3 : -2).join('.');
};
// Application systems that use more than one domain of their own.
const FAMILIES = [
  ['myworkdayjobs.com', 'myworkdaysite.com', 'myworkday.com', 'workday.com'],
  ['taleo.net', 'oraclecloud.com', 'oracle.com'],
  ['successfactors.com', 'successfactors.eu', 'sapsf.com', 'sapsf.eu'],
];
/** An https link on the page's own site, or on the same application system. */
export function sameSite(link: string, page: string): boolean {
  if (!URL.canParse(link) || !URL.canParse(page)) return false;
  const l = new URL(link);
  if (l.protocol !== 'https:' || l.username || l.password) return false;
  const a = registrable(l.hostname), b = registrable(new URL(page).hostname);
  return a === b || FAMILIES.some((f) => f.includes(a) && f.includes(b));
}

// ---- nothing of the code or the link in what is kept ----
/** The parts of a found code or link that must not be written anywhere. */
export function secretsOf(r: EmailCode): string[] {
  if (r.status !== 'found') return [];
  const out = r.code ? [r.code] : [];
  if (r.link && URL.canParse(r.link)) {
    const u = new URL(r.link);
    out.push(...u.pathname.split('/').filter((s) => s.length >= 20));
    for (const pair of `${u.search.slice(1)}&${u.hash.slice(1)}`.split(/[&?]/)) {
      const at = pair.indexOf('=');
      const v = pair.slice(at + 1);
      if (v.length >= 16 || (v.length >= 4 && /token|code|key|otp|hash|sig/i.test(pair.slice(0, Math.max(at, 0))))) out.push(v);
    }
  }
  return [...new Set(out.flatMap((s) => [s, safeDecode(s)]))];
}
const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
export const hide = (text: string, secrets: Iterable<string>) => [...secrets].reduce((t, s) => t.replaceAll(s, '•••'), text);

const bare = (href: string) => href.split(/[?#]/)[0]!;

/** One per run: remembers the pages tried, the codes used and when each page first appeared. */
export function emailStep(d: EmailStepDeps) {
  const secrets = new Set<string>();
  const firstSeen = new Map<string, number>();
  const tried = new Set<string>();
  const used = new Set<string>();
  let home: string | undefined; // where the application was opened in this run

  /** Asks every 5 seconds; null: nothing to use. */
  const wait = async (url: string, since: string): Promise<EmailCode | null> => {
    d.jot(WAITING_LINE);
    let failed = 0;
    for (let i = 0; i < POLLS; i++) {
      if (i) await d.sleep(POLL_MS);
      let r: EmailCode;
      try {
        r = await d.emailCode(url, since);
        failed = 0;
      } catch (e) {
        if ((e as { status?: number }).status === 409) throw e; // stopped, or no longer this browser's job: the run ends as on any turn
        if (++failed >= 3) return null;
        continue;
      }
      if (r.status === 'not_connected') return r;
      if (r.status !== 'found') continue;
      const key = r.code ?? r.link;
      if (!key || used.has(key)) continue; // an old one again: the new email is still on its way
      used.add(key);
      for (const s of secretsOf(r)) secrets.add(s);
      return r;
    }
    return null;
  };

  const openLink = async (link: string, asked: PageState): Promise<PageState | undefined> => {
    if (!sameSite(link, asked.href)) {
      d.jot('The link in the email is not on this site: not opened.');
      return undefined;
    }
    if (!(await d.open(link))) return undefined;
    const p = await d.look();
    if (p?.captcha) return p;
    const leads = p && (p.kind === 'APPLICATION_FORM' || p.kind === 'LOGIN' || p.kind === 'ACCOUNT_SIGNUP' || p.kind === 'JOB_DESCRIPTION');
    if (leads && sameSite(p.href, asked.href) && hide(p.href, secrets) === p.href) return p;
    // "Email confirmed", or a page whose address still holds the link's token: back to the application
    if (!(await d.open(home ?? asked.href))) return undefined;
    return d.look();
  };

  return {
    secrets,
    /** Every page the run looks at. */
    saw(p: PageState) {
      if (p.kind !== 'EMAIL_VERIFICATION' && hide(p.href, secrets) === p.href) home ??= p.href;
      const k = bare(p.href);
      if (!firstSeen.has(k)) firstSeen.set(k, Date.now());
    },
    /** The page the run goes on from, or why it stops with the needs-user card as before. */
    async run(asked: PageState): Promise<{ page: PageState } | { stop: 'not_connected' | 'failed' }> {
      const k = bare(asked.href);
      if (tried.has(k) || tried.size >= MAX_TRIES) return { stop: 'failed' };
      tried.add(k);
      const r = await wait(k, new Date((firstSeen.get(k) ?? Date.now()) - BEFORE_MS).toISOString());
      if (r?.status === 'not_connected') return { stop: 'not_connected' };
      if (r?.status !== 'found') {
        d.jot('No email with a code arrived.');
        return { stop: 'failed' };
      }
      let page: PageState | undefined;
      if (r.code) {
        d.jot('The code arrived: Plato is putting it in.');
        if (await d.enterCode(r.code)) page = await d.look();
      } else if (r.link) {
        d.jot('The confirmation link arrived: Plato is opening it.');
        page = await openLink(r.link, asked);
      }
      if (!page || page.kind === 'EMAIL_VERIFICATION') {
        d.jot('The site did not go on after the email step.');
        return { stop: 'failed' };
      }
      d.jot('The email step is done: carrying on.');
      return { page };
    },
  };
}
