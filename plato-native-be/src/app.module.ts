import { Module } from '@nestjs/common';
import { SentryModule } from '@sentry/nestjs/setup';
import { validateEnv } from './config/env/validate-env';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { UsageContextInterceptor } from './modules/usage/usage';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import envConfig from './config/env/env.config';
import { PrismaModule } from './modules/prisma/prisma.module';
import { SemanticModule } from './modules/semantic/semantic.module';
import { OccupationModule } from './modules/occupation/occupation.module';
import { UserModule } from './modules/user/user.module';
import { AuthModule } from './modules/auth/auth.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { ProfileExtractionModule } from './modules/profile-extraction/profile-extraction.module';
import { ChatModule } from './modules/chat/chat.module';
import { CareerModule } from './modules/career/career.module';
import { ResumeV2Module } from './modules/resume-v2/resume-v2.module';
import { CvTemplateModule } from './modules/cv-template/cv-template.module';
import { InterviewModule } from './modules/interview/interview.module';
import { SkillsModule } from './modules/skills/skills.module';
import { PreferencesModule } from './modules/preferences/preferences.module';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { ApplyModule } from './modules/apply/apply.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { UsageModule } from './modules/usage/usage.module';
import { PlatformsModule } from './modules/platforms/platforms.module';
import { CostsModule } from './modules/costs/costs.module';
import { ExtensionModule } from './modules/extension/extension.module';
import { CreditsModule } from './modules/credits/credits.module';
import {
  PaymentsModule,
  StripeModule,
} from './modules/payments/payments.module';
import { MailModule } from './modules/mail/mail.module';
import { EmailModule } from './modules/email/email.module';
import { InsightsModule } from './modules/insights/insights.module';
import { QuizzesModule } from './modules/quizzes/quizzes.module';
import { GuestModule } from './modules/guest/guest.module';
import { AdminModule } from './modules/admin/admin.module';
import { AdminUsersModule } from './modules/admin-users/admin-users.module';
import { ErrorLogModule } from './modules/error-log/error-log.module';
import { IngestModule } from './modules/ingest/ingest.module';
import { JobListModule } from './modules/job-list/job-list.module';
import { HealthModule } from './modules/health/health.module';
import { RemindersModule } from './modules/reminders/reminders.module';
import { BackupModule } from './modules/backup/backup.module';
import { HomeModule } from './modules/home/home.module';
import {
  ErrorLogFilter,
  ErrorLogStamp,
} from './modules/error-log/error-log.service';
import { RateLimitStoreService } from './modules/extension/rate-limit-store.service';

@Module({
  imports: [
    SentryModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      load: [envConfig],
      // Stop at boot, with every missing or malformed setting named.
      validate: validateEnv,
    }),
    PrismaModule,
    SemanticModule,
    OccupationModule,
    UserModule,
    AuthModule,
    DocumentsModule,
    ProfileExtractionModule,
    ChatModule,
    CareerModule,
    ResumeV2Module,
    CvTemplateModule,
    InterviewModule,
    SkillsModule,
    PreferencesModule,
    DiscoveryModule,
    ApplyModule,
    NotificationsModule,
    UsageModule,
    PlatformsModule,
    CostsModule,
    ExtensionModule,
    CreditsModule,
    StripeModule,
    PaymentsModule,
    MailModule,
    EmailModule,
    InsightsModule,
    QuizzesModule,
    GuestModule,
    AdminModule,
    AdminUsersModule,
    ErrorLogModule,
    IngestModule,
    JobListModule,
    HomeModule,
    HealthModule,
    RemindersModule,
    BackupModule,
  ],
  controllers: [AppController],
  providers: [
    RateLimitStoreService,
    AppService,
    { provide: APP_INTERCEPTOR, useClass: UsageContextInterceptor },
    // Sentry's filter (reports unexpected errors when SENTRY_DSN is set, then answers as Nest
    // normally does), extended to note the exception on the request for the error log.
    { provide: APP_FILTER, useClass: ErrorLogFilter },
    // Allows everything; remembers the controller so a failed request is logged under its module.
    { provide: APP_GUARD, useClass: ErrorLogStamp },
  ],
})
export class AppModule {}
