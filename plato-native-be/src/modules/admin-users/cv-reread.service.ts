import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CvAnalysisService,
  cvText,
  profileInputOf,
} from '../profile-extraction/cv-analysis.service';
import { JobSeekerProfileService } from '../user/job-seeker-profile.service';

// Admin, Users page: read every seeker's last CV again with today's reader (after a reading fix), so their CV facts
// and match % catch up. The same read as Profile -> Your CV: one model call per CV, 3 at a time, in the background.
// ponytail: progress lives in memory (one API process); a restart stops a run and the next run starts over.
export interface RereadStatus {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  started_at: string | null;
  finished_at: string | null;
}

const AT_ONCE = 3;

@Injectable()
export class CvRereadService {
  private readonly log = new Logger(CvRereadService.name);
  private state: RereadStatus = {
    running: false,
    total: 0,
    done: 0,
    failed: 0,
    started_at: null,
    finished_at: null,
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly cv: CvAnalysisService,
    private readonly profiles: JobSeekerProfileService,
  ) {}

  status(): RereadStatus {
    return this.state;
  }

  /** Starts a run (one at a time) over each seeker's last read CV. */
  async start(): Promise<RereadStatus> {
    if (this.state.running) return this.state;
    const versions = await this.prisma.jobSeekerDocumentVersion.findMany({
      where: { analyzed_at: { not: null } },
      orderBy: { analyzed_at: 'desc' },
      select: { id: true, job_seeker_id: true },
    });
    const last = new Map<string, string>();
    for (const v of versions)
      if (!last.has(v.job_seeker_id)) last.set(v.job_seeker_id, v.id);
    this.state = {
      running: true,
      total: last.size,
      done: 0,
      failed: 0,
      started_at: new Date().toISOString(),
      finished_at: null,
    };
    void this.run([...last]);
    return this.state;
  }

  private async run(list: [string, string][]) {
    const worker = async () => {
      for (let item = list.shift(); item; item = list.shift())
        await this.one(...item);
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    this.state = {
      ...this.state,
      running: false,
      finished_at: new Date().toISOString(),
    };
  }

  private async one(jobSeekerId: string, versionId: string) {
    try {
      const docs = await this.prisma.jobSeekerDocument.findMany({
        where: { document_version_id: versionId, status: 'READY' },
        orderBy: { created_at: 'asc' },
      });
      if (!docs.some((d) => d.type === 'CV_RESUME'))
        throw new Error('no ready CV');
      const analysis = await this.cv.analyze(cvText(docs));
      await this.profiles.replaceProfile(jobSeekerId, profileInputOf(analysis));
      this.state.done++;
    } catch (e) {
      this.state.failed++;
      this.log.warn(`CV re-read ${jobSeekerId}: ${String(e).slice(0, 200)}`);
    }
  }
}
