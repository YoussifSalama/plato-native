import { Module } from '@nestjs/common';
import { UserModule } from '../user/user.module';
import { AuthModule } from '../auth/auth.module';
import { ApplyModule } from '../apply/apply.module';
import { AdminModule } from '../admin/admin.module';
import { DiscoveryController } from './discovery.controller';
import { MatchingAdminController } from './matching-admin.controller';
import { DiscoveryService } from './discovery.service';
import { OpenFeedsAdapter } from './adapters/open-feeds.adapter';
import { JobFreshnessService } from './job-freshness.service';
import { MatchingService } from './matching.service';
import { RunProgressBus } from './run-progress.bus';
import { LocalIndexAdapter } from './adapters/local-index.adapter';
import { PublicBoardsAdapter } from './adapters/public-boards.adapter';
import { CreditsModule } from '../credits/credits.module';
import { DocumentsModule } from '../documents/documents.module';
import { ProfileExtractionModule } from '../profile-extraction/profile-extraction.module';
import { SearchCvService } from './search-cv.service';

@Module({
  imports: [
    UserModule,
    AuthModule,
    ApplyModule,
    CreditsModule,
    DocumentsModule,
    ProfileExtractionModule,
    AdminModule,
  ],
  controllers: [DiscoveryController, MatchingAdminController],
  providers: [
    DiscoveryService,
    OpenFeedsAdapter,
    JobFreshnessService,
    MatchingService,
    RunProgressBus,
    LocalIndexAdapter,
    PublicBoardsAdapter,
    SearchCvService,
  ],
  exports: [
    DiscoveryService,
    OpenFeedsAdapter,
    PublicBoardsAdapter,
    MatchingService,
    LocalIndexAdapter,
    JobFreshnessService,
  ],
})
export class DiscoveryModule {}
