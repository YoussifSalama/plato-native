import { Injectable } from '@nestjs/common';
import { platformOff } from '../platform-switches';
import { JobRemoteType, JobSource, Prisma } from '@prisma/client';
import { detectAtsHost } from '../../apply/ats-detect';
import { ApifyService } from '../apify.service';
import { expandTitle } from './title-expansion';
import { settledFlat } from '../discovery-run.helpers';
import { searchPlaces } from '../countries';
import { DiscoveryAdapter, DiscoveryQuery, NormalizedJob } from './types';

// Apify actor: fantastic-jobs/career-site-job-listing-api: company career sites
// on every hiring system it covers (Workday, SuccessFactors... as well as
// Greenhouse, Lever, Ashby), so large employers' own postings are found too.
// Empirically (see PLAN.md decisions): every search term is a hard filter,
// `timeRange: 7d` is too thin for smaller markets, and titles are phrase
// matched — so we backfill all active jobs and search title prefixes.
const ACTOR_ID = 'fantastic-jobs~career-site-job-listing-api';
// $0.012 a job (the dearest board we keep): 50 per call. In the measured search (1 Dec 2026)
// 134 jobs from here gave 8 shortlisted; the best come first, so 50 keeps most of them.
const MAX_RESULTS = 50;
const MAX_REMOTE_RESULTS = 50;

const EMPLOYMENT_TYPE_MAP: Record<string, string> = {
  full_time: 'FULL_TIME',
  part_time: 'PART_TIME',
  contract: 'CONTRACTOR',
  freelance: 'CONTRACTOR',
  internship: 'INTERN',
  temporary: 'TEMPORARY',
  volunteer: 'VOLUNTEER',
};

const WORK_ARRANGEMENT_MAP: Record<'onsite' | 'hybrid' | 'remote', string[]> = {
  onsite: ['On-site'],
  hybrid: ['Hybrid'],
  remote: ['Remote OK', 'Remote Solely'],
};

interface AtsJobItem {
  id: number | string;
  title: string;
  organization: string;
  organization_url?: string;
  url: string;
  source?: string;
  date_posted?: string;
  locations_derived?: string[];
  locations_alt?: string;
  ai_work_arrangement?: string;
  employment_type?: string[];
  ai_employment_type?: string[];
  ai_salary_min_value?: number;
  ai_salary_max_value?: number;
  ai_salary_currency?: string;
  description_text?: string;
}

function toRemoteType(arrangement: string | undefined): JobRemoteType {
  if (!arrangement) return JobRemoteType.UNKNOWN;
  if (arrangement.startsWith('Remote')) return JobRemoteType.REMOTE;
  if (arrangement === 'Hybrid') return JobRemoteType.HYBRID;
  if (arrangement === 'On-site') return JobRemoteType.ONSITE;
  return JobRemoteType.UNKNOWN;
}

const SOURCES: Record<string, JobSource> = {
  'lever.co': JobSource.LEVER,
  workable: JobSource.WORKABLE,
  greenhouse: JobSource.GREENHOUSE,
  ashby: JobSource.ASHBY,
};
// Any other hiring system is the company's own career site.
export function toSource(source: string | undefined): JobSource {
  return SOURCES[source ?? ''] ?? JobSource.CAREER_SITE;
}

@Injectable()
export class AtsAggregatorAdapter implements DiscoveryAdapter {
  constructor(private readonly apify: ApifyService) {}

  async discover(query: DiscoveryQuery): Promise<NormalizedJob[]> {
    // ponytail: env read directly; move to ConfigService if this grows.
    if (process.env.DISCOVERY_APIFY_ATS === 'false') return [];
    if (platformOff('CAREER_SITE')) return []; // admin Platforms page
    const base: Record<string, unknown> = {
      titleSearch: [...new Set(query.titles.flatMap(expandTitle))],
      timeRange: '6m',
      // Everything still active, however old the post (owner 2026-12-04: an open job shows whatever its age).
      descriptionType: 'text',
    };
    const employmentTypes = query.jobTypes
      .map((t) => EMPLOYMENT_TYPE_MAP[t])
      .filter((t): t is string => Boolean(t));
    if (employmentTypes.length) base.aiEmploymentTypeFilter = employmentTypes;
    // No aiExperienceLevelFilter / aiVisaSponsorshipFilter (audit 2026-12-04): postings the actor's AI did not
    // label were left out (a 10+ years seeker got only "10+" roles; a visa seeker only explicit sponsors). Our
    // gate (searchMiss: level, NO_SPONSOR) judges those from the posting itself.

    const workArrangements = new Set<string>();
    for (const type of query.remoteTypes) {
      if (type === 'any') continue;
      WORK_ARRANGEMENT_MAP[type].forEach((v) => workArrangements.add(v));
    }
    const wantsRemote = workArrangements.has('Remote OK');

    if (query.budget === 0) return [];
    // A third of the remaining budget comes from the ATS actor (LinkedIn and the boards take the others).
    const limit =
      query.budget === undefined
        ? MAX_RESULTS
        : Math.min(MAX_RESULTS, Math.max(10, Math.ceil(query.budget / 3)));

    // Query 1: jobs where the seeker lives (any arrangement they accept).
    const local: Record<string, unknown> = { ...base, limit };
    // locationSearch is a hard include-filter: the seeker's places, or (when
    // willing to relocate) every place inside the countries they chose.
    const places = searchPlaces(query);
    if (places.length) local.locationSearch = places;
    if (workArrangements.size)
      local.aiWorkArrangementFilter = [...workArrangements];

    const calls = [this.apify.runActor<AtsJobItem>(ACTOR_ID, local)];
    // Query 2: remote roles anywhere — a location filter would hide them.
    if (wantsRemote && local.locationSearch) {
      calls.push(
        this.apify.runActor<AtsJobItem>(ACTOR_ID, {
          ...base,
          limit: Math.min(MAX_REMOTE_RESULTS, limit),
          aiWorkArrangementFilter: WORK_ARRANGEMENT_MAP.remote,
        }),
      );
    }

    const items = await settledFlat(calls);
    const seen = new Set<string>();
    return items
      .filter((item) => {
        const key = String(item.id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((item) => this.normalize(item));
  }

  private normalize(item: AtsJobItem): NormalizedJob {
    const location = item.locations_derived?.[0] ?? item.locations_alt ?? null;

    return {
      source: toSource(item.source),
      external_id: String(item.id),
      title: item.title,
      company: item.organization,
      company_url: item.organization_url ?? null,
      location,
      remote_type: toRemoteType(item.ai_work_arrangement),
      job_type:
        item.employment_type?.[0] ?? item.ai_employment_type?.[0] ?? null,
      // Plato fills the form itself only on the hiring systems it knows.
      easy_apply: detectAtsHost(item.url) !== null,
      url: item.url,
      apply_url: item.url,
      description: item.description_text ?? null,
      salary_min: item.ai_salary_min_value ?? null,
      salary_max: item.ai_salary_max_value ?? null,
      salary_currency: item.ai_salary_currency ?? null,
      posted_at: item.date_posted ? new Date(item.date_posted) : null,
      raw: item as unknown as Prisma.InputJsonValue,
    };
  }
}
