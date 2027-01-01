import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { JobSeekerService } from '../user/job-seeker.service';
import {
  alertNotification,
  applicationNotification,
  NOTIFY_APPLICATION_STATUSES,
  NOTIFY_REPLY_KINDS,
  replyNotification,
  runNotification,
} from './notification-factory';
import { live } from './live';
import { noticeNotification, NoticesService } from './notices.service';
import { NotificationsBus } from './notifications.bus';

const FEED_LIMIT = 60;
const readSchema = z.object({
  ids: z.array(z.string().min(1).max(200)).max(500),
});

@Controller('job-seeker/notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bus: NotificationsBus,
    private readonly jobSeekerService: JobSeekerService,
    private readonly notices: NoticesService,
  ) {}

  private async requireJobSeekerId(userId: string) {
    const jobSeeker = await this.jobSeekerService.getByUserId(userId);
    if (!jobSeeker) throw new NotFoundException('Job seeker profile not found');
    return jobSeeker.id;
  }

  // Runs, applications, replies and job-alert digests are read from their own rows; what has none is a seeker_notices row.
  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    const job_seeker_id = await this.requireJobSeekerId(req.userId);
    // Digests in the feed only while "In Plato" is on in the alert settings (no row = the default, on).
    const alertSettings = await this.prisma.alertSettings.findUnique({
      where: { job_seeker_id },
      select: { in_app: true },
    });
    const [runs, applications, digests, replies, notices] = await Promise.all([
      this.prisma.discoveryRun.findMany({
        where: { job_seeker_id },
        orderBy: { started_at: 'desc' },
        take: FEED_LIMIT,
      }),
      this.prisma.jobApplication.findMany({
        where: {
          job_seeker_id,
          OR: [
            { status: { in: NOTIFY_APPLICATION_STATUSES as never } },
            // Extension engine, waiting for the seeker to settle a VERIFY.
            { status: 'EXTENSION_ACTIVE', verify_attempt: { not: null } },
          ],
        },
        include: { job: { select: { title: true, company: true } } },
        orderBy: { updated_at: 'desc' },
        take: FEED_LIMIT,
      }),
      alertSettings?.in_app === false
        ? []
        : this.prisma.alertDigest.findMany({
            where: { job_seeker_id },
            orderBy: { created_at: 'desc' },
            take: FEED_LIMIT,
          }),
      this.prisma.applicationEmail.findMany({
        where: { job_seeker_id, kind: { in: NOTIFY_REPLY_KINDS } },
        orderBy: { received_at: 'desc' },
        take: FEED_LIMIT,
        select: {
          id: true,
          application_id: true,
          kind: true,
          received_at: true,
        },
      }),
      this.prisma.seekerNotice.findMany({
        where: { job_seeker_id },
        orderBy: { created_at: 'desc' },
        take: FEED_LIMIT,
      }),
    ]);
    const replied = replies.length
      ? await this.prisma.jobApplication.findMany({
          where: {
            job_seeker_id,
            id: { in: replies.map((r) => r.application_id) },
          },
          select: {
            id: true,
            job: { select: { title: true, company: true } },
          },
        })
      : [];
    return [
      ...runs.map(runNotification),
      ...applications
        // Sites Plato can't apply on are listed on the Applications page;
        // one bell entry each would just be noise.
        .filter(
          (a) =>
            (a.needs_input as { reason?: string } | null)?.reason !==
            'unsupported',
        )
        .map(applicationNotification),
      ...digests.map(alertNotification),
      ...notices.map(noticeNotification),
      ...replies.flatMap((r) => {
        const app = replied.find((a) => a.id === r.application_id);
        return (app && replyNotification({ ...r, job: app.job })) || [];
      }),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, FEED_LIMIT);
  }

  @Sse('events')
  async events(@Req() req: AuthenticatedRequest) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);
    return live(req, this.bus.stream(jobSeekerId));
  }

  /** Ids already read, on any browser; null = this account was never asked. */
  @Get('read')
  async read(@Req() req: AuthenticatedRequest) {
    return {
      ids: await this.notices.read(await this.requireJobSeekerId(req.userId)),
    };
  }

  @Post('read')
  async markRead(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const p = readSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues);
    return this.notices.markRead(
      await this.requireJobSeekerId(req.userId),
      p.data.ids,
    );
  }
}
