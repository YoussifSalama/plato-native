import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CreditsModule } from '../credits/credits.module';
import { DocumentsModule } from '../documents/documents.module';
import { ResumeProfileService } from '../resume/resume-profile.service';
import { ResumeV2CoverLetterModule } from './cover-letter/cover-letter.module';
import { ResumeV2CvModule } from './cv/cv.module';
import { ResumeV2Controller } from './resume-v2.controller';
import { ResumeV2Service } from './resume-v2.service';

// resume-v2: a shared layer (Truth Extractor, JD Analyzer) and engines called on need (cv/, cover-letter/).
@Module({
  imports: [
    AuthModule,
    CreditsModule,
    DocumentsModule,
    ResumeV2CvModule,
    ResumeV2CoverLetterModule,
  ],
  controllers: [ResumeV2Controller],
  providers: [ResumeV2Service, ResumeProfileService],
  exports: [ResumeV2Service],
})
export class ResumeV2Module {}
