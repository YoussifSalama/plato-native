import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { CreditsModule } from '../../credits/credits.module';
import { ResumeV2CvController } from './cv.controller';

// resume-v2/cv: the CV Tailoring Engine (AGENT A). Wired into ResumeV2Module by the orchestrator.
@Module({
  imports: [AuthModule, CreditsModule],
  controllers: [ResumeV2CvController],
})
export class ResumeV2CvModule {}
