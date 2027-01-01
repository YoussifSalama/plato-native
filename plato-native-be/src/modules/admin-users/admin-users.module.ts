import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AuthModule } from '../auth/auth.module';
import { CreditsModule } from '../credits/credits.module';
import { ProfileExtractionModule } from '../profile-extraction/profile-extraction.module';
import { UserModule } from '../user/user.module';
import { CvRereadService } from './cv-reread.service';
import { HealthModule } from '../health/health.module';
import { AdminApplicationsController } from './admin-applications.controller';
import { AdminOverviewController } from './admin-overview.controller';
import {
  AdminRateLimitsController,
  AdminUsersController,
} from './admin-users.controller';
import { AdminAlertsService } from './admin-alerts.service';
import { AdminInsightsService } from './admin-insights.service';
import { AdminUsersService } from './admin-users.service';

@Module({
  imports: [
    AdminModule,
    AuthModule,
    CreditsModule,
    HealthModule,
    ProfileExtractionModule,
    UserModule,
  ],
  controllers: [
    AdminUsersController,
    AdminRateLimitsController,
    AdminOverviewController,
    AdminApplicationsController,
  ],
  providers: [
    AdminUsersService,
    AdminInsightsService,
    AdminAlertsService,
    CvRereadService,
  ],
})
export class AdminUsersModule {}
