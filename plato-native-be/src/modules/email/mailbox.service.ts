import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { EmailConnection } from '@prisma/client';
import { NoticesService } from '../notifications/notices.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  MailAuthError,
  type EmailProvider,
  type EmailStatus,
  type MailAdapter,
} from './email.types';
import { GmailAdapter } from './gmail.adapter';
import { MailHttpError, MailScopeError } from './mail-http';
import { newState, readState } from './oauth-state';
import { OutlookAdapter } from './outlook.adapter';
import { decryptToken, encryptToken } from './token-crypto';

const DAY = 86_400_000;
const LOOK_BACK_DAYS = 30;

const redirectUri = () =>
  `${(process.env.FRONTEND_URL ?? 'http://localhost:3001').replace(/\/$/, '')}/integrations/email/callback`;

// The connection itself: connect, disconnect, and a working access token for whoever reads the mailbox.
@Injectable()
export class MailboxService {
  private readonly logger = new Logger('Mailbox');
  private readonly adapters: MailAdapter[];

  constructor(
    private readonly prisma: PrismaService,
    gmail: GmailAdapter,
    outlook: OutlookAdapter,
    @Optional() private readonly notices?: NoticesService,
  ) {
    this.adapters = [gmail, outlook];
  }

  available(): EmailProvider[] {
    return this.adapters.filter((a) => a.ready()).map((a) => a.provider);
  }

  private adapter(provider: string): MailAdapter {
    const a = this.adapters.find((x) => x.provider === provider);
    if (!a?.ready())
      throw new ServiceUnavailableException(
        'Connecting this mailbox is not available yet',
      );
    return a;
  }

  async status(jobSeekerId: string): Promise<EmailStatus> {
    const c = await this.prisma.emailConnection.findUnique({
      where: { job_seeker_id: jobSeekerId },
    });
    return {
      available: this.available(),
      connection: c && {
        provider: c.provider as EmailProvider,
        address: c.address,
        status: c.status === 'active' ? 'active' : 'reconnect',
        lastSyncAt: c.last_sync_at?.toISOString() ?? null,
      },
    };
  }

  start(jobSeekerId: string, provider: EmailProvider) {
    const adapter = this.adapter(provider);
    return {
      url: adapter.authUrl({
        ...newState(jobSeekerId, provider),
        redirectUri: redirectUri(),
      }),
    };
  }

  async finish(jobSeekerId: string, code: string, state: string) {
    if (!this.available().length) this.adapter('none');
    const st = readState(state, jobSeekerId);
    if (!st)
      throw new BadRequestException(
        'This sign-in expired or belongs to another account. Connect your email again.',
      );
    const adapter = this.adapter(st.provider);
    try {
      const t = await adapter.exchange({
        code,
        verifier: st.verifier,
        redirectUri: redirectUri(),
      });
      if (!t.refreshToken) throw new MailAuthError();
      const address = await adapter.address(t.accessToken);
      const before = await this.prisma.emailConnection.findUnique({
        where: { job_seeker_id: jobSeekerId },
      });
      const data = {
        provider: st.provider,
        address,
        refresh_token: encryptToken(t.refreshToken),
        access_token: encryptToken(t.accessToken),
        access_expires_at: t.expiresAt,
        status: 'active',
        synced_to: await this.lookBack(jobSeekerId),
        last_sync_at: null,
      };
      await this.prisma.emailConnection.upsert({
        where: { job_seeker_id: jobSeekerId },
        create: { job_seeker_id: jobSeekerId, ...data },
        update: data,
      });
      // The same mailbox again keeps its grant: ending the old one at Google would end the new one too.
      if (
        before &&
        (before.provider !== st.provider || before.address !== address)
      )
        await this.revoke(before);
    } catch (e) {
      if (e instanceof MailScopeError) throw new BadRequestException(e.message);
      if (e instanceof MailAuthError)
        throw new BadRequestException(
          'That sign-in could not be completed. Connect your email again.',
        );
      if (e instanceof MailHttpError || (e as Error).name === 'TimeoutError') {
        this.logger.warn(`connect ${st.provider}: ${(e as Error).message}`);
        throw new ServiceUnavailableException(
          'Your email provider did not answer. Try again in a minute.',
        );
      }
      throw e;
    }
    return this.status(jobSeekerId);
  }

