import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { UserModule } from '../user/user.module';
import { ExtensionAuthGuard } from './extension-auth.guard';
import {
  ExtensionApiController,
  ExtensionPairingController,
  ExtensionWebController,
} from './extension.controllers';
import { ExtensionBatchService } from './batch.service';
import { CandidateService } from './candidate.service';
import { AnswersService } from './answers.service';
import { ExtensionService } from './extension.service';
import { QueueService } from './queue.service';
import { ExtensionSettingsService } from './settings';
import { OrchestratorService } from './orchestrator.service';
import {
  CAREER_RESUMES,
  DOC_STORAGE,
  ResumeFileService,
} from './resume-file.service';
import { ResumeAheadService } from './resume-ahead.service';
import { StorageService } from '../documents/storage.service';
import { ResumeModule } from '../resume/resume.module';
import { DocumentsModule } from '../documents/documents.module';
import { CareerModule } from '../career/career.module';
import { CareerResumesService } from '../career/career-resumes.service';
import { DiscoveryService } from '../discovery/discovery.service';
import { DISCOVERY_MATCHES, SearchesService } from './searches.service';
import { ApplyModule } from '../apply/apply.module';
import { V3Controller } from './v3/v3.controller';
import { V3SessionService } from './v3/v3-session.service';
import { ProofService } from './proof.service';

@Module({
  imports: [
    AuthModule,
    UserModule,
    DiscoveryModule,
    ResumeModule,
    DocumentsModule,
    ApplyModule,
    CareerModule,
  ],
  controllers: [
    V3Controller,
    ExtensionWebController,
    ExtensionPairingController,
    ExtensionApiController,
  ],
  providers: [
    ExtensionService,
    ExtensionAuthGuard,
    ExtensionBatchService,
    CandidateService,
    SearchesService,
    { provide: DISCOVERY_MATCHES, useExisting: DiscoveryService },
    OrchestratorService,
    AnswersService,
    ResumeFileService,
    ResumeAheadService,
    { provide: CAREER_RESUMES, useExisting: CareerResumesService },
    { provide: DOC_STORAGE, useExisting: StorageService },
    QueueService,
    ExtensionSettingsService,
    V3SessionService,
    ProofService,
  ],
})
export class ExtensionModule {}
