// Fantastic Jobs job objects as /v1/active-ats and /v1/active-jb return them
// (description_format=html, and for ATS include_basic_organization_details=true).
// Only what the mapper reads is typed; anything can be null or missing.

export type FantasticFeed = 'ATS' | 'JB';

// One geocoded place. `locality` is the city; levels they could not resolve are null.
export interface FantasticLocation {
  locality?: string | null;
  region?: string | null;
  country?: string | null;
  country_code?: string | null; // ISO-2
  lat?: number | null;
  lon?: number | null;
  [key: string]: unknown;
}

interface FantasticJobBase {
  id: number;
  title: string;
  url: string;
  source: string; // greenhouse, workable, linkedin...
  source_type: 'ats' | 'jobboard';
  date_created: string;
  date_posted?: string | null;
  organization?: string | null;
  organization_url?: string | null;
  description_html?: string | null;
  description_text?: string | null;

  locations_normalized?: string[] | null;
  locations_normalized_structured?: FantasticLocation[] | null;
  location_type?: string | null; // TELECOMMUTE on remote postings
  location_requirements?: { name?: string | null }[] | null;
  employment_type?: string[] | null;

  ai_work_arrangement?: string | null; // On-site | Hybrid | Remote OK | Remote Solely
  ai_remote_location_normalized?: string[] | null;
  ai_experience_level?: string | null; // 0-2 | 2-5 | 5-10 | 10+
  ai_employment_type?: string[] | null;
  ai_visa_sponsorship?: boolean | null;
  ai_job_language?: string | null;
  ai_taxonomies_a?: string[] | null;
  ai_key_skills?: string[] | null;
  ai_education?: string[] | null;
  ai_salary_currency?: string | null;
  ai_salary_value?: number | null;
  ai_salary_min_value?: number | null;
  ai_salary_max_value?: number | null;
  ai_salary_unit_text?: string | null; // HOUR | DAY | WEEK | MONTH | YEAR

  org_linkedin_slug?: string | null;
  org_linkedin_industry?: string | null;
  org_linkedin_size?: string | null;
  org_linkedin_headcount?: number | null;
  org_linkedin_website?: string | null;

  [key: string]: unknown;
}

export interface FantasticAtsJob extends FantasticJobBase {
  date_modified?: string | null;
  domain_derived?: string | null;
  org_linkedin_name?: string | null;
  org_logo_permalink?: string | null;
}

export interface FantasticJbJob extends FantasticJobBase {
  linkedin_id?: number | null;
  seniority?: string | null;
  direct_apply?: boolean | null;
  // The only logo field on this feed (deprecated there, removal 22 Feb 2027).
  organization_logo?: string | null;
}

export type FantasticJob = FantasticAtsJob | FantasticJbJob;
