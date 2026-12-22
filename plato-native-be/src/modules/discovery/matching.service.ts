import { Injectable, Optional } from '@nestjs/common';
import BM25 from 'okapibm25';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JobSeekerSnapshot } from './job-seeker-snapshot';
import { sameWork } from '../occupation/occupations';
import { OccupationService, codesOf } from '../occupation/occupation.service';
import { SemanticService, minSimilarity } from '../semantic/semantic.service';
import {
  FIT_JOB_SELECT,
  fitFields,
  fitOf,
  seekerFitFacts,
  staleFit,
} from './fit-facts';

const DEFAULT_SHORTLIST_SIZE = 1000;

// BM25's term-frequency lookup builds a RegExp straight out of the term
// string, so an unescaped skill like "C++" or "Node.js" throws at runtime.
function escapeRegExp(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class MatchingService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly semantic?: SemanticService,
    @Optional() private readonly occupationService?: OccupationService,
  ) {}

  // The seeker's occupations for the match %: what they look for (this search's, else their saved roles) and what
  // they have done. `read`: titles never seen before are read by the model (cached); false: known titles only.
  private async seekerWork(
    snapshot: JobSeekerSnapshot,
    searched: string[],
    requested: string[],
    read: boolean,
  ) {
    const o = this.occupationService;
    if (!o) return undefined;
    const past = snapshot.experiences.map((e) => e.title).filter(Boolean);
    const wanted = [...snapshot.roles, ...requested].filter(Boolean);
    return {
      searched: searched.length ? searched : await o.knownCodes(wanted),
      past: read ? codesOf(await o.of(past)) : await o.knownCodes(past),
    };
  }

  // Layer 2: pure keyword/BM25 scoring — no AI here. Ranks every job
  // currently matched to this seeker against their skills/titles/experience
  // (via the same snapshot the query builder used) and shortlists the top
  // slice. A later AI layer re-ranks the shortlist.
  async rankMatches(
    jobSeekerId: string,
    snapshot: JobSeekerSnapshot,
    shortlistSize = DEFAULT_SHORTLIST_SIZE,
    // Only these matches (a different-CV search ranks its own jobs against its CV). Default: all of them.
    only: Prisma.JobSeekerJobMatchWhereInput = {},
    // Titles the seeker asked for in this search: a job with one in its title is never cut for being far
    // from the profile (a search for a role next to the profile's lost its jobs, audit 2026-12-04).
    requested: string[] = [],
    // Their occupations: the job asked for under another name or in another language is never cut either.
    occupations: string[] = [],
  ) {
    const matches = await this.prisma.jobSeekerJobMatch.findMany({
      where: { ...only, job_seeker_id: jobSeekerId },
      // Only what scoring reads: index rows carry large fields (description_html, raw) and a seeker can have thousands.
      include: { job: { select: FIT_JOB_SELECT } },
    });
    if (!matches.length) return { ranked: 0, shortlisted: 0 };

    const keywords = matchKeywords(snapshot);
    const documents = matches.map((m) =>
      [m.job.title, m.job.company, m.job.description ?? '']
        .join(' ')
        .toLowerCase(),
    );

    const scores = keywords.length
      ? (BM25(documents, keywords) as number[])
      : documents.map(() => 0);

    // Meaning on top of keywords (when the vector store is on): a job close to the seeker's
    // CV moves up even when it uses other words, and one far from it (a "Senior Solutions
    // Architect" for a computer-science graduate) is never shortlisted. Off: BM25 alone.
    const fit = await this.meaningFit(
      snapshot,
      matches.map((m) => m.job),
    );
    const top = Math.max(0, ...scores);
    const wanted = requested.map((t) => t.trim().toLowerCase()).filter(Boolean);
    const asked = (job: { title: string; occupation: string | null }) =>
      wanted.some((t) => job.title.toLowerCase().includes(t)) ||
      (!!job.occupation && sameWork(job.occupation, occupations));
    // The match % (absolute 0-100, fit-score.ts) from the same pass: it orders the shortlist, BM25 breaks ties.
    const seeker = await seekerFitFacts(
      this.prisma,
      jobSeekerId,
      snapshot,
      requested,
      await this.seekerWork(snapshot, occupations, requested, true),
    );
    const ranked = matches
      .map((match, index) => {
        const sim = fit.get(match.job_id);
        const absolute = fitOf(seeker, match.job, sim);
        if (sim === undefined)
          return { match, score: scores[index], off: false, absolute };
        const s = Math.max(0, Math.min(1, (sim - 0.15) / 0.45)); // 0.15 → 0, 0.60 → 1
        return {
          match,
          // Same scale as BM25 (the tie-break).
          score: scores[index] * (0.5 + s) + top * 0.25 * s,
          off: sim < minSimilarity() && !asked(match.job),
          absolute,
        };
      })
      .sort(
        (a, b) =>
          Number(a.off) - Number(b.off) ||
          b.absolute.score - a.absolute.score ||
          b.score - a.score,
      );

    // Plain concurrent updates, not $transaction — this can be thousands of
    // rows and each write is independent, so there's no need to pay for
    // transactional atomicity (or risk hitting a transaction time limit).
    // The cap counts per search (the run that last found the job), not across all of the seeker's searches:
    // after 4-5 searches a global top-1000 left a new search's jobs off the list (audit 2026-12-04).
    const perRun = new Map<string, number>();
    let shortlisted = 0;
    await Promise.all(
      ranked.map(({ match, score, off, absolute }) => {
        const run = match.discovery_run_id ?? '';
        const n = perRun.get(run) ?? 0;
        const short = !off && n < shortlistSize;
        if (short) {
          perRun.set(run, n + 1);
          shortlisted++;
        }
        return this.prisma.jobSeekerJobMatch.update({
          where: { id: match.id },
          data: {
            match_score: score,
            shortlisted: short,
            ...fitFields(absolute),
          },
        });
      }),
    );

    return { ranked: ranked.length, shortlisted };
  }

  /**
   * Re-scores the fit (match %, parts, reasons) of a seeker's matches and writes only those fields: no shortlist,
   * BM25 or anything else changes, nothing is deleted. `onlyMissing`: rows never scored or scored with older
   * weights (FIT_VERSION). No meaning part here (it
   * would embed the seeker: an AI call); the next search's ranking adds it. Idempotent.
   */
  async refitMatches(
    jobSeekerId: string,
    snapshot: JobSeekerSnapshot,
    onlyMissing = true,
  ) {
    const seeker = await seekerFitFacts(
      this.prisma,
      jobSeekerId,
      snapshot,
      [],
      await this.seekerWork(snapshot, [], [], false),
    );
    const where: Prisma.JobSeekerJobMatchWhereInput = {
      job_seeker_id: jobSeekerId,
      ...(onlyMissing ? staleFit : {}),
    };
    let updated = 0;
    let cursor: string | undefined;
    // Pages of 200: a seeker can have thousands of matches, and this runs beside live traffic.
    for (;;) {
      // Keyset paging (id > last): rows leave the "missing" set as they are written.
      const page = await this.prisma.jobSeekerJobMatch.findMany({
        where: cursor ? { AND: [where, { id: { gt: cursor } }] } : where,
        select: { id: true, job: { select: FIT_JOB_SELECT } },
        orderBy: { id: 'asc' },
        take: 200,
      });
      if (!page.length) break;
      await Promise.all(
        page.map((m) =>
          this.prisma.jobSeekerJobMatch.update({
            where: { id: m.id },
            data: fitFields(fitOf(seeker, m.job)),
          }),
        ),
      );
      updated += page.length;
      cursor = page[page.length - 1].id;
      if (page.length < 200) break;
    }
    return updated;
  }

  /**
   * "Why this match" for one job on the Jobs page: the fit worked out again from the seeker's profile today,
   * with the titles of the searches that found it, and each part's proof (fit-score.ts details). Reads only.
   * No meaning part (it would embed the seeker: an AI call), as in refitMatches.
   */
  async explainFit(
    jobSeekerId: string,
    snapshot: JobSeekerSnapshot,
    jobId: string,
  ) {
    const match = await this.prisma.jobSeekerJobMatch.findFirst({
      where: { job_seeker_id: jobSeekerId, job_id: jobId },
      select: {
        discovery_run_id: true,
        discovery_run_ids: true,
        job: { select: FIT_JOB_SELECT },
      },
    });
    if (!match) return null;
    const runIds = [
      ...new Set([
        ...(match.discovery_run_ids ?? []),
        ...(match.discovery_run_id ? [match.discovery_run_id] : []),
      ]),
    ];
    const runs = runIds.length
      ? await this.prisma.discoveryRun.findMany({
          where: { id: { in: runIds }, job_seeker_id: jobSeekerId },
          select: { query: true },
        })
      : [];
    const requested = [
      ...new Set(
        runs.flatMap((r) => {
          const t = (r.query as { titles?: unknown } | null)?.titles;
          return Array.isArray(t)
            ? t.filter((x): x is string => typeof x === 'string')
            : [];
        }),
      ),
    ];
    const seeker = await seekerFitFacts(
      this.prisma,
      jobSeekerId,
      snapshot,
      requested,
      await this.seekerWork(snapshot, [], requested, false),
    );
    const fit = fitOf(seeker, match.job);
    return {
      score: fit.score,
      parts: fit.parts,
      details: fit.details,
      limits: fit.limits,
    };
  }

  // Cosine of each job to the seeker (CV roles, skills, recent work). Empty when the store is off.
  private async meaningFit(
    snapshot: JobSeekerSnapshot,
    jobs: {
      id: string;
      title: string;
      company: string;
      description: string | null;
    }[],
  ) {
    if (!this.semantic?.enabled) return new Map<string, number>();
    await this.semantic.ensureJobs(jobs);
    return this.semantic.similarity(
      seekerText(snapshot),
      jobs.map((j) => j.id),
    );
  }
}

