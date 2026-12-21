import { JobRemoteType, JobSource, Prisma } from '@prisma/client';

// What every adapter consumes: parameters destructured from the job
// seeker's own preferences, source-agnostic.
export interface DiscoveryQuery {
  // Every title actually searched: planned from the seeker's background.
  titles: string[];
  // What the seeker asked for, before planning (names the search in the UI).
  requestedTitles?: string[];
  // The seeker's own sentence from New search, kept so reopening the search shows it as written.
  sentence?: string;
  // New search rules, enforced on every job whatever the source (fitsSearch). Absent = no rule.
  level?: 'entry' | 'mid' | 'senior';
  minMonthlyUsd?: number; // lower pay is dropped; unstated pay is kept
  residenceCountry?: string; // remote jobs open only to other regions are dropped
  postedWithinDays?: number;
  includeKeywords?: string[]; // at least one, in the title or description
  excludeKeywords?: string[]; // none, in the title
  excludeCompanies?: string[];
  salaryShownOnly?: boolean;
  // Remote jobs abroad count when they hire from where the seeker lives (not limited to a region that leaves it out).
  remoteAnywhere?: boolean;
  // A CV picked for this search only (SearchCv): the search ranks against it and applications from it send it.
  cvId?: string;
  // Why each searched title is there, shown to the seeker.
  titlePlan?: { title: string; reason: string }[];
  // Other work the seeker has done, offered next to the results and searched only when they pick it.
  suggestedTitles?: { title: string; reason: string }[];
  // The occupations of the searched titles (modules/occupation): the same job under any name.
  occupations?: string[];
  // The seeker's own skills: a job that asks for the ones particular to their work is found too.
  skills?: string[];
  locations: string[];
  // ISO country codes the seeker works in, derived from `locations` (and
  // chat overrides). Empty = no country known: search worldwide.
  countries: string[];
  remoteTypes: Array<'onsite' | 'hybrid' | 'remote' | 'any'>;
  jobTypes: string[];
  industries: string[];
  yearsExperience: string | null;
  willingToRelocate: boolean;
  visaSponsorshipRequired: boolean;
  // Saved levels (onboarding seniority_levels: entry, mid, senior, lead, director_plus). New search's `level`
  // wins over them; a New search (exact) drops them.
  seniorityLevels?: string[];
  // Where the seeker lives (ISO code, from the profile) and the countries they may work in besides it:
  // a visa is needed only for on-site jobs outside these.
  homeCountry?: string | null;
  authorizedCountries?: string[];
}

// What every adapter produces, before it's persisted as a Job row.
export interface NormalizedJob {
  // Set on jobs read from the job index: the stored row, linked as it is (a search never re-writes it).
  job_id?: string;
  // The index feed ('ATS' | 'JB'): place, work setup and employment were already matched on its fields.
  feed?: string | null;
  // How the search found it (FOUND): by name or occupation, by a near one, or by a skill or meaning alone.
  found_rank?: number;
  // The seeker's skills that brought it, when nothing else did ("Payroll").
  found_skills?: string[];
  source: JobSource;
  external_id: string;
  title: string;
  company: string;
  company_url?: string | null;
  location?: string | null;
  remote_type: JobRemoteType;
  job_type?: string | null;
  easy_apply: boolean;
  url: string;
  apply_url?: string | null;
  description?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
  posted_at?: Date | null;
  raw: Prisma.InputJsonValue;
}

export interface DiscoveryAdapter {
  discover(query: DiscoveryQuery): Promise<NormalizedJob[]>;
}
