import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { TextExtractionService } from '../documents/text-extraction.service';
import { StorageService } from '../documents/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { analyzeJd, JdAnalysis } from './jd-analyzer';
import { matchJd } from './match';
import { reviewKeywords, ReviewUsage } from './review';
import { extractFacts, TruthResult } from './truth-extractor';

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
    const id = await this.seekerId(userId);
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
    const job = { ...m.job, description: m.job.description };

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
        where: { job_seeker_id: id, job_id: { not: jobId } },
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
            job_id: jobId,
            analysis: jd as unknown as Prisma.InputJsonValue,
            usage: usage as unknown as Prisma.InputJsonValue,
          },
        })
        .catch(() => undefined);
    }
    const truth = await this.facts(userId);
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
}