/** The seeker as one text for embedding: the roles they want, then skills, then recent work. */
export function seekerText(s: JobSeekerSnapshot) {
  const work = s.experiences
    .slice(0, 3)
    .map((e) => [e.title, e.technologies.join(', ')].filter(Boolean).join(': '))
    .join('; ');
  return [
    s.roles.length && `Roles: ${s.roles.join(', ')}`,
    s.seniority && `Level: ${s.seniority}`,
    s.skills.length && `Skills: ${s.skills.slice(0, 40).join(', ')}`,
    work && `Recent work: ${work}`,
  ]
    .filter(Boolean)
    .join('. ');
}

/** The words a job is scored on (BM25): the seeker's skills, roles and work history. */
export function matchKeywords(snapshot: JobSeekerSnapshot): string[] {
  const terms = [
    ...snapshot.skills,
    ...snapshot.roles,
    ...snapshot.experienceKeywords,
  ]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(terms)].map(escapeRegExp);
}

/** Indexes of `documents`, best first, scored against `keywords` (the same BM25 a search ranks with). */
// Indices, best keyword score first; `tie` orders equal scores (e.g. newest first).
export function rankDocuments(
  documents: string[],
  keywords: string[],
  tie: (a: number, b: number) => number = () => 0,
) {
  const scores = keywords.length
    ? (BM25(documents, keywords) as number[])
    : documents.map(() => 0);
  return documents
    .map((_, i) => i)
    .sort((a, b) => scores[b] - scores[a] || tie(a, b));
}
