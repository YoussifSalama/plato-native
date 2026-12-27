import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailAuthError, type VerificationResult } from './email.types';
import { MailboxService } from './mailbox.service';
import { isAccountMail, readVerification } from './verification-mail';

const MAX_BACK_MS = 15 * 60_000;
const MAX_READ = 10;

// The code or link a job site emailed, for the run that is waiting on it.
@Injectable()
export class VerificationService {
  private readonly logger = new Logger('EmailVerification');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailbox: MailboxService,
  ) {}

  /**
   * Looks in the seeker's mailbox for a verification email that belongs to the page the run is on.
   * @param pageUrl the page asking for the code; the email must come from that site (or the job's company)
   * @param since only mail received after this, 15 minutes back at most
   */
  async find(
    jobSeekerId: string,
    p: { pageUrl: string; company: string; since: Date },
  ): Promise<VerificationResult> {
    const c = await this.prisma.emailConnection.findUnique({
      where: { job_seeker_id: jobSeekerId },
    });
    if (!c || c.status !== 'active') return { status: 'not_connected' };
    const after = new Date(
      Math.max(p.since.getTime(), Date.now() - MAX_BACK_MS),
    );
    try {
      return await this.mailbox.use(c, async (adapter, token) => {
        const headers = (
          await adapter.headers(token, { after, max: 30, spam: true })
        )
          .filter((h) => h.receivedAt >= after && h.fromAddress !== c.address)
          .sort(
            (a, b) =>
              // likely ones first, so a busy inbox doesn't push them out; then the newest
              Number(isAccountMail(b.subject)) -
                Number(isAccountMail(a.subject)) ||
              b.receivedAt.getTime() - a.receivedAt.getTime(),
          );
        for (const h of headers.slice(0, MAX_READ)) {
          const found = readVerification(await adapter.read(token, h.id), p);
          if (found) return { status: 'found' as const, ...found };
        }
        return { status: 'waiting' as const };
      });
    } catch (e) {
      if (e instanceof MailAuthError) return { status: 'not_connected' };
      this.logger.warn(`lookup failed: ${(e as Error).name}`);
      return { status: 'waiting' };
    }
  }
}
