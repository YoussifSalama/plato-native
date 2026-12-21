import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { TextExtractionService } from '../documents/text-extraction.service';
import { StorageService } from '../documents/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { canon, provenSkills } from '../resume/resume-checks';
import { ResumeProfileService } from '../resume/resume-profile.service';
import type { ResumeProfile } from '../resume/resume.types';
import { analyzeJd, JdAnalysis } from './jd-analyzer';
import { coverLetter } from './cover-letter/write';
import { CvResult, tailorCv } from './cv/cv.tailor';
import { matchJd } from './match';
import { ownTerms } from './own-terms';
import { postingTerms } from './posting-terms';
import { noJobTitle, withProfile } from './profile-facts';
import { reviewKeywords, ReviewUsage } from './review';
import { withTerms } from './terms';
import { extractFacts, TruthResult } from './truth-extractor';

// Part of the cache key: raise it when the analysis of the same posting changes (2 = skills of any profession).
const JD_VERSION = 2;

export interface PostedJob {
  id: string | null; // null: a posting that is not stored (pasted in the Career chat)
  title: string;
  company: string;
  description: string | null;
}
// Engines 1 and 2 behind the API: the seeker's CV -> facts (no AI), a job -> its analysis (code, then
// one small-model review, cached in the database by posting text), and the two compared.
@Injectable()
export class ResumeV2Service {
  private readonly logger = new Logger(ResumeV2Service.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly text: TextExtractionService,
    private readonly profiles: ResumeProfileService,
  ) {}

  private async seekerId(userId: string) {
    const s = await this.prisma.jobSeeker.findFirst({
      where: { user_id: userId },
      select: { id: true },
    });
    if (!s) throw new NotFoundException('Job seeker profile not found');
    return s.id;
  }

  /** ENGINE 1. The current CV's text: the text read at upload, else the file read again. */
  async facts(
    userId: string,
  ): Promise<TruthResult & { cv: string; usage: { ai_tokens: 0 } }> {
    return this.factsOf(await this.seekerId(userId));
  }

  private async factsOf(
    id: string,
  ): Promise<TruthResult & { cv: string; usage: { ai_tokens: 0 } }> {
    const { text, name } = await this.cvText(id);
    return withTerms(ownTerms(text), text, () => ({
      ...extractFacts(text),
      cv: name,
      usage: { ai_tokens: 0 as const },
    }));
  }

  private async cvText(id: string): Promise<{ text: string; name: string }> {
    const doc = await this.prisma.jobSeekerDocument.findFirst({
      where: { job_seeker_id: id, type: 'CV_RESUME' },
      orderBy: { created_at: 'desc' },
      select: { name: true, extracted_text: true, storage_key: true },
    });
    if (!doc) throw new NotFoundException('No CV uploaded');
    const text =
      doc.extracted_text ??
      (await this.text.extract(
        await this.storage.getObjectBuffer(doc.storage_key),
        /\.docx?$/i.test(doc.name ?? '')
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf',
      ));
    return { text, name: doc.name ?? 'CV' };
  }

  /** ENGINE 2, for a job Plato found for this seeker; with the match against Engine 1's facts. */
  async jd(userId: string, jobId: string) {
    const id = await this.seekerId(userId);
    const m = await this.prisma.jobSeekerJobMatch.findFirst({
      where: { job_seeker_id: id, job_id: jobId },
      select: {
        job: { select: { title: true, company: true, description: true } },
      },
    });
    if (!m?.job.description) throw new NotFoundException('Job not found');
    const { jd, jd_hash, usage, hit } = await this.analyze(id, {
      ...m.job,
      id: jobId,
      description: m.job.description,
    });
    const { text } = await this.cvText(id);
    return {
      jd,
      jd_hash,
      match: withTerms([...(jd.terms ?? []), ...ownTerms(text)], text, () => {
        const truth = extractFacts(text);
        return matchJd(jd, truth.facts, truth.jobs);
      }),
      usage: {
        engine1_truth_extractor: { ai_tokens: 0 },
        engine2_jd_analyzer: hit
          ? {
              cached: true,
              input_tokens: 0,
              output_tokens: 0,
              model: usage.model,
            }
          : { cached: false, ...usage },
      },
    };
  }

