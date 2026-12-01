import { Injectable, Optional } from '@nestjs/common';
import { JobRemoteType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DiscoveryAdapter, DiscoveryQuery, NormalizedJob } from './types';
import { postedCutoff } from '../discovery-run.helpers';
import { inCountries, countryNames } from '../countries';
import { SemanticService } from '../../semantic/semantic.service';

// Every crawled posting already lives in `jobs`; that collection is our
// cache. Fresh postings that match the query come back instantly and reduce
// how much we ask Apify for.
// ponytail: Mongo regex over recent rows — swap for Atlas Search / Redis when the index is large.
export const INDEX_FRESHNESS_DAYS = 7;
const MAX_LOCAL = 300;

export const ROLE_SUFFIX =
  /\s+(developer|engineer|programmer|specialist|lead|manager|analyst|designer|architect|consultant)$/i;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "Full Stack Developer" → /full[\s-]*stack/i so hyphen/spacing variants match.
export function titlePattern(title: string): string {
  const stem = title.trim().replace(ROLE_SUFFIX, '').trim() || title.trim();
  return stem
    .split(/[\s-]+/)
    .filter(Boolean)
    .map(escape)
    .join('[\\s-]*');
}

type IndexQuery = Pick<
  DiscoveryQuery,
  'titles' | 'locations' | 'remoteTypes' | 'willingToRelocate'
> &
  Partial<Pick<DiscoveryQuery, 'countries'>>;

// The Mongo filter for fresh, open postings that fit a query. Shared by the
// search itself and by onboarding's "Plato sees about N open jobs".
export function indexFilter(query: IndexQuery): Record<string, unknown> {
  const since = new Date(Date.now() - INDEX_FRESHNESS_DAYS * 86_400_000);
  const wantsRemote = query.remoteTypes.includes('remote');
  // Prisma's `contains` is a literal substring; regex needs the raw driver.
  const filter: Record<string, unknown> = {
    updated_at: { $gte: { $date: since.toISOString() } },
    posted_at: { $gte: { $date: postedCutoff().toISOString() } },
    // Found closed by the freshness check: not part of the index.
    expired_at: null,
    // Fantastic.jobs is trialled as a separate discovery (USE_FANTASTIC_JOBS):
    // its jobs never surface in a normal search, so the two compare cleanly.
    source: { $ne: 'FANTASTIC_JOBS' },
    $or: query.titles.map((t) => ({
      title: { $regex: titlePattern(t), $options: 'i' },
    })),
  };
  // Where: the search's countries (every name a posting may use) when it has them, else the seeker's own places.
  const places = query.countries?.length
    ? query.countries.flatMap(countryNames)
    : query.willingToRelocate
      ? []
      : query.locations.map((l) => l.split(',')[0].trim());
  if (places.length) {
    const near: Record<string, unknown>[] = places.map((p) => ({
      location: { $regex: escape(p), $options: 'i' },
    }));
    if (wantsRemote) near.push({ remote_type: JobRemoteType.REMOTE });
    filter.$and = [{ $or: near }];
  }
  return filter;
}

@Injectable()
export class LocalIndexAdapter implements DiscoveryAdapter {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly semantic?: SemanticService,
  ) {}

  // Jobs in the index whose meaning is close to the searched titles though their words differ
  // ("React Engineer" for "Frontend Developer"), under the same freshness and place rules.
  private async byMeaning(
    query: DiscoveryQuery,
    filter: Record<string, unknown>,
  ) {
    if (!this.semantic?.enabled) return [] as string[];
    const near = await this.semantic.nearestJobs(
      query.titles.join(', '),
      MAX_LOCAL,
      Number(process.env.SEMANTIC_INDEX_MIN_SIM ?? 0.35),
    );
    if (!near.length) return [];
    const rest = { ...filter };
    delete rest.$or; // the title words: meaning replaces them here
    const raw = (await this.prisma.job.findRaw({
      filter: {
        ...rest,
        _id: { $in: near.map((n) => ({ $oid: n.id })) },
      } as Prisma.InputJsonValue,
      options: { projection: { _id: 1 } },
    })) as unknown as { _id: { $oid: string } }[];
    const ok = new Set(raw.map((r) => r._id.$oid));
    return near.filter((n) => ok.has(n.id)).map((n) => n.id);
  }

  async discover(query: DiscoveryQuery): Promise<NormalizedJob[]> {
    if (!query.titles.length) return [];
    const wantsRemote = query.remoteTypes.includes('remote');
    const filter = indexFilter(query);

    const raw = (await this.prisma.job.findRaw({
      filter: filter as Prisma.InputJsonValue,
      options: {
        projection: { _id: 1 },
        sort: { updated_at: -1 },
        limit: MAX_LOCAL,
      },
    })) as unknown as { _id: { $oid: string } }[];
    const ids = [
      ...new Set([
        ...raw.map((r) => r._id.$oid),
        ...(await this.byMeaning(query, filter)),
      ]),
    ].slice(0, MAX_LOCAL);
    if (!ids.length) return [];

    const rows = await this.prisma.job.findMany({ where: { id: { in: ids } } });
    // Country is a hard control (even when relocating); remote jobs pass.
    return rows
      .filter(
        (j) =>
          (wantsRemote && j.remote_type === JobRemoteType.REMOTE) ||
          inCountries(j.location, query.countries),
      )
      .map((j) => ({
        source: j.source,
        external_id: j.external_id,
        title: j.title,
        company: j.company,
        company_url: j.company_url,
        location: j.location,
        remote_type: j.remote_type,
        job_type: j.job_type,
        easy_apply: j.easy_apply,
        url: j.url,
        apply_url: j.apply_url,
        description: j.description,
        salary_min: j.salary_min,
        salary_max: j.salary_max,
        salary_currency: j.salary_currency,
        posted_at: j.posted_at,
        raw: j.raw ?? {},
      }));
  }
}
