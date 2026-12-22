import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JobSeekerService } from '../user/job-seeker.service';
import {
  BOARD_JOB_TYPES,
  BOARD_LEVELS,
  BOARD_STYLES,
} from './job-list.filters';
import { JobListService } from './job-list.service';

// "a,b,c" in the query string → ["a","b","c"], each checked against the allowed values.
const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').filter(Boolean) : undefined))
    .pipe(z.array(z.enum(values)).max(values.length).optional());

const listQuerySchema = z.object({
  skip: z.coerce.number().int().min(0).optional(),
  take: z.coerce.number().int().min(1).max(100).optional(),
  tab: z.enum(['discover', 'saved', 'following']).optional(),
  threadId: z.string().optional(),
  sort: z.enum(['best', 'role', 'newest', 'salary', 'company']).optional(),
  q: z.string().max(200).optional(),
  acceptsCountry: z.string().min(2).max(60).optional(),
  postedWithinDays: z.coerce.number().int().min(1).max(365).optional(),
  places: z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
            .slice(0, 10)
        : undefined,
    ),
  styles: csv(BOARD_STYLES),
  levels: csv(BOARD_LEVELS),
  jobTypes: csv(BOARD_JOB_TYPES),
  easyApply: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  minFit: z.coerce.number().int().min(1).max(100).optional(),
  roleOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  // Following tab: one follow, and its jobs new since this moment (the Following page's "N new jobs →").
  alertId: z
    .string()
    .regex(/^[a-f0-9]{24}$/i)
    .optional(),
  since: z.coerce.date().optional(),
});

const checkSchema = z.object({
  ids: z
    .array(z.string().regex(/^[a-f0-9]{24}$/i))
    .min(1)
    .max(20),
});

@Controller('job-seeker/job-list')
@UseGuards(JwtAuthGuard)
export class JobListController {
  constructor(
    private readonly jobSeekers: JobSeekerService,
    private readonly jobList: JobListService,
  ) {}

  private async seekerId(userId: string) {
    const seeker = await this.jobSeekers.getByUserId(userId);
    if (!seeker) throw new NotFoundException('Job seeker profile not found');
    return seeker.id;
  }

  @Get()
  async list(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const parsed = listQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.jobList.list(await this.seekerId(req.userId), parsed.data);
  }

  // After a page of jobs shows: which of them have been taken down since.
  @Post('check')
  async check(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = checkSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.jobList.check(await this.seekerId(req.userId), parsed.data.ids);
  }

  // "Why this match": each part of one job's match % with its proof.
  @Get(':jobId/why')
  async why(@Req() req: AuthenticatedRequest, @Param('jobId') jobId: string) {
    if (!/^[a-f0-9]{24}$/i.test(jobId))
      throw new BadRequestException('Bad job id');
    const out = await this.jobList.why(await this.seekerId(req.userId), jobId);
    if (!out) throw new NotFoundException('Job not in your matches');
    return out;
  }

  @Get('following-counts')
  async followingCounts(@Req() req: AuthenticatedRequest) {
    return this.jobList.followingCounts(await this.seekerId(req.userId));
  }
}
