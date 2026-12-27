import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { JobSeekerService } from '../user/job-seeker.service';
import { EmailSyncService } from './email-sync.service';
import {
  EMAIL_PROVIDERS,
  type ApplicationEmailPage,
  type EmailKind,
  type EmailStatus,
} from './email.types';
import { MailboxService } from './mailbox.service';

const startSchema = z.object({ provider: z.enum(EMAIL_PROVIDERS) });
const finishSchema = z.object({
  code: z.string().min(1).max(4000),
  state: z.string().min(1).max(1000),
});
const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(5),
});

@Controller('integrations/email')
@UseGuards(JwtAuthGuard)
export class EmailController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSeekers: JobSeekerService,
    private readonly mailbox: MailboxService,
    private readonly sync: EmailSyncService,
  ) {}

  private async seekerId(req: AuthenticatedRequest) {
    const seeker = await this.jobSeekers.getByUserId(req.userId);
    if (!seeker) throw new NotFoundException('Job seeker profile not found');
    return seeker.id;
  }

  @Get()
  async status(@Req() req: AuthenticatedRequest): Promise<EmailStatus> {
    return this.mailbox.status(await this.seekerId(req));
  }

  @Post('start')
  @HttpCode(200)
  async start(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const p = startSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Unknown email provider');
    return this.mailbox.start(await this.seekerId(req), p.data.provider);
  }

  @Post('finish')
  @HttpCode(200)
  async finish(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<EmailStatus> {
    req.body = undefined; // a failure is logged with its body: the sign-in code stays out of our logs
    const p = finishSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid sign-in answer');
    const id = await this.seekerId(req);
    const status = await this.mailbox.finish(id, p.data.code, p.data.state);
    void this.sync.syncSeeker(id);
    return status;
  }

  @Delete()
  async disconnect(@Req() req: AuthenticatedRequest): Promise<EmailStatus> {
    return this.mailbox.disconnect(await this.seekerId(req));
  }

  /** What the employer wrote back about one application, newest first. */
  @Get('applications/:applicationId')
  async emails(
    @Req() req: AuthenticatedRequest,
    @Param('applicationId') applicationId: string,
    @Query() query: unknown,
  ): Promise<ApplicationEmailPage> {
    const p = pageSchema.safeParse(query);
    if (!p.success) throw new BadRequestException('Invalid page');
    const job_seeker_id = await this.seekerId(req);
    const app =
      /^[0-9a-f]{24}$/.test(applicationId) &&
      (await this.prisma.jobApplication.findFirst({
        where: { id: applicationId, job_seeker_id },
        select: { id: true },
      }));
    if (!app) throw new NotFoundException('Application not found');
    const { page, limit } = p.data;
    const where = { application_id: app.id, job_seeker_id };
    const [total, rows] = await Promise.all([
      this.prisma.applicationEmail.count({ where }),
      this.prisma.applicationEmail.findMany({
        where,
        orderBy: [{ received_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind as EmailKind,
        fromName: r.from_name,
        fromAddress: r.from_address,
        subject: r.subject,
        body: r.body,
        receivedAt: r.received_at.toISOString(),
        meetingUrl: r.meeting_url,
      })),
      total,
      page,
      limit,
    };
  }
}
