import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CreditsModule } from '../credits/credits.module';
import { DocumentsModule } from '../documents/documents.module';
import { ResumeProfileService } from '../resume/resume-profile.service';
import { CvTemplateController } from './cv-template.controller';
import { CvTemplateService } from './cv-template.service';

@Module({
  imports: [AuthModule, CreditsModule, DocumentsModule],
  controllers: [CvTemplateController],
  providers: [CvTemplateService, ResumeProfileService],
  exports: [CvTemplateService],
})
export class CvTemplateModule {}
