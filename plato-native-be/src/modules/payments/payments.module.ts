import { Global, Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AuthModule } from '../auth/auth.module';
import { CreditsModule } from '../credits/credits.module';
import {
  PaymentsController,
  StripeWebhookController,
} from './payments.controller';
import { PaymentsAdminController } from './payments-admin.controller';
import { PaymentsService } from './payments.service';
import { StripeApi } from './stripe-api';

// Global: credits (checkout) and auth (delete account) both need it, and it needs neither.
@Global()
@Module({ providers: [StripeApi], exports: [StripeApi] })
export class StripeModule {}

@Module({
  imports: [AdminModule, AuthModule, CreditsModule],
  controllers: [
    StripeWebhookController,
    PaymentsController,
    PaymentsAdminController,
  ],
  providers: [PaymentsService],
})
export class PaymentsModule {}
