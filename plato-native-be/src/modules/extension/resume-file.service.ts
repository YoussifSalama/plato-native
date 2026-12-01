import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { basename } from 'node:path';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { searchCvOfBatch } from '../discovery/search-cv-of-batch';
import type { StorageService } from '../documents/storage.service';
import type { CareerResumesService } from '../career/career-resumes.service';
import { ExtensionBatchService } from './batch.service';
import { ExtensionPrincipal } from './extension.service';

// Which resume goes into this application's upload field: the one on the profile, or one built for
// this job by the resume engine (auto mode: it never asks). Asked once per application; the answer
// lives on the item, so a stopped run carries on without asking again.
export const resumeChoiceSchema = z.object({
  choice: z.enum(['profile', 'tailored']),
});
export type ResumeChoice = z.infer<typeof resumeChoiceSchema>['choice'];
export const DOC_STORAGE = 'DOC_STORAGE'; // same reason: the storage client pulls code that breaks the route specs
// The career resumes service by token (a type-only import): it imports the resume engine, whose
// module pulls ESM-only code that breaks specs loading the controllers.
export const CAREER_RESUMES = 'CAREER_RESUMES';

/** Which file went up, kept on the item so the application page opens that exact file. */
export type ResumeSent = {
  kind: 'approved' | 'saved' | 'built' | 'profile_fallback';
  storage_key: string;
  career_resume_id?: string;
  reason?: string;
};
type File = { name: string; mime: string; data: string };

@Injectable()
export class ResumeFileService {
  private readonly logger = new Logger(ResumeFileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly batches: ExtensionBatchService,
    @Inject(CAREER_RESUMES)
    private readonly resumes: Pick<CareerResumesService, 'forSeekerJob'>,
    @Inject(DOC_STORAGE)
    private readonly storage: Pick<StorageService, 'getObjectBuffer'>, // the profile's documents live in object storage
  ) {}

  async choose(p: ExtensionPrincipal, itemId: string, choice: ResumeChoice) {
    const item = await this.batches.assertWorking(p, itemId);
    await this.prisma.applyBatchItem.update({
      where: { id: item.id },
      data: { resume_choice: choice },
    });
    return { resume_choice: choice };
  }

  /** The chosen resume as a file (base64 in JSON: the extension hands it to the page's file input). */
  async file(p: ExtensionPrincipal, itemId: string): Promise<File> {
    const item = await this.batches.assertWorking(p, itemId);
    const choice =
      (item.resume_choice as ResumeChoice | null) ??
      (item.detail as { resume_choice?: ResumeChoice } | null)?.resume_choice; // older rows kept it in detail
    if (!choice)
      throw new ConflictException('No resume chosen for this application yet');
    if (choice === 'profile') return (await this.profileFile(p, item)).file;

    const job = await this.prisma.job.findUniqueOrThrow({
      where: { id: item.job_id },
      select: { title: true, company: true, description: true, location: true },
    });
    const safe = (s: string) =>
      s
        .replace(/[^\w\- ]+/g, '')
        .trim()
        .slice(0, 60);
    const name = `Resume - ${safe(job.company)} - ${safe(job.title)}.pdf`;
    const pdf = async (sent: ResumeSent): Promise<File> => {
      const bytes = await this.storage.getObjectBuffer(sent.storage_key);
      await this.sent(item.id, sent);
      return { name, mime: 'application/pdf', data: bytes.toString('base64') };
    };
    // Made for this job and approved on the review screen: that exact file, not a new build.
    // Else the newest one already made for this job (Tailor screen or an earlier attempt): no second build.
    const select = { id: true, storage_key: true } as const;
    const mine = { job_seeker_id: p.jobSeekerId, job_id: item.job_id };
    const approved = await this.prisma.careerResume?.findFirst({
      where: { ...mine, approved: true },
      orderBy: { created_at: 'desc' },
      select,
    });
    if (approved)
      return pdf({
        kind: 'approved',
        storage_key: approved.storage_key,
        career_resume_id: approved.id,
      });
    const saved = await this.prisma.careerResume?.findFirst({
      where: mine,
      orderBy: { created_at: 'desc' },
      select,
    });
    if (saved)
      return pdf({
        kind: 'saved',
        storage_key: saved.storage_key,
        career_resume_id: saved.id,
      });
    // None yet: build it past the skill gaps (missing skills are left out; the claims gate still
    // drops anything the seeker's facts don't back) and keep it as this job's resume, like the
    // Tailor screen does. A gap used to stop the whole application here (docs/apply/01-tailored-resume-in-extension.md).
    let reason: string;
    try {
      const built = await this.resumes.forSeekerJob(
        p.jobSeekerId,
        item.job_id,
        job,
        { ignoreGaps: true },
      );
      if (built.status === 'built') {
        const row = await this.prisma.careerResume.findUniqueOrThrow({
          where: { id: built.id },
          select,
        });
        return pdf({
          kind: 'built',
          storage_key: row.storage_key,
          career_resume_id: row.id,
        });
      }
      reason = 'the resume engine asked for input';
    } catch (e) {
      reason = (e as Error).message;
    }
    // The build failed (OpenAI down, no profile facts...): the profile's resume, not a stopped application.
    this.logger.warn(
      `item ${item.id}: tailored resume not built (${reason}); the profile resume goes instead`,
    );
    const fallback = await this.profileFile(p, item);
    await this.sent(item.id, { ...fallback.sent, reason });
    return fallback.file;
  }

  private async sent(itemId: string, sent: ResumeSent) {
    await this.prisma.applyBatchItem
      .update({
        where: { id: itemId },
        data: { resume_sent: sent },
      })
      .catch(() => undefined); // the record must not stop the upload
  }

  // A search run with its own CV applies with that CV; otherwise the profile's newest.
  private async profileFile(
    p: ExtensionPrincipal,
    item: { id: string; batch_id: string; resume_choice?: string | null },
  ): Promise<{ file: File; sent: ResumeSent }> {
    const alt = await searchCvOfBatch(
      this.prisma,
      p.jobSeekerId,
      item.batch_id,
    );
    const doc = alt
      ? { name: alt.name, url: alt.name, storage_key: alt.storage_key }
      : await this.prisma.jobSeekerDocument.findFirst({
          where: {
            job_seeker_id: p.jobSeekerId,
            type: 'CV_RESUME',
            status: 'READY',
          },
          orderBy: { created_at: 'desc' },
        });
    if (!doc) throw new NotFoundException('No resume on the profile');
    const bytes = await this.storage.getObjectBuffer(doc.storage_key);
    const name = doc.name ?? basename(doc.url);
    return {
      file: {
        name,
        mime: /\.docx?$/i.test(name) ? 'application/msword' : 'application/pdf',
        data: bytes.toString('base64'),
      },
      sent: { kind: 'profile_fallback', storage_key: doc.storage_key },
    };
  }
}
