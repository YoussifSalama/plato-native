import { Module } from '@nestjs/common';
import { CvTemplateModule } from '../cv-template/cv-template.module';
import { CvTemplate2Module } from '../cv-template2/cv-template2.module';
import { AuthModule } from '../auth/auth.module';
import { ResumeV2Module } from '../resume-v2/resume-v2.module';
import { ResumeEngine } from './resume-engine.service';
import { ResumeProfileController } from './resume-profile.controller';
import { ResumeProfileService } from './resume-profile.service';

// Every CV Plato writes: the resume-v2 engine, drawn by the shared document and PDF.
@Module({
  imports: [AuthModule, ResumeV2Module, CvTemplateModule, CvTemplate2Module],
  controllers: [ResumeProfileController],
  providers: [ResumeProfileService, ResumeEngine],
  exports: [ResumeProfileService, ResumeEngine],
})
export class ResumeModule {}
