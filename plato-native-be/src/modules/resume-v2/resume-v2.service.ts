import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { TextExtractionService } from '../documents/text-extraction.service';
import { StorageService } from '../documents/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { analyzeJd, JdAnalysis } from './jd-analyzer';
import { coverLetter } from './cover-letter/write';
import { planCv } from './cv/cv.engine';
import { CvResult, tailorCv } from './cv/cv.tailor';
import { matchJd } from './match';
import { reviewKeywords, ReviewUsage } from './review';
import { extractFacts, Fact, TruthResult } from './truth-extractor';

export interface PostedJob {
  id: string;
  title: string;
  company: string;
  description: string | null;
}
/** What the seeker's profile adds to the CV's text: never more than they told Plato themselves. */
export interface Known {
  name: string;
  email: string;
  phone: string;
  linkedin?: string;
  city: string;
  skills: string[]; // proven ones, not "learning"
  companies: string[]; // of the profile's jobs
}

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const sameJobs = (a: string[], b: string[]) => {
  const near = (x: string, list: string[]) =>
    list.some(
      (y) =>
        key(x) &&
        (key(y).includes(key(x)) || (key(y) && key(x).includes(key(y)))),
    );
  return a.every((x) => near(x, b)) && b.every((y) => near(y, a));
};

// Engines 1 and 2 behind the API: the seeker's CV -> facts (no AI), a job -> its analysis (code, then
// one small-model review, cached in the database by posting text), and the two compared.
@Injectable()
export class ResumeV2Service {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly text: TextExtractionService,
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
    return {
      ...extractFacts(text),
      cv: doc.name ?? 'CV',
      usage: { ai_tokens: 0 },
    };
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
    const truth = await this.factsOf(id);
    return {
      jd,
      jd_hash,
      match: matchJd(jd, truth.facts, truth.jobs),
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
   * The apply flow's CV for one job. null = this engine does not fit, use the general one: the posting names no
   * language or framework the CV proves (the engine's words are for technical roles), the CV's text gives no jobs,
   * or the seeker has since changed the jobs in their profile. Throws when the CV fails its own checks.
   */
  async tailor(
    seekerId: string,
    job: PostedJob,
    known: Known,
  ): Promise<{ cv: CvResult; jd: JdAnalysis } | null> {
    if (!job.description) return null;
    const truth = await this.factsOf(seekerId);
    if (
      !truth.jobs.length ||
      !sameJobs(
        truth.jobs.map((j) => j.company),
        known.companies,
      )
    )
      return null;
    const { jd } = await this.analyze(seekerId, {
      ...job,
      description: job.description,
    });
    const has = new Set(
      truth.facts.filter((f) => f.type === 'skill').map((f) => key(f.value)),
    );
    const facts: Fact[] = [
      ...truth.facts,
      ...known.skills
        .filter((s) => key(s) && !has.has(key(s)))
        .map((s, i) => ({
          fact_id: `profile${i + 1}`,
          type: 'skill' as const,
          value: s,
          proof_line: s,
          company: null,
          date: null,
        })),
    ];
    const input = {
      ...truth,
      facts,
      jd,
      name: known.name || truth.name || 'Candidate',
      contact: {
        email: truth.contact.email ?? (known.email || null),
        phone: truth.contact.phone ?? (known.phone || null),
        linkedin: truth.contact.linkedin ?? known.linkedin ?? null,
        city: truth.contact.city ?? (known.city || null),
      },
    };
    if (/ in production /.test(planCv(input).summary[0])) return null;
    return { cv: await tailorCv(input), jd };
  }

  /** The apply flow's cover letter for one job; null when the facts cannot carry one (the caller writes its own). */
  async letter(seekerId: string, job: PostedJob): Promise<string | null> {
    if (!job.description) return null;
    const truth = await this.factsOf(seekerId);
    const { jd } = await this.analyze(seekerId, {
      ...job,
      description: job.description,
    });
    const out = await coverLetter(truth.facts, jd, truth.name, truth.contact);
    return out.status === 'ok' ? out.letter : null;
  }

  private async analyze(id: string, job: PostedJob & { description: string }) {
    // One analysis per posting text, kept in the database (resume_v2_jd_cache): the review runs once.
    const jd_hash = createHash('sha1')
      .update(job.title + '\n' + job.description)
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
        where: { job_seeker_id: id, job_id: { not: job.id } },
        select: { job: { select: { description: true } } },
        take: 60,
      });
      const code = analyzeJd(
        job,
        others.map((o) => o.job.description ?? '').filter(Boolean),
      );
      ({ jd, usage } = await reviewKeywords(code, job.description));
      // Two requests at once: the second write loses the race and the first analysis stays.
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
