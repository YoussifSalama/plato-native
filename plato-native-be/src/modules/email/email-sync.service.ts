import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import {
  Prisma,
  type ApplicationEmail,
  type EmailConnection,
} from '@prisma/client';
import { replyNotification } from '../notifications/notification-factory';
import { NoticesService } from '../notifications/notices.service';
import { NotificationsBus } from '../notifications/notifications.bus';
import { PrismaService } from '../prisma/prisma.service';
import { classify, meetingUrl } from './classify';
import { inviteStart, timeInText, zoneOf } from './interview-time';
import { MailAuthError, type MailMessage } from './email.types';
import { MailboxService } from './mailbox.service';
import {
  couldBeAbout,
  matchApplication,
  sentApplication,
  type SentApplication,
} from './match';
import { isAccountMail } from './verification-mail';
import { job, jobFailed } from '../health/jobs';

const TICK_MS = 60_000;
const EVERY_MS = 10 * 60_000;
const PER_TICK = 20;
const MAX_HEADERS = 1000;
const MAX_APPS = 1000;
const MAX_BODY = 8000;
// Mail can show up a little after its own date; saving is idempotent, so looking twice is free.
const OVERLAP_MS = 10 * 60_000;
const FRESH_MS = 2 * 86_400_000;

// Finds employers' replies in connected mailboxes. Logs carry ids and counts, never mail.
@Injectable()
export class EmailSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('EmailSync');
  private timer?: NodeJS.Timeout;
  private ticking = false;
  private readonly running = new Set<string>();
  // Connections that failed wait their turn again, so they never hold up the rest.
  private readonly retryAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailbox: MailboxService,
    private readonly bus: NotificationsBus,
    @Optional() private readonly notices?: NoticesService,
  ) {}

  onModuleInit() {
    if (!this.mailbox.available().length) return;
    this.timer = setInterval(
      job('email-sync', TICK_MS, () => this.tick()),
      TICK_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = Date.now()) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const [id, at] of this.retryAt)
        if (at <= now) this.retryAt.delete(id);
      const due = await this.prisma.emailConnection.findMany({
        where: {
          status: 'active',
          provider: { in: this.mailbox.available() },
          id: { notIn: [...this.retryAt.keys()] },
          OR: [
            { last_sync_at: null },
            { last_sync_at: { isSet: false } },
            { last_sync_at: { lt: new Date(now - EVERY_MS) } },
          ],
        },
        orderBy: { last_sync_at: 'asc' },
        take: PER_TICK,
      });
      for (const c of due) await this.sync(c);
    } catch (e) {
      // the name only: a database error's message can quote an email
      jobFailed((e as Error).name);
      this.logger.warn(`tick failed: ${(e as Error).name}`);
    } finally {
      this.ticking = false;
    }
  }

  /** Right after connecting. Not awaited by the request; never throws. */
  async syncSeeker(jobSeekerId: string) {
    try {
      const c = await this.prisma.emailConnection.findUnique({
        where: { job_seeker_id: jobSeekerId },
      });
      if (c?.status === 'active') await this.sync(c);
    } catch (e) {
      this.logger.warn(`first sync failed: ${(e as Error).name}`);
    }
  }

  async sync(c: EmailConnection) {
    if (this.running.has(c.id)) return;
    this.running.add(c.id);
    try {
      const startedAt = new Date();
      const saved = await this.read(c);
      await this.prisma.emailConnection.updateMany({
        // Not when another mailbox took its place meanwhile.
        where: { id: c.id, provider: c.provider, address: c.address },
        data: { synced_to: startedAt, last_sync_at: startedAt },
      });
      if (saved) this.logger.log(`connection ${c.id}: ${saved} replies saved`);
    } catch (e) {
      this.retryAt.set(c.id, Date.now() + EVERY_MS);
      // The name and status only: a database error's message can quote the email.
      const status = (e as { status?: number }).status ?? '';
      this.logger.warn(
        e instanceof MailAuthError
          ? `connection ${c.id}: access ended, waiting for the seeker to reconnect`
          : `connection ${c.id}: ${(e as Error).name} ${status}`,
      );
    } finally {
      this.running.delete(c.id);
    }
  }

  private async read(c: EmailConnection) {
    const rows = await this.prisma.jobApplication.findMany({
      where: { job_seeker_id: c.job_seeker_id, status: 'SUBMITTED' },
      orderBy: { submitted_at: 'desc' },
      take: MAX_APPS,
      select: {
        id: true,
        submitted_at: true,
        created_at: true,
        job: {
          select: {
            title: true,
            company: true,
            company_url: true,
            org_domain: true,
            country_codes: true,
          },
        },
      },
    });
    if (!rows.length) return 0;
    const apps = rows.map(sentApplication);
    const after = new Date(c.synced_to.getTime() - OVERLAP_MS);
    const headers = await this.mailbox.use(c, (a, token) =>
      a.headers(token, { after, max: MAX_HEADERS }),
    );
    const maybe = headers
      .filter(
        (h) => h.fromAddress !== c.address && couldBeAbout(h, apps).length,
      )
      .reverse(); // oldest first, so the latest word is the last one written
    if (!maybe.length) return 0;
    const known = new Set(
      (
        await this.prisma.applicationEmail.findMany({
          where: {
            job_seeker_id: c.job_seeker_id,
            message_id: { in: maybe.map((h) => h.id) },
          },
          select: { message_id: true },
        })
      ).map((r) => r.message_id),
    );
    let saved = 0;
    for (const h of maybe) {
      if (known.has(h.id)) continue;
      const m = await this.mailbox.use(c, (a, token) => a.read(token, h.id));
      const app = matchApplication(m, apps);
      if (!app) continue;
      const zone = zoneOf(rows.find((r) => r.id === app.id)?.job.country_codes);
      if (await this.save(c, m, app, zone)) saved++;
    }
    return saved;
  }

  private async save(
    c: EmailConnection,
    m: MailMessage,
    app: SentApplication,
    zone = zoneOf(null),
  ) {
    if (isAccountMail(m.subject)) return false;
    // Disconnected, or the account deleted, while this was reading: nothing more is kept.
    const still = await this.prisma.emailConnection.count({
      where: { id: c.id, provider: c.provider, address: c.address },
    });
    if (!still) return false;
    const kind = classify(m.subject, m.body);
    let row: ApplicationEmail;
    try {
      row = await this.prisma.applicationEmail.create({
        data: {
          job_seeker_id: c.job_seeker_id,
          application_id: app.id,
          provider: c.provider,
          message_id: m.id,
          kind,
          from_name: m.fromName,
          from_address: m.fromAddress,
          subject: m.subject.slice(0, 500),
          body: m.body.slice(0, MAX_BODY),
          received_at: m.receivedAt,
          meeting_url: kind === 'interview' ? meetingUrl(m.links) : null,
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        return false; // saved by an earlier look
      throw e;
    }
    if (kind === 'interview') {
      const at =
        (m.invite && inviteStart(m.invite, zone)) ||
        timeInText(`${m.subject}\n${m.body}`, m.receivedAt, zone);
      const url = row.meeting_url;
      // The newest email wins (a new time is news); one that names no time leaves what is there.
      if (at || url)
        await this.prisma.jobApplication.updateMany({
          where: { id: app.id },
          data: {
            ...(at && { interview_at: at }),
            ...(url && { interview_url: url }),
          },
        });
      // Only over nothing or "viewed": the seeker's own mark always wins.
      await this.prisma.jobApplication.updateMany({
        where: {
          id: app.id,
          status: 'SUBMITTED',
          OR: [
            { outcome: null },
            { outcome: { isSet: false } },
            { outcome: 'VIEWED' },
          ],
        },
        data: { outcome: 'INTERVIEW', outcome_at: m.receivedAt },
      });
    }
    const note = replyNotification({ ...row, job: app });
    if (!note) return true;
    this.bus.publish(c.job_seeker_id, note);
    // The first look goes 30 days back: an old email is in the feed, not in their inbox again.
    if (kind !== 'follow_up' && Date.now() - m.receivedAt.getTime() < FRESH_MS)
      await this.notices?.email(c.job_seeker_id, {
        subject: `${note.title}: ${app.title} at ${app.company}`,
        lines: [
          `${app.company} wrote to you about ${app.title}.`,
          kind === 'interview'
            ? 'Open it in Plato to read the invitation, check the time and prepare.'
            : 'Open it in Plato to read the email.',
        ],
        button: kind === 'interview' ? 'See the invitation' : 'Read the email',
        href: `/applications/${app.id}`,
      });
    return true;
  }
}
