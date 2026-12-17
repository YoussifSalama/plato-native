import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { CreditsModule } from '../../credits/credits.module';
import { CoverLetterController } from './cover-letter.controller';

// resume-v2 Cover Letter Engine (Agent B). The orchestrator wires it into the app.
@Module({
  imports: [AuthModule, CreditsModule],
  controllers: [CoverLetterController],
})
export class ResumeV2CoverLetterModule {}
