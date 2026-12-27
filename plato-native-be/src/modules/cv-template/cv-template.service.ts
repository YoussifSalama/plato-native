import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PDFParse } from 'pdf-parse';
import { StorageService } from '../documents/storage.service';
import { TextExtractionService } from '../documents/text-extraction.service';
import { PrismaService } from '../prisma/prisma.service';
import { htmlPdf } from '../resume/resume-render';
import { ResumeProfileService } from '../resume/resume-profile.service';
import type { ResumeProfile } from '../resume/resume.types';
import { IEnvParams } from '../../types/config/env.types';
import { buildCv, Cv, fileName, JobPost, Seeker, toHtml } from './cv-template';

const key = (seekerId: string, jobId: string) =>
  `cv-template/${seekerId}/${jobId}.pdf`;

/** The seeker's data as the engine reads it: header facts apart, and every fact as one text. */
export function seekerOf(p: ResumeProfile, cvText: string): Seeker {
  const parts = p.location.split(',').map((x) => x.trim());
  const phone =
    p.phone?.split(/[,;/]|\bor\b/)[0].trim() ||
    /\+?\d[\d\s-]{8,}\d/.exec(cvText)?.[0] ||
    null;
  // Every link of the original resume and the profile, with its full address, each once.
  const found = [
    p.links.linkedin,
    p.links.github,
    p.links.portfolio,
    ...[
      ...cvText.matchAll(
        /\b(?:https?:\/\/|www\.)[^\s|,;)<>]+|\b(?:[a-z]{2,3}\.)?(?:linkedin\.com|github\.com|gitlab\.com|behance\.net|dribbble\.com|medium\.com)\/[^\s|,;)<>]+/gi,
      ),
    ].map((m) => m[0]),
  ]
    .filter((u): u is string => !!u && !u.includes('@'))
    .map((u) => u.replace(/[.)]+$/, ''))
    .map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`));
  const keyOf = (u: string) =>
    u
      .toLowerCase()
      .replace(/^https?:\/\/(www\.)?/, '')
      .replace(/\/+$/, '');
  const links = found.filter(
    (u, i) => found.findIndex((x) => keyOf(x) === keyOf(u)) === i,
  );
  const profile = {
    summary: p.summary,
    headline: p.headline,
    skills: p.skills,
    experiences: p.experiences,
    educations: p.educations,
    languages: p.languages,
    certifications: p.certifications,
    // without their ids: an id's digits would pass for numbers in the seeker's data
    projects: p.projects.map((x) => ({ ...x, id: undefined })),
    achievements: p.achievements.map((x) => ({ ...x, id: undefined })),
    skill_proof: p.skillEvidence.map((e) => `${e.skill}: ${e.proof}`),
  };
  return {
    name: p.fullName,
    email: p.email || null,
    phone,
    city: parts[0] || null,
    country: parts.length > 1 ? parts[parts.length - 1] : null,
    links,
    skills: p.skills,
    jobs: p.experiences.map((e) => ({
      title: e.title,
      company: e.company,
      start: e.start,
      end: e.end,
      description: e.description,
    })),
    projects: p.projects,
    educations: p.educations,
    certifications: p.certifications,
    languages: p.languages,
    original: cvText,
    // JSON writes a newline as the two characters \n; a space keeps two lines' words apart.
    source: `CV TEXT:\n${cvText}\n\nPROFILE:\n${JSON.stringify(profile).replace(/\\n/g, ' ')}`,
  };
}

async function readPdf(pdf: Buffer) {
  const parser = new PDFParse({ data: pdf });
  try {
    const r = await parser.getText();
    return {
      pages: r.pages.length,
      text: r.pages.map((x) => x.text).join('\n'),
    };
  } finally {
    await parser.destroy();
  }
}

@Injectable()
export class CvTemplateService {
  private readonly channel: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly text: TextExtractionService,
    private readonly profiles: ResumeProfileService,
    config: ConfigService,
  ) {
    this.channel = config.get<IEnvParams>('env')!.applyBrowserChannel;
  }

  private async seekerId(userId: string) {
    const s = await this.prisma.jobSeeker.findFirst({
      where: { user_id: userId },
      select: { id: true },
    });
    if (!s) throw new NotFoundException('Job seeker profile not found');
    return s.id;
  }

  // The newest uploaded CV's text ('' when there is none: the profile alone is the data).
  private async cvText(seekerId: string): Promise<string> {
    const doc = await this.prisma.jobSeekerDocument.findFirst({
      where: { job_seeker_id: seekerId, type: 'CV_RESUME' },
      orderBy: { created_at: 'desc' },
      select: { name: true, extracted_text: true, storage_key: true },
    });
    if (!doc) return '';
    return (
      doc.extracted_text ??
      (await this.text
        .extract(
          await this.storage.getObjectBuffer(doc.storage_key),
          /\.docx?$/i.test(doc.name ?? '')
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'application/pdf',
        )
        .catch(() => ''))
    );
  }

  /** Writes the CV for one job, keeps its PDF, and returns the Markdown, the JSON and the checks. */
  async generate(userId: string, jobId: string) {
    const seekerId = await this.seekerId(userId);
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      select: {
        title: true,
        company: true,
        description: true,
        location: true,
        work_arrangement: true,
      },
    });
    if (!job?.description) throw new NotFoundException('Job not found');
    const { run, pdf } = await this.cvFor(seekerId, {
      title: job.title,
      company: job.company,
      description: job.description,
      location: job.location,
      work_type: job.work_arrangement,
    });
    await this.storage.putBuffer(key(seekerId, jobId), pdf, 'application/pdf');
    return run;
  }

  /** The CV for one posting, and the PDF it measured (the resume engine uses it when RESUME_ENGINE=template). */
  async cvFor(seekerId: string, job: JobPost) {
    const [profile, cvText] = await Promise.all([
      this.profiles.load(seekerId),
      this.cvText(seekerId),
    ]);
    let pdf: Buffer = Buffer.alloc(0);
    const measure = async (cv: Cv, max: number) => {
      pdf = await htmlPdf(toHtml(cv), this.channel);
      let read = await readPdf(pdf);
      if (read.pages > max) {
        // a little smaller type and margins before the page check fails
        pdf = await htmlPdf(toHtml(cv, true), this.channel, '11mm');
        read = await readPdf(pdf);
      }
      return read;
    };
    const run = await buildCv(job, seekerOf(profile, cvText), measure).catch(
      (e: Error) => {
        throw new ServiceUnavailableException(
          `The CV could not be written: ${e.message}`,
        );
      },
    );
    return { run, pdf };
  }

  /** The PDF the last generate made for this job. */
  async pdf(userId: string, jobId: string) {
    const seekerId = await this.seekerId(userId);
    const bytes = await this.storage
      .getObjectBuffer(key(seekerId, jobId))
      .catch(() => {
        throw new NotFoundException('No CV made for this job yet');
      });
    const profile = await this.profiles.load(seekerId);
    return { bytes, name: fileName({ name: profile.fullName }) };
  }
}
