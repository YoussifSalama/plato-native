import type { MailMessage } from './email.types';
import {
  fold,
  hasPhrase,
  isAts,
  isBoard,
  isFreeMail,
  sameSite,
  siteOfAddress,
  siteOfUrl,
} from './mail-text';

const VERIFY =
  /\b(verif(y|ication|ying)|one[- ]time|otp|passcode|(security|access|confirmation|activation|login|sign[- ]in) code|your code|(confirm|activate|validate)( your| the)?( new)? (e-?mail|account|address|registration|candidate)|(e-?mail|account|registration) (confirmation|activation))\b|(رمز|كود) ?(ال)?(تحقق|تاكيد|تفعيل|امان|دخول|مرور لمره)|(تاكيد|تفعيل|التحقق من) ?(ال)?(بريد|حساب|تسجيل)|رمزك/;
// Never handed to a page: whoever gets one of these can take over an account.
const RESET =
  /(reset|change|forgot(ten)?|recover)\b.{0,25}\bpassword|password (reset|change|recovery)|(اعاده|استعاده|تغيير|نسيت).{0,20}كلمه (ال)?(مرور|سر)/;
const ALERT =
  /new (sign|log)[- ]?in|(sign|log)[- ]?in (attempt|alert|from)|security alert|unusual activity|new device|تسجيل دخول جديد|تنبيه امني/;

/** Subject alone is enough to know; used to keep such mail out of an application's record too. */
export function isVerification(subject: string, body = '') {
  const s = fold(subject);
  const b = fold(body).slice(0, 3000);
  if (RESET.test(s) || ALERT.test(s)) return false;
  if (/(code|link|button|رمز|رابط|كود).{0,60}/.test(b) && RESET.test(b))
    return false;
  return VERIFY.test(s) || VERIFY.test(b);
}
/** Codes, resets and sign-in alerts: account mail, not an employer's reply. */
export const isAccountMail = (subject: string) => {
  const s = fold(subject);
  return VERIFY.test(s) || RESET.test(s) || ALERT.test(s);
};

/**
 * Does the email belong to the site the run is on? Its sender or a link in it is that site. The company's name counts
 * only when the page or the sender is a known hiring system: on an unknown page, a job "at Google" could
 * otherwise collect the seeker's real Google code.
 */
export function fromPage(
  m: MailMessage,
  p: { pageUrl: string; company: string },
) {
  const page = siteOfUrl(p.pageUrl);
  const sender = siteOfAddress(m.fromAddress);
  if (!page || isFreeMail(page)) return false;
  if (sameSite(sender, page)) return true;
  // Not on LinkedIn and the like: any company's email, a bank's too, can link there from its footer.
  if (!isBoard(page) && m.links.some((l) => sameSite(siteOfUrl(l), page)))
    return true;
  return (
    (isAts(page) || isAts(sender)) &&
    hasPhrase(`${m.fromName ?? ''} ${m.subject} ${m.body}`, p.company)
  );
}

const WORD = '(?:code|otp|pin|passcode|رمز|الرمز|رمزك|كود|الكود)';
// Not part of a phone number, a price, a date or a longer number.
const DIGITS =
  '(?<![\\p{L}\\d+$€£#/.,-]|(?:egp|sar|aed|usd) )(\\d{4,8}|\\d{3}[ -]\\d{3})(?![\\p{L}\\d]|[-/.,:]\\d| \\d| ?(?:egp|sar|aed|usd|%|minutes|جنيه|ريال|درهم))';
const AFTER = new RegExp(`${WORD}(?![\\p{L}\\d])[^\\d]{0,80}?${DIGITS}`, 'giu');
const BEFORE = new RegExp(
  `${DIGITS}[^\\d\\n]{0,40}(?<![\\p{L}])${WORD}(?![\\p{L}])`,
  'giu',
);
const ALONE = new RegExp(`^[ *]*${DIGITS}[ *]*$`, 'gimu');
const MIXED = new RegExp(
  `${WORD}(?![\\p{L}\\d])[\\s\\S]{0,90}?(?<![\\p{L}\\d@./_-])((?=[A-Za-z]*\\d)(?=\\d*[A-Za-z])[A-Za-z0-9]{6,10})(?![\\p{L}\\d@/_-]|\\.\\w)`,
  'giu',
);
// Letters only, on its own line, with capitals inside: "hJkLmNoP".
const LETTERS = /^[ *]*([A-Za-z]+[A-Z][A-Za-z]*)[ *]*$/gm;

export function findCode(subject: string, body: string): string | undefined {
  const clean = (s: string) =>
    s
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  const year = (c: string) => /^(19|20)\d\d$/.test(c);
  for (const text of [clean(subject), clean(body)])
    for (const re of [AFTER, BEFORE, ALONE, MIXED])
      for (const m of text.matchAll(re)) {
        const code = m[1].replace(/[ -]/g, '');
        if (!year(code)) return code;
      }
  if (new RegExp(WORD, 'iu').test(body))
    for (const m of clean(body).matchAll(LETTERS))
      if (m[1].length >= 6 && m[1].length <= 10 && /[a-z][A-Z]/.test(m[1]))
        return m[1];
  return undefined;
}

const LINK_YES = /verif|confirm|activat|validat|optin|opt-in/i;
const LINK_NO =
  /unsubscribe|opt-?out|preferences|reset|forgot|recover|password|privacy|terms|\.(png|jpe?g|gif|svg|css|ico)(\?|$)/i;

/** https, on the page's own site, and made to confirm an address. */
export function findLink(links: string[], pageUrl: string) {
  const page = siteOfUrl(pageUrl);
  return links.find((l) => {
    if (!/^https:\/\//i.test(l) || LINK_NO.test(l)) return false;
    if (!sameSite(siteOfUrl(l), page)) return false;
    const u = new URL(l);
    return !u.username && LINK_YES.test(u.pathname + u.search + u.hash);
  });
}

/** The code or link in this email for this page, or null when it is not that kind of email. */
export function readVerification(
  m: MailMessage,
  p: { pageUrl: string; company: string },
): { code?: string; link?: string } | null {
  if (!isVerification(m.subject, m.body) || !fromPage(m, p)) return null;
  const code = findCode(m.subject, m.body);
  const link = findLink(m.links, p.pageUrl);
  return code || link ? { ...(code && { code }), ...(link && { link }) } : null;
}
