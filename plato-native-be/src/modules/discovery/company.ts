// One company, one name. Boards write the same employer many ways ("Microsoft",
// "Microsoft Corp.", "MICROSOFT CORPORATION"); the card, the dedupe and the
// logo all need a single spelling and a stable key.

// Legal suffixes, plus words that are usually filler ("Group", "Technologies").
const SUFFIX =
  /[\s,]+(inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|ag|sa|s\.a|plc|llp|pty|bv|b\.v|srl|s\.r\.l|pvt|private|holdings?|group|international|intl|technologies|technology|tech)\.?$/i;
// These are part of the brand people say, so the shown name keeps them; only
// the comparison key drops them ("Acme Technologies" and "Acme" are one company).
const BRAND_SUFFIX =
  /^(holdings?|group|international|intl|technologies|technology|tech)$/i;

const stripLegal = (name: string, keepBrandWords: boolean) => {
  let out = name.replace(/\s*\([^)]*\)\s*$/, '').trim();
  for (let i = 0; i < 3; i++) {
    const m = SUFFIX.exec(out);
    if (!m) break;
    if (keepBrandWords && BRAND_SUFFIX.test(m[1])) break;
    const next = out.slice(0, m.index).replace(/[\s,.\-–|]+$/, '');
    if (!next) break;
    out = next;
  }
  return out.replace(/[\s,.\-–|]+$/, '');
};

const titleCase = (s: string) =>
  s
    .toLowerCase()
    .replace(
      /(^|[\s\-/&(])([a-z])/g,
      (_, a: string, b: string) => a + b.toUpperCase(),
    );

export interface CompanyName {
  // How to show it.
  name: string;
  // Same company, same key: lowercase letters and digits of the name without legal words.
  key: string;
}

export function normalizeCompany(raw: string | null | undefined): CompanyName {
  const clean = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return { name: '', key: '' };
  let name = stripLegal(clean, true) || clean;
  // ALL CAPS or all lower: tidy the case, but leave short acronyms (IBM, SAP).
  const letters = name.replace(/[^A-Za-z]/g, '');
  if (
    letters.length > 4 &&
    (name === name.toUpperCase() || name === name.toLowerCase())
  )
    name = titleCase(name);
  const key = stripLegal(clean, false)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return {
    name,
    key: key || name.toLowerCase().replace(/[^a-z0-9]+/g, ''),
  };
}

// Hosts that are a job board or social site, never the employer's own site:
// a logo from there would show the board's mark, not the company's.
const NOT_EMPLOYER =
  /(^|\.)(linkedin|indeed|glassdoor|ziprecruiter|google|facebook|twitter|x|instagram|youtube|greenhouse|lever|workable|ashbyhq|myworkdayjobs|smartrecruiters|bamboohr|wuzzuf|talent|dice|builtin|handshake|jobbank|jobillico|workdayjobs|recruitee|teamtailor|wellfound|weworkremotely|workingnomads|remoteok|remotive|jobicy|himalayas|bayt|naukrigulf|gulftalent|jooble|adzuna|jobgether|nodesk|dynamitejobs|arc)\./i;

// The employer's own website host, when the posting gave one (for the logo).
export function companyDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(
      /^https?:/i.test(url) ? url : `https://${url}`,
    ).hostname.replace(/^www\./, '');
    return host.includes('.') && !NOT_EMPLOYER.test(`${host}.`) ? host : null;
  } catch {
    return null;
  }
}

// Image hosts a source gives the employer's logo on (LinkedIn's CDN), https only. Anything else is not used.
const LOGO_HOSTS = /(^|\.)licdn\.com$/i;

/**
 * The employer's mark for a posting: the logo image the source gave (LinkedIn), and the employer's own website
 * (the posting's link, else the website the source lists) for the favicon fallback.
 */
