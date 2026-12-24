import { randomUUID } from 'crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApplyEventsBus } from '../apply/apply-events.bus';
import { StorageService } from '../documents/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { fromOldWriter } from './old-writer';
import { ResumeEngine } from '../resume/resume-engine.service';
import { applyEdits, DocEdits } from '../resume/resume-edit';
import { ResumeDoc, ResumeStrategy } from '../resume/resume.types';
import { ResumeProfileService } from '../resume/resume-profile.service';
import {
  scoreMatch,
  scoreProfile,
  sendDecision,
  THRESHOLDS,
} from '../resume/resume-score';
import { resolveCountry } from '../discovery/countries';
import { buildAts, type AtsReport } from '../resume/resume-ats';
import { resumeChanges } from './resume-changes';
import type { ResumeCard } from './career.service';

// Review, edit and approve the resumes built in the Career chat. An edit never
// overwrites: it becomes the next version of the same target role.
@Injectable()
export class CareerResumesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly engine: ResumeEngine,
    private readonly profiles: ResumeProfileService,
    @Optional() private readonly events?: ApplyEventsBus,
  ) {}

  private async owned(userId: string, id: string) {
    const row = await this.prisma.careerResume.findFirst({
      where: { id, job_seeker: { user_id: userId } },
    });
    if (!row) throw new NotFoundException('Resume not found');
    return row;
  }

  private card(
    row: {
      id: string;
      title: string;
      version: number;
      approved: boolean;
      edited: boolean;
    },
    size: number,
    template: string,
  ): ResumeCard {
    return {
      type: 'resume',
      resumeId: row.id,
      title: row.title,
      why: [],
      size,
      template,
      version: row.version,
      approved: row.approved,
      edited: row.edited,
    };
  }

  // Each resume with how many parts differ from the master (profile): "4 changes from master".
  async list(userId: string) {
    const rows = await this.prisma.careerResume.findMany({
      where: { job_seeker: { user_id: userId } },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        job_seeker_id: true,
        title: true,
        target_role: true,
        version: true,
        approved: true,
        edited: true,
        job_id: true,
        created_at: true,
        doc: true,
        strategy: true,
      },
    });
    const profile = rows.length
      ? await this.profiles.load(rows[0].job_seeker_id).catch(() => null)
      : null;
    return rows.map((row) => {
      const { doc, strategy, ...rest } = row;
      const r = { ...rest, job_seeker_id: undefined };
      const d = doc as unknown as ResumeDoc | null;
      const ats = (strategy as { ats?: AtsReport | null } | null)?.ats ?? null;
      let changes: number | null = null;
      try {
        changes = profile && d ? resumeChanges(profile, d, ats).length : null;
      } catch {
        changes = null;
      }
      return { ...r, changes };
    });
  }

  // The editable document, for the review screen.
  async get(userId: string, id: string) {
    const row = await this.owned(userId, id);
    if (!row.doc)
      throw new BadRequestException(
        'This resume was built before editing existed. Ask Plato to build it again.',
      );
    return {
      id: row.id,
      title: row.title,
      version: row.version,
      approved: row.approved,
      edited: row.edited,
      doc: row.doc as unknown as ResumeDoc,
    };
  }

  // Save the seeker's wording as a new version and redraw the PDF.
  async edit(userId: string, id: string, edits: DocEdits) {
    const row = await this.owned(userId, id);
    if (!row.doc) throw new BadRequestException('Nothing to edit here.');
    const strategy = row.strategy as unknown as ResumeStrategy;
    const doc = applyEdits(row.doc as unknown as ResumeDoc, edits);
    const { pdf, checks } = await this.engine.render(doc, strategy);
    const key = `career-resumes/${row.job_seeker_id}/${randomUUID()}.pdf`;
    await this.storage.putBuffer(key, pdf, 'application/pdf');
    const last = await this.prisma.careerResume.aggregate({
      where: { job_seeker_id: row.job_seeker_id, target_role: row.target_role },
      _max: { version: true },
    });
    // A CV made for a job stays that job's CV, and an approved one stays approved: the wording is the seeker's own.
    if (row.job_id && row.approved)
      await this.prisma.careerResume.updateMany({
        where: { job_seeker_id: row.job_seeker_id, job_id: row.job_id },
        data: { approved: false },
      });
    const saved = await this.prisma.careerResume.create({
      data: {
        job_seeker_id: row.job_seeker_id,
        ...(row.job_id && { job_id: row.job_id, approved: row.approved }),
        thread_id: row.thread_id,
        title: row.title,
        target_role: row.target_role,
        storage_key: key,
        strategy: {
          ...strategy,
          checks,
        } as unknown as Prisma.InputJsonValue,
        doc: doc as unknown as Prisma.InputJsonValue,
        job_description: row.job_description,
        version: (last._max.version ?? 0) + 1,
        parent_id: row.id,
        edited: true,
      },
    });
    return { card: this.card(saved, pdf.length, strategy.template), checks };
  }

  // A fresh wording for one part, nothing saved: the seeker decides to keep it.
  async suggest(
    userId: string,
    id: string,
    req: {
      section: 'summary' | 'experience' | 'project';
      index?: number;
      note?: string;
    },
  ) {
    const row = await this.owned(userId, id);
    const doc = await this.engine.suggest({
      jobSeekerId: row.job_seeker_id,
      targetRole: row.target_role,
      jobDescription: row.job_description,
      strategy: row.strategy as unknown as ResumeStrategy,
      note: req.note ?? 'Write it differently, same facts.',
    });
    if (req.section === 'summary') return { summary: doc.summary };
    const list = req.section === 'experience' ? doc.experiences : doc.projects;
    const item = list[req.index ?? -1];
    if (!item) throw new BadRequestException('No such entry.');
    return { bullets: item.bullets };
  }

  // One approved version per target role: the one applications should use.
  async approve(userId: string, id: string) {
    const row = await this.owned(userId, id);
    await this.prisma.$transaction([
      // One approved resume per job when it was made for a job, else one per role
      // (among the role resumes only, so approving one never unapproves a job's).
      this.prisma.careerResume.updateMany({
        where: row.job_id
          ? { job_seeker_id: row.job_seeker_id, job_id: row.job_id }
          : {
              job_seeker_id: row.job_seeker_id,
              target_role: row.target_role,
              OR: [{ job_id: null }, { job_id: { isSet: false } }],
            },
        data: { approved: false },
      }),
      this.prisma.careerResume.update({
        where: { id },
        data: { approved: true },
      }),
    ]);
    // A job's CV approved: its queued application may start now; the extension panel and the open pages hear it.
    if (row.job_id) this.events?.queueChanged(row.job_seeker_id);
    return { id, approved: true };
  }

  // Jobs → Tailor & apply (owner screen 07): the resume for one job, built once and
  // kept, so applying to that job later uploads this exact file. `auto` mode never
  // asks; skill gaps come back to the review screen to answer.
  async forJob(
    userId: string,
    jobId: string,
    opts: {
      confirmedSkills?: string[];
      ignoreGaps?: boolean;
      rebuild?: boolean;
    },
  ) {
    const seeker = await this.prisma.jobSeeker.findFirst({
      where: { user_id: userId },
      select: { id: true },
    });
    if (!seeker) throw new NotFoundException('Job seeker profile not found');
    // Only a job Plato found for this seeker.
    const match = await this.prisma.jobSeekerJobMatch.findFirst({
      where: { job_seeker_id: seeker.id, job_id: jobId },
      select: {
        job: {
          select: {
            title: true,
            company: true,
            description: true,
            location: true,
          },
        },
      },
    });
    if (!match) throw new NotFoundException('Job not found');
    return this.forSeekerJob(seeker.id, jobId, match.job, opts);
  }

  /**
   * forJob for a seeker already known, with the job already read: also the extension's
   * "tailored" upload (extension/resume-file.service.ts), so a resume it builds is saved
   * as this job's resume like one made on the Tailor screen.
   */
  async forSeekerJob(
    seekerId: string,
    jobId: string,
    job: {
      title: string;
      company: string;
      description: string | null;
      location: string | null;
    },
    opts: {
      confirmedSkills?: string[];
      ignoreGaps?: boolean;
      rebuild?: boolean;
    },
  ) {
    const seeker = { id: seekerId };
    const existing = await this.prisma.careerResume.findFirst({
      where: { job_seeker_id: seeker.id, job_id: jobId },
      orderBy: { created_at: 'desc' },
    });
    if (
      existing &&
      !fromOldWriter(existing) &&
      !opts.rebuild &&
      !opts.confirmedSkills?.length &&
      !opts.ignoreGaps
    )
      return this.jobView(seeker.id, existing, job);

    const result = await this.engine.build({
      jobSeekerId: seeker.id,
      mode: 'auto',
      targetRole: job.title,
      jobDescription: job.description,
      job: { id: jobId, company: job.company },
      jobCountry: job.location ? resolveCountry(job.location) : null,
      confirmedSkills: opts.confirmedSkills,
      ignoreGaps: opts.ignoreGaps,
    });
    if (result.status === 'needs_input')
      return {
        status: 'gaps' as const,
        job_id: jobId,
        job: { title: job.title, company: job.company },
        gaps: result.kind === 'skill_gaps' ? result.gaps : [],
      };

    const key = `career-resumes/${seeker.id}/${randomUUID()}.pdf`;
    await this.storage.putBuffer(key, result.pdf, 'application/pdf');
    const row = await this.prisma.careerResume.create({
      data: {
        job_seeker_id: seeker.id,
        job_id: jobId,
        title: `${job.title} · ${job.company}`,
        target_role: job.title,
        storage_key: key,
        doc: result.doc as unknown as Prisma.InputJsonValue,
        job_description: job.description?.slice(0, 8000) ?? null,
        version: (existing?.version ?? 0) + 1,
        parent_id: existing?.id ?? null,
        strategy: {
          ...result.strategy,
          checks: result.checks,
          ats: result.ats,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    return this.jobView(seeker.id, row, job);
  }

  private async jobView(
    jobSeekerId: string,
    row: {
      id: string;
      job_id: string | null;
      title: string;
      approved: boolean;
      version: number;
      doc: Prisma.JsonValue;
      strategy: Prisma.JsonValue;
    },
    job: { title: string; company: string },
  ) {
    const profile = await this.profiles.load(jobSeekerId);
    const doc = row.doc as unknown as ResumeDoc | null;
    const ats =
      (row.strategy as { ats?: AtsReport | null } | null)?.ats ?? null;
    return {
      status: 'built' as const,
      id: row.id,
      job_id: row.job_id,
      job: { title: job.title, company: job.company },
      title: row.title,
      approved: row.approved,
      version: row.version,
      changes: doc ? resumeChanges(profile, doc, ats) : [],
      // How well this resume fits the job, and whether Plato may send it unasked.
      score: doc && ats ? this.matchFor(profile, doc, ats, job.title) : null,
      // The seeker's own CV and this one, both measured the same way on this job's words ("Match 76% to 91%").
      match: doc && ats ? this.beforeAfter(profile, doc, ats, job.title) : null,
    };
  }

  private beforeAfter(
    profile: Awaited<ReturnType<ResumeProfileService['load']>>,
    doc: ResumeDoc,
    ats: AtsReport,
    jobTitle: string,
  ) {
    const keywords = [...(ats.matched ?? []), ...(ats.missing ?? [])];
    // A report stored before the headline was kept has none.
    const headline = ats.headline ?? {
      text: doc.headline,
      jobTitle: null,
      aligned: false,
      note: '',
    };
    const own: ResumeDoc = {
      ...doc,
      headline: profile.headline,
      summary: profile.summary,
      skills: profile.skills,
      learning: [],
      experiences: profile.experiences.map((e) => ({
        title: e.title,
        company: e.company,
        start: e.start,
        end: e.end,
        bullets: [e.description ?? '', e.technologies.join(', ')].filter(
          Boolean,
        ),
      })),
      projects: profile.projects.map((p) => ({
        name: p.name,
        role: p.role,
        url: p.url,
        bullets: [p.description, p.technologies.join(', ')].filter(Boolean),
      })),
    };
    const measure = (d: ResumeDoc, headline: AtsReport['headline']) => {
      const report = buildAts(d, headline, {
        required: [],
        preferred: [],
        keywords,
      })!;
      return this.matchFor(profile, d, report, jobTitle).score;
    };
    return {
      before: measure(own, {
        ...headline,
        text: profile.headline,
        aligned: false,
      }),
      after: measure(doc, headline),
    };
  }

  private matchFor(
    profile: Awaited<ReturnType<ResumeProfileService['load']>>,
    doc: ResumeDoc,
    ats: AtsReport,
    jobTitle: string,
  ) {
    const s = scoreMatch(
      doc,
      ats,
      { title: jobTitle },
      scoreProfile(profile).score,
    );
    return { ...s, decision: sendDecision(s.score) };
  }

  /** The master resume's quality score (no job), from the saved profile. */
  async masterScore(userId: string) {
    const seeker = await this.prisma.jobSeeker.findFirst({
      where: { user_id: userId },
      select: { id: true },
    });
    if (!seeker) throw new NotFoundException('Job seeker profile not found');
    const s = scoreProfile(await this.profiles.load(seeker.id));
    return {
      ...s,
      warn: s.score < THRESHOLDS.masterWarn,
      thresholds: THRESHOLDS,
    };
  }
}
