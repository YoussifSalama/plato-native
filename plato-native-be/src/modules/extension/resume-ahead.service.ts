import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ApplyEventsBus } from '../apply/apply-events.bus';
import { PrismaService } from '../prisma/prisma.service';
import type { CareerResumesService } from '../career/career-resumes.service';
import { fromOldWriter } from '../career/old-writer';
import { CAREER_RESUMES } from './resume-file.service';

const AT_ONCE = 3;

// "Plato makes one CV per job" (board 3b): the tailored CVs of a round are made as soon as the round is created, so
// each application starts with its CV ready and the seeker can look at it before it goes. A build that fails never
// stops the job: the upload tries once more and falls back to the profile's CV (resume-file.service.ts).
// ponytail: in-process, like the live events bus; a queue when there is more than one API instance.
@Injectable()
export class ResumeAheadService {
  private readonly logger = new Logger(ResumeAheadService.name);
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CAREER_RESUMES)
    private readonly resumes: Pick<CareerResumesService, 'forSeekerJob'>,
    @Optional() private readonly events?: ApplyEventsBus,
  ) {}

  /** Make what is still missing for this seeker. Safe to call on every read: one worker per seeker, and a restart picks up where it stopped. */
  kick(jobSeekerId: string): Promise<void> {
    const on = this.running.get(jobSeekerId);
    if (on) return on;
    const run = this.work(jobSeekerId)
      .catch((e) =>
        this.logger.error(`seeker ${jobSeekerId}: ${(e as Error).message}`),
      )
      .finally(() => this.running.delete(jobSeekerId));
    this.running.set(jobSeekerId, run);
    return run;
  }

  private async work(jobSeekerId: string) {
    const lane = async () => {
      for (;;) {
        const item = await this.next(jobSeekerId);
        if (!item) return;
        await this.make(item);
      }
    };
    // Nothing of this seeker is running here, so a row still marked "tailoring" was cut off by a restart.
    await this.prisma.applyBatchItem.updateMany({
      where: { job_seeker_id: jobSeekerId, resume_state: 'tailoring' },
      data: { resume_state: 'waiting' },
    });
    await Promise.all(Array.from({ length: AT_ONCE }, lane));
  }

  // The oldest waiting job, taken by one lane only.
  private async next(jobSeekerId: string) {
    for (;;) {
      const item = await this.prisma.applyBatchItem.findFirst({
        where: {
          job_seeker_id: jobSeekerId,
          state: 'PENDING',
          resume_state: 'waiting',
        },
        orderBy: { created_at: 'asc' },
      });
      if (!item) return null;
      const got = await this.prisma.applyBatchItem.updateMany({
        where: { id: item.id, resume_state: 'waiting' },
        data: { resume_state: 'tailoring' },
      });
      if (got.count === 1) return item;
    }
  }

  private async make(item: {
    id: string;
    job_id: string;
    job_seeker_id: string;
  }) {
    let state = 'failed';
    try {
      const mine = { job_seeker_id: item.job_seeker_id, job_id: item.job_id };
      // Made on an earlier try, or by the seeker on the review screen: never a second build.
      const have = await this.prisma.careerResume.findFirst({
        where: mine,
        orderBy: { created_at: 'desc' },
        select: { approved: true, edited: true, strategy: true },
      });
      if (have && !fromOldWriter(have)) state = 'ready';
      else {
        const job = await this.prisma.job.findUniqueOrThrow({
          where: { id: item.job_id },
          select: {
            title: true,
            company: true,
            description: true,
            location: true,
          },
        });
        const r = await this.resumes.forSeekerJob(
          item.job_seeker_id,
          item.job_id,
          job,
          { ignoreGaps: true },
        );
        if (r.status === 'built') state = 'ready';
      }
    } catch (e) {
      this.logger.warn(
        `item ${item.id}: CV not made ahead (${(e as Error).message})`,
      );
    }
    await this.prisma.applyBatchItem.update({
      where: { id: item.id },
      data: { resume_state: state },
    });
    this.events?.queueChanged(item.job_seeker_id, item.id, 'PENDING'); // its CV is ready: the panel may start it now
  }
}