  /**
   * One seeker's facts and one posting's analysis, with `use` run where the skills of both are known: the ones the
   * posting names, the ones the CV lists and the ones in the profile, whatever the profession.
   */
  private async together<T>(
    seekerId: string,
    job: PostedJob | null,
    given: { profile?: ResumeProfile; confirmed?: string[] },
    use: (
      truth: TruthResult,
      jd: JdAnalysis,
      profile: ResumeProfile,
    ) => Promise<T>,
  ): Promise<T> {
    const profile = given.profile ?? (await this.profiles.load(seekerId));
    const confirmed = given.confirmed ?? [];
    const cv = await this.cvText(seekerId).catch((e: Error) => {
      this.logger.warn(`CV text not read, using the profile: ${e.message}`);
      return null;
    });
    const description = job?.description ?? '';
    const jd =
      job && description
        ? (await this.analyze(seekerId, { ...job, description })).jd
        : analyzeJd(
            {
              title: job?.title || profile.headline,
              company: job?.company ?? '',
              description: '',
            },
            [],
          );
    const proven = provenSkills(profile, confirmed);
    const skills = [...profile.skills, ...confirmed].filter((s) =>
      proven.has(canon(s)),
    );
    return withTerms(
      [...(jd.terms ?? []), ...ownTerms(cv?.text ?? ''), ...skills],
      `${description}\n${cv?.text ?? ''}\n${skills.join(', ')}`,
      () =>
        use(
          withProfile(cv && extractFacts(cv.text), profile, skills),
          jd,
          profile,
        ),
    );
  }

  /** The CV for one job (null: a general one). Throws when the CV fails its own checks. */
  tailor(
    seekerId: string,
    job: PostedJob | null,
    given: { profile?: ResumeProfile; confirmed?: string[] } = {},
  ): Promise<{ cv: CvResult; jd: JdAnalysis }> {
    return this.together(seekerId, job, given, async (truth, jd, profile) => ({
      jd,
      cv: await tailorCv({
        ...truth,
        jd,
        name: truth.name || 'Candidate',
        noJobTitle: noJobTitle(profile),
        // Not everyone has a LinkedIn page, in most professions: the account's email is enough to go out with.
        need: ['email'],
      }),
    }));
  }

  /** The cover letter for one job; null when the CV holds no two facts to write it from (the caller writes its own). */
  async letter(seekerId: string, job: PostedJob): Promise<string | null> {
    if (!job.description) return null;
    return this.together(seekerId, job, {}, async (truth, jd) => {
      const out = await coverLetter(
        truth.facts,
        jd,
        truth.name,
        truth.contact,
        true,
      );
      if (out.status === 'ok') return out.letter;
      this.logger.warn(`Cover letter not made: ${out.reasons.join('; ')}`);
      return null;
    });
  }

  private async analyze(id: string, job: PostedJob & { description: string }) {
    // One analysis per posting text, kept in the database (resume_v2_jd_cache): the review runs once.
    const jd_hash = createHash('sha1')
      .update(`${JD_VERSION}\n${job.title}\n${job.description}`)
      .digest('hex');
    const hit = await this.prisma.resumeV2JdCache.findUnique({
      where: { jd_hash },
    });
    let jd: JdAnalysis;
    let usage: ReviewUsage;
    if (hit) {
      jd = hit.analysis as unknown as JdAnalysis;
      usage = hit.usage as unknown as ReviewUsage;
    } else {
      // TF-IDF needs other postings to know which words are ordinary: this seeker's other matches.
      const others = await this.prisma.jobSeekerJobMatch.findMany({
        where: {
          job_seeker_id: id,
          ...(job.id ? { job_id: { not: job.id } } : {}),
        },
        select: { job: { select: { description: true } } },
        take: 60,
      });
      let whole = true; // both model steps answered: worth keeping
      const failed = (step: string) => (e: Error) => {
        whole = false;
        this.logger.warn(`${step} failed: ${e.message}`);
        return null;
      };
      const read = await postingTerms(job).catch(failed('Posting skills'));
      const terms = read?.terms ?? [];
      ({ jd, usage } = await withTerms(terms, job.description, async () => {
        const code = analyzeJd(
          job,
          others.map((o) => o.job.description ?? '').filter(Boolean),
        );
        return (
          (await reviewKeywords(code, job.description).catch(
            failed('Keyword review'),
          )) ?? {
            jd: code,
            usage: { model: 'none', input_tokens: 0, output_tokens: 0 },
          }
        );
      }));
      jd = { ...jd, terms };
      usage = {
        ...usage,
        input_tokens: usage.input_tokens + (read?.input_tokens ?? 0),
        output_tokens: usage.output_tokens + (read?.output_tokens ?? 0),
      };
      // Two requests at once: the second write loses the race and the first analysis stays.
      if (whole && job.id)
        await this.prisma.resumeV2JdCache
          .create({
            data: {
              jd_hash,
              job_id: job.id,
              analysis: jd as unknown as Prisma.InputJsonValue,
              usage: usage as unknown as Prisma.InputJsonValue,
            },
          })
          .catch(() => undefined);
    }
    return { jd, jd_hash, usage, hit: !!hit };
  }
}
