import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UserModule } from '../user/user.module';
import { EmailSyncService } from './email-sync.service';
import { EmailController } from './email.controller';
import { GmailAdapter } from './gmail.adapter';
import { MailboxService } from './mailbox.service';
import { OutlookAdapter } from './outlook.adapter';
import { VerificationService } from './verification.service';

// The seeker's own mailbox, read only. (MailModule is the other way round: what Plato sends.)
@Module({
  imports: [AuthModule, UserModule],
  controllers: [EmailController],
  providers: [
    GmailAdapter,
    OutlookAdapter,
    MailboxService,
    EmailSyncService,
    VerificationService,
  ],
  exports: [VerificationService],
})
export class EmailModule {}
