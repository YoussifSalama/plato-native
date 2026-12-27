// Text and sender helpers shared by the matching, the classifier and the code lookup. Arabic and English.

/** Lower case, no accents or harakat, one spelling per Arabic letter, plain digits. */
export const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\p{M}\u0640\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[’‘]/g, "'")
    .toLowerCase();

const words = (s: string) =>
  fold(s)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The phrase as whole words. Arabic one-letter prefixes (و ب ل) may be stuck to it. */
export function hasPhrase(text: string, phrase: string) {
  const p = words(phrase);
  return !!p && new RegExp(`(^| )[وبلف]?${p}( |$)`, 'u').test(words(text));
}

// Second-level labels in country domains: acme.com.eg, acme.co.uk.
const SECOND_LEVEL = /^(com|co|org|net|gov|edu|ac|ltd|plc|med|sch)$/;

/** careers.acme.com.eg -> acme.com.eg */
export function siteOf(host: string) {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  const country =
    parts.length > 2 &&
    parts[parts.length - 1].length === 2 &&
    SECOND_LEVEL.test(parts[parts.length - 2]);
  return parts.slice(country ? -3 : -2).join('.');
}
export const siteOfUrl = (url: string) => {
  try {
    return siteOf(new URL(url).hostname);
  } catch {
    return '';
  }
};
export const siteOfAddress = (address: string) =>
  siteOf(address.split('@').pop() ?? '');

// Hiring systems: every domain one system sends from or hosts forms on.
const ATS: string[][] = [
  ['greenhouse.io', 'greenhouse-mail.io'],
  ['lever.co'],
  ['ashbyhq.com'],
  ['myworkday.com', 'myworkdayjobs.com', 'myworkdaysite.com', 'workday.com'],
  ['smartrecruiters.com'],
  ['workable.com', 'workablemail.com'],
  ['teamtailor.com', 'teamtailor-mail.com'],
  ['bamboohr.com'],
  ['icims.com'],
  ['successfactors.com', 'successfactors.eu', 'sapsf.com', 'sapsf.eu'],
  ['taleo.net', 'oraclecloud.com', 'oracle.com'],
  ['recruitee.com'],
  ['jobvite.com'],
  ['breezy.hr', 'breezy-mail.com'],
  ['zohorecruit.com', 'zohorecruitmail.com', 'zohorecruit.eu'],
  ['applytojob.com', 'jazz.co', 'jazzhr.com'],
  ['personio.de', 'personio.com'],
  ['pinpointhq.com'],
];
const family = (site: string) => ATS.find((f) => f.includes(site));
export const isAts = (site: string) => !!family(site);
export const sameSite = (a: string, b: string) =>
  !!a && !!b && (a === b || !!family(a)?.includes(b));

const FREE =
  /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|proton|protonmail|zoho|mail|yandex)\./;
export const isFreeMail = (site: string) => FREE.test(site);

// They write about jobs all day; what they send is never the employer's own word.
const BOARDS =
  /^(linkedin|indeed|indeedemail|glassdoor|ziprecruiter|wuzzuf|bayt|naukrigulf|naukri|gulftalent|monster|forasna|akhtaboot|tanqeeb|jooble|adzuna|talent|jobgether|foundit|laimoon|dubizzle|wellfound|platohiring)\./;
export const isBoard = (site: string) => BOARDS.test(site);