export function companyMark(job: {
  company?: string | null;
  company_url?: string | null;
  raw?: unknown;
  // Job-index rows: the employer's logo and website domain, as the index gave them.
  org_logo?: string | null;
  org_domain?: string | null;
}): { logo: string | null; domain: string | null } {
  // The index's placeholder "Company" rows carry another employer's logo and domain (14 Dec): initials only.
  if (isPlaceholderCompany(job.company)) return { logo: null, domain: null };
  const raw = (job.raw ?? {}) as {
    companyLogo?: unknown;
    companyWebsite?: unknown;
  };
  const https = (v: unknown, hosts?: RegExp) => {
    if (typeof v !== 'string') return null;
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && (!hosts || hosts.test(u.hostname))
        ? u.href
        : null;
    } catch {
      return null; // not a URL: no logo
    }
  };
  const logo = https(job.org_logo) ?? https(raw.companyLogo, LOGO_HOSTS);
  const website =
    typeof raw.companyWebsite === 'string' ? raw.companyWebsite : null;
  return {
    logo,
    domain:
      companyDomain(job.org_domain) ??
      companyDomain(job.company_url) ??
      companyDomain(website),
  };
}

// The extension panel's company tile: the logo, else the website's icon. A job from getMatches carries its mark already
// (company_logo, company_domain); a plain job row is read here. ponytail: the same public favicon service as the web's
// CompanyTile (board-ui.tsx), named here so the extension itself holds no third-party address.
export function companyTile(
  job: Parameters<typeof companyMark>[0] & {
    company_logo?: string | null;
    company_domain?: string | null;
  },
): { logo: string | null; icon: string | null } {
  const { logo, domain } =
    job.company_logo !== undefined
      ? { logo: job.company_logo, domain: job.company_domain }
      : companyMark(job);
  return {
    logo,
    icon: domain
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`
      : null,
  };
}

// The job index says "Company" when it has no employer name.
export const isPlaceholderCompany = (name: string | null | undefined) =>
  /^\s*company\s*$/i.test(name ?? '');

// Second-level labels in country domains: wind.com.eg, acme.co.uk.
const SECOND_LEVEL = /^(com|co|org|net|gov|edu|ac|ltd|plc)$/;

/** A name to show from the employer's own domain: "future-group.com" → "Future Group", "www.wind.com.eg" → "Wind". */
export function nameFromDomain(domain: string | null | undefined): string {
  const host = companyDomain(domain); // no www, never a board or ATS host
  if (!host) return '';
  const parts = host.toLowerCase().split('.');
  parts.pop();
  if (parts.length > 1 && SECOND_LEVEL.test(parts[parts.length - 1]))
    parts.pop();
  return (parts.pop() ?? '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

// "talent-360.me" → "Talent 360", "the-hr-game" → "The HR Game": drop a trailing TLD, words title-cased, short
// all-letter words (hr, it, qa) upper-cased.
const nameFromSlug = (slug: string) =>
  decodeURIComponent(slug)
    .replace(/\.[a-z]{2,6}$/i, '')
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((w) =>
      w.length <= 2 && /^[a-z]+$/i.test(w)
        ? w.toUpperCase()
        : w[0].toUpperCase() + w.slice(1),
    )
    .join(' ');

/** The company to show for a job: the index's placeholder "Company" gets a name from the employer's domain. */
export function jobCompany(job: {
  company: string;
  org_domain?: string | null;
  company_url?: string | null;
}): string {
  if (!isPlaceholderCompany(job.company)) return job.company;
  // Workable's own company page names the real poster ("…/jobs-at-talent-360.me" → "Talent 360"); the index's
  // org_domain was wrong for every placeholder row on 14 Dec (shopzhivago.com on Talent 360 / The HR Game jobs).
  const slug = /workable\.com\/company\/[^/]+\/jobs-at-([^/?#]+)/i.exec(
    job.company_url ?? '',
  )?.[1];
  if (slug)
    return isPlaceholderCompany(slug) ? job.company : nameFromSlug(slug);
  return (
    nameFromDomain(job.org_domain) ||
    nameFromDomain(job.company_url) ||
    job.company
  );
}
