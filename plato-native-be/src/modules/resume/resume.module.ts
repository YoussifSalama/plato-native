import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ResumeV2Module } from '../resume-v2/resume-v2.module';
import { ResumeEngine } from './resume-engine.service';
import { ResumeProfileController } from './resume-profile.controller';
import { ResumeProfileService } from './resume-profile.service';

// The apply flow's CV engine; the general one here is its fallback.
@Module({
  imports: [AuthModule, ResumeV2Module],
  controllers: [ResumeProfileController],
  providers: [ResumeProfileService, ResumeEngine],
  exports: [ResumeProfileService, ResumeEngine],
})
export class ResumeModule {}
