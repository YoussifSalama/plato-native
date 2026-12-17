import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { InsightsService } from './insights.service';

const createSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('FIELD'),
    title: z.string().trim().min(2).max(80),
    location: z.string().trim().max(80).nullish(),
    remote_only: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('COMPANY'),
    company: z.string().trim().min(2).max(80),
  }),
]);

const settingsSchema = z.object({
  cadence: z.enum(['DAILY', 'EVERY_3_DAYS', 'WEEKLY']).optional(),
  email: z.boolean().optional(),
  in_app: z.boolean().optional(),
});

// ?skip=&take= for every list on the Following page: at most 48 a page.
const page = (skip: unknown, take: unknown): [number, number] => [
  Math.max(0, Math.min(Number(skip) || 0, 500)),
  Math.max(1, Math.min(Number(take) || 12, 48)),
];

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues[0]?.message);
  return r.data;
}

// Job alerts: new jobs in a field, or at companies the seeker follows. Free;
// how many depends on the plan.
@Controller('job-seeker/insights')
@UseGuards(JwtAuthGuard)
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  /** The page's header: plan limits, how many companies and titles are followed, and the alert settings. */
  @Get()
  overview(@Req() req: AuthenticatedRequest) {
    return this.insights.overview(req.userId);
  }

  /** One page of followed companies (?kind=COMPANY) or job titles (?kind=FIELD), newest first; ?q= narrows by name. */
  @Get('alerts')
  alerts(
    @Req() req: AuthenticatedRequest,
    @Query('kind') kind = 'COMPANY',
    @Query('q') q = '',
    @Query('skip') skip = '0',
    @Query('take') take = '8',
  ) {
    if (kind !== 'COMPANY' && kind !== 'FIELD')
      throw new BadRequestException('kind is COMPANY or FIELD');
    return this.insights.alerts(
      req.userId,
      kind,
      String(q),
      ...page(skip, take),
    );
  }

  @Post('alerts')
  create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.insights.create(req.userId, parse(createSchema, body));
  }

  @Delete('alerts/:id')
  remove(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.insights.remove(req.userId, id);
  }

  @Patch('settings')
  settings(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.insights.updateSettings(
      req.userId,
      parse(settingsSchema, body),
    );
  }

  /** "Suggested for you": companies whose open roles fit the seeker's titles, level and places, not followed yet. */
  @Get('companies/suggested')
  suggested(
    @Req() req: AuthenticatedRequest,
    @Query('skip') skip = '0',
    @Query('take') take = '12',
  ) {
    return this.insights.suggested(req.userId, ...page(skip, take));
  }

  /** Any company in the job index matching a name (nothing typed: hiring most now), for the follow box. */
  @Get('companies')
  companies(
    @Req() req: AuthenticatedRequest,
    @Query('q') q = '',
    @Query('skip') skip = '0',
    @Query('take') take = '12',
  ) {
    return this.insights.companies(req.userId, String(q), ...page(skip, take));
  }

  /** Job titles to follow: the typed title and place with similar open titles, or the seeker's own titles. */
  @Get('titles')
  titles(
    @Req() req: AuthenticatedRequest,
    @Query('q') q = '',
    @Query('skip') skip = '0',
    @Query('take') take = '12',
  ) {
    return this.insights.titles(req.userId, String(q), ...page(skip, take));
  }
}

// The unsubscribe link in every alert email, no login. POST only, so mail
// scanners that open links can't unsubscribe anyone; the web page and the
// one-click List-Unsubscribe header both POST here.
@Controller('insights')
export class InsightsPublicController {
  constructor(private readonly insights: InsightsService) {}

  @Post('unsubscribe')
  @HttpCode(200)
  unsubscribe(
    @Query('token') queryToken?: string,
    @Body() body?: { token?: string },
  ) {
    return this.insights.unsubscribe(String(body?.token ?? queryToken ?? ''));
  }
}