  // From the oldest application sent, 30 days at most; nothing sent yet = from now.
  private async lookBack(jobSeekerId: string) {
    const oldest = await this.prisma.jobApplication.findFirst({
      where: {
        job_seeker_id: jobSeekerId,
        status: 'SUBMITTED',
        submitted_at: { gte: new Date(0) },
      },
      orderBy: { submitted_at: 'asc' },
      select: { submitted_at: true },
    });
    const from = oldest?.submitted_at?.getTime() ?? Date.now();
    return new Date(Math.max(from, Date.now() - LOOK_BACK_DAYS * DAY));
  }

  /** Emails already matched stay: they are part of the application's record. */
  async disconnect(jobSeekerId: string) {
    const c = await this.prisma.emailConnection.findUnique({
      where: { job_seeker_id: jobSeekerId },
    });
    if (c) {
      await this.prisma.emailConnection.deleteMany({ where: { id: c.id } });
      await this.revoke(c);
    }
    return this.status(jobSeekerId);
  }

  private revoke(c: EmailConnection) {
    return revokeConnection(c, this.adapters);
  }

  /**
   * Runs fn with a working access token, refreshed when it ran out or the provider refuses it.
   * A refused refresh token marks the connection "reconnect" and throws MailAuthError.
   */
  async use<T>(
    c: EmailConnection,
    fn: (adapter: MailAdapter, token: string) => Promise<T>,
  ): Promise<T> {
    const adapter = this.adapter(c.provider);
    const fresh =
      c.access_token &&
      c.access_expires_at &&
      c.access_expires_at.getTime() > Date.now() + 60_000;
    if (fresh)
      try {
        return await fn(adapter, decryptToken(c.access_token!));
      } catch (e) {
        if (!(e instanceof MailHttpError && e.status === 401)) throw e;
      }
    return fn(adapter, await this.refresh(c, adapter));
  }

  /** Replies and interview invitations stop arriving without it, so the seeker hears at once. */
  private async askReconnect(c: EmailConnection) {
    const name = c.provider === 'gmail' ? 'Gmail' : 'Outlook';
    await this.notices?.tell(c.job_seeker_id, {
      key: `mailbox:${Date.now()}`,
      kind: 'account',
      status: 'RECONNECT',
      tone: 'warning',
      title: `Reconnect your ${name}`,
      body: `Plato can't read ${c.address} any more, so employer replies won't show until you connect it again.`,
      href: '/profile/settings?connect=email',
      mail: {
        subject: `Reconnect your ${name} to Plato`,
        lines: [
          `Plato can't read ${c.address} any more.`,
          "Until you connect it again, employer replies and interview invitations won't show in Plato.",
        ],
        button: `Reconnect ${name}`,
        href: '/profile/settings?connect=email',
      },
    });
  }

  private async refresh(c: EmailConnection, adapter: MailAdapter) {
    // Only while these are still the stored tokens: the seeker may have connected again meanwhile.
    const where = { id: c.id, refresh_token: c.refresh_token };
    try {
      const t = await adapter.refresh(decryptToken(c.refresh_token));
      const data = {
        access_token: encryptToken(t.accessToken),
        access_expires_at: t.expiresAt,
        ...(t.refreshToken && { refresh_token: encryptToken(t.refreshToken) }),
      };
      await this.prisma.emailConnection.updateMany({ where, data });
      Object.assign(c, data);
      return t.accessToken;
    } catch (e) {
      if (e instanceof MailAuthError) {
        const { count } = await this.prisma.emailConnection.updateMany({
          where: { ...where, status: 'active' },
          data: { status: 'reconnect', access_token: null },
        });
        if (count) await this.askReconnect(c);
      }
      throw e;
    }
  }
}

async function revokeConnection(
  c: { provider: string; refresh_token: string },
  adapters: MailAdapter[],
) {
  try {
    await adapters
      .find((a) => a.provider === c.provider)
      ?.revoke(decryptToken(c.refresh_token));
  } catch {
    // an old key or a provider that is down: the stored token is deleted all the same
  }
}

/** Account deletion: ends Plato's access before the row goes. Never throws. */
export async function revokeMailbox(
  prisma: PrismaService,
  jobSeekerId: string,
) {
  try {
    const c = await prisma.emailConnection.findUnique({
      where: { job_seeker_id: jobSeekerId },
    });
    if (c)
      await revokeConnection(c, [new GmailAdapter(), new OutlookAdapter()]);
  } catch {
    // the account still goes
  }
}
