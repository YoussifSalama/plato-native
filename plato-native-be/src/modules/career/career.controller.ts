import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CareerService } from './career.service';
import { CareerResumesService } from './career-resumes.service';
import {
  CareerVoiceService,
  voiceStartSchema,
  voiceTranscriptSchema,
} from './career-voice.service';
import { docEditsSchema } from '../resume/resume-edit';
import { TokensGuard } from '../credits/tokens.guard';
import { CareerClosedGuard } from './career-closed.guard';

// Long enough for a pasted job description.
const sendSchema = z.object({
  content: z.string().trim().min(1).max(12000),
  // Documents already uploaded by this seeker (a CV to improve).
  attachmentIds: z.array(z.string().min(1).max(40)).max(3).optional(),
  // A job pinned to the message (job card -> mock interview); must be one of the seeker's matches.
  reference: z
    .object({
      jobId: z.string().regex(/^[0-9a-f]{24}$/),
      searchId: z
        .string()
        .regex(/^[0-9a-f]{24}$/)
        .optional(),
    })
    .optional(),
});

const suggestSchema = z.object({
  section: z.enum(['summary', 'experience', 'project']),
  index: z.number().int().min(0).max(30).optional(),
  note: z.string().trim().max(200).optional(),
});

const forJobSchema = z.object({
  confirmedSkills: z.array(z.string().max(80)).max(30).optional(),
  ignoreGaps: z.boolean().optional(),
  rebuild: z.boolean().optional(),
});

@Controller('job-seeker/career')
@UseGuards(JwtAuthGuard)
export class CareerController {
  constructor(
    private readonly career: CareerService,
    private readonly resumes: CareerResumesService,
    private readonly voice: CareerVoiceService,
  ) {}

  @Post('threads')
  @UseGuards(CareerClosedGuard)
  create(@Req() req: AuthenticatedRequest) {
    return this.career.create(req.userId);
  }

  @Get('threads')
  list(@Req() req: AuthenticatedRequest) {
    return this.career.list(req.userId);
  }

  @Get('threads/:id')
  get(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.career.get(req.userId, id);
  }

  @Post('threads/:id/messages')
  @UseGuards(CareerClosedGuard)
  send(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = sendSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.career.send(
      req.userId,
      id,
      parsed.data.content,
      undefined,
      parsed.data.attachmentIds,
      undefined,
      parsed.data.reference,
    );
  }

  // Same as POST messages, but the reply streams in as it is written:
  // `delta` events with text pieces, then one `done` with the saved message.
  @Post('threads/:id/messages/stream')
  @UseGuards(CareerClosedGuard)
  async stream(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    const parsed = sendSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    res
      .setHeader('Content-Type', 'text/event-stream')
      .setHeader('Cache-Control', 'no-cache, no-transform')
      .setHeader('X-Accel-Buffering', 'no')
      .flushHeaders();
    const emit = (event: string, data: unknown) =>
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      const { message } = await this.career.send(
        req.userId,
        id,
        parsed.data.content,
        (text) => emit('delta', { text }),
        parsed.data.attachmentIds,
        (text) => emit('status', { text }),
        parsed.data.reference,
      );
      emit('done', { message });
    } catch (e) {
      emit('error', {
        message: e instanceof Error ? e.message : 'Something went wrong',
      });
    }
    res.end();
  }

  // Voice interview: a short-lived key for the browser's WebRTC call to OpenAI.
  @Post('threads/:id/voice/session')
  @UseGuards(CareerClosedGuard)
  voiceSession(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = voiceStartSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.voice.start(req.userId, id, parsed.data);
  }

  // The WebRTC call is live: once on connect, then every ~30s (what an unreported call is billed up to).
  @Post('threads/:id/voice/connected')
  voiceConnected(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.voice.alive(req.userId, id);
  }

  // The call never went live (mic refused, connection failed, page left): its reservation back.
  @Post('threads/:id/voice/cancel')
  voiceCancel(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.voice.cancel(req.userId, id);
  }

  // The finished call's transcript, saved into the chat.
  @Post('threads/:id/voice/transcript')
  voiceTranscript(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = voiceTranscriptSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.voice.saveTranscript(req.userId, id, parsed.data);
  }

  // The master resume's score (0-100) with the fixes worth the most points. Free.
  @Get('resume-score')
  resumeScore(@Req() req: AuthenticatedRequest) {
    return this.resumes.masterScore(req.userId);
  }

  @Get('resumes')
  listResumes(@Req() req: AuthenticatedRequest) {
    return this.resumes.list(req.userId);
  }

  @Get('resumes/:id')
  getResume(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.resumes.get(req.userId, id);
  }

  // Saves the seeker's wording as the next version and redraws the PDF.
  @Put('resumes/:id')
  editResume(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = docEditsSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.resumes.edit(req.userId, id, parsed.data);
  }

  @Post('resumes/:id/suggest')
  @UseGuards(TokensGuard)
  suggest(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = suggestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.resumes.suggest(req.userId, id, parsed.data);
  }

  // Jobs → Tailor & apply: build (or return) the resume for one job.
  @Post('resumes/for-job/:jobId')
  @UseGuards(TokensGuard)
  async resumeForJob(
    @Req() req: AuthenticatedRequest,
    @Param('jobId') jobId: string,
    @Body() body: unknown,
  ) {
    if (!/^[0-9a-f]{24}$/.test(jobId))
      throw new BadRequestException('Invalid job');
    const p = forJobSchema.safeParse(body ?? {});
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.resumes.forJob(req.userId, jobId, p.data);
  }

  @Post('resumes/:id/approve')
  approveResume(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.resumes.approve(req.userId, id);
  }

  // A resume built in the chat. Private: owner only.
  @Get('resumes/:id/pdf')
  async pdf(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const pdf = await this.career.resumePdf(req.userId, id);
    res
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Cache-Control', 'private, max-age=3600')
      .send(pdf);
  }
}
