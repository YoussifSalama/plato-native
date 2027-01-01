import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { actionEmail } from '../mail/action-email';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsBus, type SeekerNotification } from './notifications.bus';

const READ_MAX = 500;

export const appUrl = () =>
  (process.env.FRONTEND_URL ?? 'http://localhost:3001').replace(/\/$/, '');

export interface NoticeMail {
  subject: string;
  lines: string[];
  button: string;
  /** A path inside the app, or a full https address (Stripe's invoice page). */
  href: string;
  category?: string;
  /** Money: goes out whatever the "Email me" switch says, confirmed address or not. */
  always?: boolean;
}

export type Notice = Omit<SeekerNotification, 'id' | 'at'> & {
  key: string;
  refs?: string[];
  mail?: NoticeMail;
};

// Tells a seeker something once: kept in the feed, pushed to the open tabs, and emailed when it asks for that
// and "Email me when something needs me" is on.
@Injectable()
export class NoticesService {
  private readonly logger = new Logger('Notices');

  constructor(
    private readonly prisma: PrismaService,
    private readonly bus: NotificationsBus,
    private readonly mail: MailService,
  ) {}

  /** False when this was already said (same key), or could not be saved. Never throws: news must not break the work it is about. */
  async tell(jobSeekerId: string, n: Notice): Promise<boolean> {
    const { key, refs = [], mail, ...rest } = n;
    try {
      const row = await this.prisma.seekerNotice.create({
        data: { job_seeker_id: jobSeekerId, key, refs, ...rest },
      });
      this.bus.publish(jobSeekerId, noticeNotification(row));
    } catch (e) {
      if (!(
        e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
      ))
        this.logger.warn(`${key} not saved: ${(e as Error).name}`);
      return false;
    }
    if (mail) await this.email(jobSeekerId, mail);
    return true;
  }

  /** The email alone, for news the feed already shows. Only to a confirmed address, and only with emails on. */
  async email(jobSeekerId: string, m: NoticeMail): Promise<boolean> {
    if (!this.mail.enabled) return false;
    try {
      const seeker = await this.prisma.jobSeeker.findUnique({
        where: { id: jobSeekerId },
        select: {
          preferences: { select: { email_notifications: true } },
          user: {
            select: {
              email: true,
              full_name: true,
              email_verified_at: true,
              blocked_at: true,
            },
          },
        },
      });
      if (
        !seeker ||
        seeker.user.blocked_at ||
        (!m.always &&
          (!seeker.user.email_verified_at ||
            seeker.preferences?.email_notifications === false))
      )
        return false;
      return await this.mail.send({
        to: seeker.user.email,
        category: m.category ?? 'updates',
        ...actionEmail({
          subject: m.subject,
          name: seeker.user.full_name,
          lines: m.lines,
          button: m.button,
          url: m.href.startsWith('https://') ? m.href : `${appUrl()}${m.href}`,
          ...(m.always
            ? { footer: 'This is about your Plato plan or tokens.' }
            : {
                footer:
                  'You get this because "Email me when something needs me" is on.',
                settingsUrl: `${appUrl()}/profile/settings`,
              }),
        }),
      });
    } catch (e) {
      this.logger.warn(`email failed: ${(e as Error).name}`);
      return false;
    }
  }

  /** What was read, or null the first time this account is asked. */
  async read(jobSeekerId: string): Promise<string[] | null> {
    const row = await this.prisma.notificationRead.findUnique({
      where: { job_seeker_id: jobSeekerId },
      select: { ids: true },
    });
    return row?.ids ?? null;
  }

  async markRead(jobSeekerId: string, ids: string[]) {
    const had = (await this.read(jobSeekerId)) ?? [];
    const next = [...new Set([...had, ...ids])].slice(-READ_MAX);
    await this.prisma.notificationRead.upsert({
      where: { job_seeker_id: jobSeekerId },
      create: { job_seeker_id: jobSeekerId, ids: next },
      update: { ids: next },
    });
    return { ok: true };
  }
}

export const noticeNotification = (r: {
  key: string;
  kind: string;
  status: string;
  tone: string;
  title: string;
  body: string;
  href: string;
  created_at: Date;
}): SeekerNotification => ({
  id: r.key,
  kind: r.kind as SeekerNotification['kind'],
  status: r.status,
  tone: r.tone as SeekerNotification['tone'],
  title: r.title,
  body: r.body,
  href: r.href,
  at: r.created_at.toISOString(),
});
