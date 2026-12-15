import {
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JobSeekerService } from '../user/job-seeker.service';
import { JobSeekerDocumentService } from '../user/job-seeker-document.service';
import { JobSeekerDocumentVersionService } from '../user/job-seeker-document-version.service';
import { JobSeekerProfileService } from '../user/job-seeker-profile.service';
import { CvAnalysisService, profileInputOf } from './cv-analysis.service';

// The CV's facts: Plato reads them (analyze) and the screens show them (GET). There is no hand edit: a
// new CV is how a seeker changes them (Profile → Your CV).
@Controller('job-seeker/profile')
@UseGuards(JwtAuthGuard)
export class ProfileExtractionController {
  constructor(
    private readonly jobSeekerService: JobSeekerService,
    private readonly documentService: JobSeekerDocumentService,
    private readonly versionService: JobSeekerDocumentVersionService,
    private readonly profileService: JobSeekerProfileService,
    private readonly cvAnalysis: CvAnalysisService,
  ) {}

  private async requireJobSeekerId(userId: string) {
    const jobSeeker = await this.jobSeekerService.getByUserId(userId);
    if (!jobSeeker) throw new NotFoundException('Job seeker profile not found');
    return jobSeeker.id;
  }

  @Post('analyze')
  async analyze(@Req() req: AuthenticatedRequest) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);

    const version = await this.versionService.getCurrent(jobSeekerId);
    if (!version) throw new ConflictException('Upload a CV before analyzing');

    const documents = await this.documentService.listByVersion(version.id);
    const hasReadyCv = documents.some(
      (d) => d.type === 'CV_RESUME' && d.status === 'READY',
    );
    if (!hasReadyCv) {
      throw new ConflictException(
        'A successfully processed CV is required before analyzing',
      );
    }

    // Optional documents that failed extraction are excluded, not blocking.
    const readyDocs = documents.filter((d) => d.status === 'READY');
    const combinedText = readyDocs
      .map((d) => `# ${d.type}: ${d.name ?? 'document'}\n${d.extracted_text}`)
      .join('\n\n');

    const analysis = await this.cvAnalysis.analyze(combinedText);
    await this.profileService.replaceProfile(
      jobSeekerId,
      profileInputOf(analysis),
    );
    const { evaluation } = analysis;

    // A version is a document batch, not an analysis run — mark it consumed,
    // don't bump the counter. The next upload lazily starts a new batch.
    await this.versionService.markAnalyzed(version.id);

    const profile = await this.profileService.getFullProfile(jobSeekerId);
    return { profile, evaluation };
  }

  @Get()
  async getProfile(@Req() req: AuthenticatedRequest) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);
    return this.profileService.getFullProfile(jobSeekerId);
  }
}
