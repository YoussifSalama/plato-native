import { JobRemoteType, JobSource, Prisma } from '@prisma/client';
import { employmentOf, professionOf } from '../discovery/classify';
import { jobCompany } from '../discovery/company';
import { dedupeKey } from '../discovery/dedupe';
import { postedDayIfDated } from '../discovery/posted-day';
import {
  FantasticAtsJob,
  FantasticFeed,
  FantasticJbJob,
  FantasticJob,
} from './fantastic.types';

// One Fantastic job -> the fields of a Job row. Pure: no database, no network.

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
};
const codePoint = (n: number) =>
  n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';

// The posting as plain text: one line per block or list item, no tags, entities decoded.
export function htmlToText(html: string): string {
  return (
    html
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      // Source line breaks mean nothing in HTML; only tags break lines.
      .replace(/\s+/g, ' ')
      .replace(/<li\b[^>]*>/gi, '\n- ')
      .replace(/<(br|hr)\b[^>]*>/gi, '\n')
      .replace(
        /<\/?(p|div|h[1-6]|ul|ol|li|table|tr|section|article|header|footer|blockquote|pre)\b[^>]*>/gi,
        '\n',
      )
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/&#(\d+);/g, (_, n: string) => codePoint(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n: string) =>
        codePoint(parseInt(n, 16)),
      )
      .replace(
        /&([a-z]+);/gi,
        (m, name: string) => ENTITIES[name.toLowerCase()] ?? m,
      )
      .replace(/&amp;/gi, '&')
      .split('\n')
      .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
      .filter((line) => line && line !== '-')
      .join('\n')
  );
}

// Their timestamps are UTC with no zone ("2026-12-12T20:24:08"); without the Z, JS reads them as local time.
function dateOf(s?: string | null): Date | null {
  if (!s) return null;
  const d = new Date(/(Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : `${s}Z`);
  return isNaN(d.getTime()) ? null : d;
}

function remoteOf(j: FantasticJob): JobRemoteType {
  const a = j.ai_work_arrangement ?? '';
  if (/remote/i.test(a)) return JobRemoteType.REMOTE;
  if (/hybrid/i.test(a)) return JobRemoteType.HYBRID;
  if (/on-?site/i.test(a)) return JobRemoteType.ONSITE;
  // No AI reading: the posting's own remote flag is still worth keeping.
  return j.location_type === 'TELECOMMUTE'
    ? JobRemoteType.REMOTE
    : JobRemoteType.UNKNOWN;
}

// Some rows carry arrays or schema.org objects where a string is expected, e.g.
// location_requirements [{ "@type": "Country", "name": ["Albania", ...] }]: names are taken.
const names = (x: unknown): unknown[] =>
  Array.isArray(x)
    ? x.flatMap(names)
    : x && typeof x === 'object'
      ? names((x as { name?: unknown }).name)
      : [x];
const list = (xs?: unknown): string[] => [
  ...new Set(
    (Array.isArray(xs) ? xs : [])
      .flatMap(names)
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean),
  ),
];
const text = (s?: string | null) => s?.trim() || null;
// Salaries are whole numbers in our schema; hourly rates like 22.55 round.
const int = (n?: number | null) =>
  typeof n === 'number' && isFinite(n) ? Math.round(n) : null;

function domainOf(url?: string | null): string | null {
  try {
    return url
      ? new URL(url).hostname.replace(/^www\./, '').toLowerCase()
      : null;
  } catch {
    return null;
  }
}

// Null when the row cannot be shown or applied to: no id, no title or no url.
export function mapFantasticJob(
  j: FantasticJob,
  feed: FantasticFeed,
): Prisma.JobUncheckedCreateInput | null {
  const title = text(j?.title);
  if (!j?.id || !title || !j.url) return null;
  const ats = feed === 'ATS' ? (j as FantasticAtsJob) : null;
  const jb = feed === 'JB' ? (j as FantasticJbJob) : null;

  const html = text(j.description_html);
  const places = j.locations_normalized_structured ?? [];
  const location = text(j.locations_normalized?.[0]);
  const remote_type = remoteOf(j);
  const org_domain =
    text(ats?.domain_derived) ?? domainOf(j.org_linkedin_website);
  // The feed says "Company" when it has no employer name: store a name from the employer's domain instead.
  const company = jobCompany({
    company: text(j.organization) ?? text(ats?.org_linkedin_name) ?? 'Unknown',
    org_domain,
    company_url: text(j.organization_url) ?? text(j.org_linkedin_website),
  });
  const employment_types = list(j.ai_employment_type ?? j.employment_type);
  const job_type = employment_types[0] ?? null;
  // Both description fields are stored on the row already; keep the document small.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { description_html: _h, description_text: _t, ...raw } = j;

  return {
    source: jb ? JobSource.LINKEDIN : JobSource.FANTASTIC_JOBS,
    external_id: String(j.id),
    feed,
    ats_source: text(j.source),
    title,
    company,
    company_url: text(j.organization_url) ?? text(j.org_linkedin_website),
    url: j.url,
    // An ATS url is the employer's own form. On LinkedIn the outside apply link is not in the feed.
    apply_url: ats ? j.url : null,
    easy_apply: jb?.direct_apply === true,
    description: html ? htmlToText(html) : text(j.description_text),
    description_html: html,

    location,
    country_codes: list(places.map((p) => p?.country_code?.toUpperCase())),
    cities: list(places.map((p) => p?.locality)),
    remote_type,
    work_arrangement: text(j.ai_work_arrangement),
    remote_locations: list(j.ai_remote_location_normalized),
    location_requirements: list(j.location_requirements),

    job_type,
    employment_types,
    experience_level: text(j.ai_experience_level),
    visa_sponsorship: j.ai_visa_sponsorship ?? null,
    job_language: text(j.ai_job_language),
    taxonomies: list(j.ai_taxonomies_a),
    key_skills: list(j.ai_key_skills),
    education: list(j.ai_education),
    seniority: text(jb?.seniority),

    salary_min: int(j.ai_salary_min_value ?? j.ai_salary_value),
    salary_max: int(j.ai_salary_max_value ?? j.ai_salary_value),
    salary_currency: text(j.ai_salary_currency),
    salary_unit: text(j.ai_salary_unit_text),

    org_slug: text(j.org_linkedin_slug),
    org_industry: text(j.org_linkedin_industry),
    org_size: text(j.org_linkedin_size),
    org_headcount: int(j.org_linkedin_headcount),
    org_logo: text(ats?.org_logo_permalink) ?? text(jb?.organization_logo),
    org_domain,

    posted_at: dateOf(j.date_posted),
    // A row with no posted date takes the day it is stored (set on create by the ingest).
    posted_day: postedDayIfDated(dateOf(j.date_posted)),
    source_created_at: dateOf(j.date_created),
    source_modified_at: dateOf(ats?.date_modified),

    // Same three as discovery sets when it saves a job (discovery.service.ts).
    profession: professionOf(title),
    employment: employmentOf(title, job_type),
    dedupe_key: dedupeKey({ company, title, location, remote_type }),

    raw: raw as Prisma.InputJsonValue,
  };
}
