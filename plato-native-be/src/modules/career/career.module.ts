import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ResumeModule } from '../resume/resume.module';
import { DocumentsModule } from '../documents/documents.module';
import { UserModule } from '../user/user.module';
import { CareerController } from './career.controller';
import { CareerService } from './career.service';
import { CareerResumesService } from './career-resumes.service';
import { CareerVoiceService } from './career-voice.service';
import { CreditsModule } from '../credits/credits.module';
import { ApplyModule } from '../apply/apply.module';

@Module({
  imports: [
    AuthModule,
    ResumeModule,
    DocumentsModule,
    UserModule,
    CreditsModule,
    ApplyModule, // ApplyEventsBus: an approved CV tells the extension panel and the open pages
  ],
  controllers: [CareerController],
  providers: [CareerService, CareerResumesService, CareerVoiceService],
  // The one Plato AI (chat module) runs the career tools in its own conversation.
  exports: [CareerService, CareerResumesService],
})
export class CareerModule {}
