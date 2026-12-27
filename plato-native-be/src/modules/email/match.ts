import {
  companyMark,
  isPlaceholderCompany,
  normalizeCompany,
} from '../discovery/company';
import type { MailHeader, MailMessage } from './email.types';
import {
  fold,
  hasPhrase,
  isAts,
  isBoard,
  isFreeMail,
  siteOf,
  siteOfAddress,
} from './mail-text';
import { isAccountMail } from './verification-mail';

/** One application that was really sent, as the matching needs it. */
export interface SentApplication {
  id: string;
  sentAt: Date;
  title: string;
  company: string;
  /** The employer's own site; null when only a job board or hiring system is known. */
  site: string | null;
}

export function sentApplication(a: {
  id: string;
  submitted_at: Date | null;
  created_at: Date;
  job: {
    title: string;
    company: string;
    company_url: string | null;
    org_domain: string | null;
    raw?: unknown;
  };
}): SentApplication {
  const domain = companyMark(a.job).domain;
  const site = domain ? siteOf(domain) : null;
  return {
    id: a.id,
    sentAt: a.submitted_at ?? a.created_at,
    title: a.job.title,
    company: isPlaceholderCompany(a.job.company)
      ? ''
      : normalizeCompany(a.job.company).name,
    site:
      site && !isAts(site) && !isBoard(site) && !isFreeMail(site) ? site : null,
  };
}

const BULK =
  /job alert|new jobs|jobs (for you|matching|near|you)|recommended (jobs|for you)|\bnewsletter|\bdigest\b|weekly (update|roundup)|webinar|% off|talent community|تنبيه وظائف|وظائف (جديده|مقترحه|تناسبك)|النشره/;
// Common words that are also company names: the name alone says nothing.
const GENERIC =
  /^(careers?|jobs?|hr|talent|recruit(ment|ing|er)?|hiring|confidential|private|people|team|group|global|solutions|services|apply|indeed|target|gap|next|orange|apple|shell|visa|noon|meta|time|general|first|national|smart|future|يوم|شركه|وظائف|سريه)$/;
const weakName = (company: string) => {
  const f = fold(company).trim();
  return f.replace(/[^\p{L}\p{N}]/gu, '').length < 4 || GENERIC.test(f);
};
// The seeker's application, not a bill or an offer from the same company.
const ABOUT =
  /\b(your|the) (job )?(application|candidacy|cv|resume|interview)\b|\b(applying|applied (for|to)|candidate|interview|recruit(er|ment|ing)|hiring|vacancy|offer letter|job offer|talent acquisition)\b|(طلب|طلبك).{0,15}(توظيف|وظيف|تقديم)|تقدمك|تقديمك|مقابل(ه|تك)|سيرتك|وظيف|توظيف|مرشح|عرض عمل/;

const named = (text: string, a: SentApplication) =>
  !!a.company && hasPhrase(text, a.company);

/** Applications this sender and subject could be about; an empty list = the body is never opened. */
export function couldBeAbout(
  h: MailHeader,
  apps: SentApplication[],
): SentApplication[] {
  const sender = siteOfAddress(h.fromAddress);
  if (isBoard(sender) || isAccountMail(h.subject) || BULK.test(fold(h.subject)))
    return [];
  const open = apps.filter((a) => a.sentAt <= h.receivedAt);
  if (isAts(sender)) return open;
  return open.filter(
    (a) => a.site === sender || named(`${h.fromName ?? ''} | ${h.subject}`, a),
  );
}

/** The application the email is about, or null: unsure is not stored. */
export function matchApplication(
  m: MailMessage,
  apps: SentApplication[],
): SentApplication | null {
  const text = `${m.subject}\n${m.body}`;
  const sender = siteOfAddress(m.fromAddress);
  const titled = (a: SentApplication) => hasPhrase(text, a.title);
  const about = ABOUT.test(fold(text));
  const hits = couldBeAbout(m, apps).filter((a) => {
    if (a.site === sender) return about || titled(a);
    if (!named(`${m.fromName ?? ''} | ${text}`, a)) return false;
    return weakName(a.company) ? titled(a) && about : about;
  });
  // The employer's own address beats a name seen in the text.
  const own = hits.filter((a) => a.site === sender);
  const pool = own.length ? own : hits;
  const byTitle = pool.filter(titled);
  const left = byTitle.length ? byTitle : pool;
  if (new Set(left.map((a) => fold(a.company))).size > 1) return null;
  return left.reduce<SentApplication | null>(
    (best, a) => (!best || a.sentAt > best.sentAt ? a : best),
    null,
  );
}
