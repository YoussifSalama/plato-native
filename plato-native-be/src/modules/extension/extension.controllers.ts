import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Logger,
  HttpException,
  NotFoundException,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { FieldShotsService, sendShot } from './field-shots.service';
import {
  concatMap,
  filter,
  interval,
  map,
  merge,
  share,
  takeUntil,
} from 'rxjs';
import { ApplyEventsBus } from '../apply/apply-events.bus';
import { ApplicationsBoardService } from '../apply/applications-board.service';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JobSeekerService } from '../user/job-seeker.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ExtensionAuthGuard,
  ExtensionPublic,
  ExtensionRequest,
  isExtensionOrigin,
  ExtensionScopes,
  hitOrThrow,
  limiter,
  tooManyRequests,
  TooManyRequests,
} from './extension-auth.guard';
import { ExtensionBatchService } from './batch.service';
import { TRANSITION_TARGETS } from './batch-state';
import { CandidateService } from './candidate.service';
import { ExtensionService } from './extension.service';
import {
  autoSubmitProviders,
  enabledMatches,
  PROVIDER_POLICY,
} from './provider-policy';
import {
  AnswersService,
  answersSchema,
  decideBodySchema,
  rememberSchema,
} from './answers.service';
import { ResumeFileService, resumeChoiceSchema } from './resume-file.service';
import { CoverLetterFileService } from './cover-letter-file.service';
import { extensionProgress } from './progress';
import { ResumeAheadService } from './resume-ahead.service';
import { dropSchema, QueueService } from './queue.service';
import {
  ExtensionSettingsService,
  settingsPatchSchema,
  siteAccountSchema,
} from './settings';
import {
  OrchestratorService,
  orchestratorSchema,
} from './orchestrator.service';
import { jobsQuerySchema, SearchesService } from './searches.service';
import { ProofService, proofSchema } from './proof.service';
import { ErrorLogService } from '../error-log/error-log.service';

const MINUTE = 60_000;

// ---- Group A: the seeker's web session (cookie). Never accepts the token. ----
@Controller('extension')
@UseGuards(JwtAuthGuard)
export class ExtensionWebController {
  constructor(
    private readonly extension: ExtensionService,
    private readonly jobSeekers: JobSeekerService,
    private readonly batches: ExtensionBatchService,
    private readonly searches: SearchesService,
    private readonly prismaRef: PrismaService,
    private readonly settings: ExtensionSettingsService,
    private readonly ahead: ResumeAheadService,
    private readonly answersSvc: AnswersService,
    @Optional() private readonly shots?: FieldShotsService,
  ) {}

  private async seekerId(req: AuthenticatedRequest) {
    const js = await this.jobSeekers.getByUserId(req.userId);
    if (!js) throw new NotFoundException('Job seeker profile not found');
    return js.id;
  }

  @Post('pairing/start')
  async start(@Req() req: AuthenticatedRequest) {
    const id = await this.seekerId(req);
    await hitOrThrow(`start:${id}`, 5, MINUTE, req.res);
    return this.extension.startPairing(id);
  }

  // The web app's progress sidebar (and the Plato AI) read this: what the extension is doing now.
  @Get('progress')
  async progress(
    @Req() req: AuthenticatedRequest,
    @Query('since') since?: string, // the seeker's midnight, for "Done today"
  ) {
    const from = since ? new Date(since) : undefined;
    if (from && Number.isNaN(from.getTime()))
      throw new BadRequestException('Invalid date');
    return extensionProgress(this.prismaRef, await this.seekerId(req), from);
  }

  // Where the extension stopped and asked the seeker, by site and reason: what to fix next.
  @Get('stops')
  async stops(@Req() req: AuthenticatedRequest) {
    return this.batches.stopReport(await this.seekerId(req));
  }

  @Get('devices')
  async devices(@Req() req: AuthenticatedRequest) {
    return this.extension.listDevices(await this.seekerId(req));
  }

  // The web's extension page: the job-site account setting and the accounts the extension made.
  @Get('settings')
  async getSettings(@Req() req: AuthenticatedRequest) {
    return this.settings.get(await this.seekerId(req));
  }

  @Post('settings')
  async saveSettings(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const p = settingsPatchSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.settings.put(await this.seekerId(req), p.data);
  }

  @Get('site-accounts')
  async siteAccounts(@Req() req: AuthenticatedRequest) {
    return this.settings.siteAccounts(await this.seekerId(req));
  }

  @Post('devices/revoke-all')
  async revokeAll(@Req() req: AuthenticatedRequest) {
    return this.extension.revokeAll(await this.seekerId(req));
  }

  // The web's search history checkbox: starred searches show first in the extension.
  @Post('searches/:id/featured')
  async feature(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = featuredSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.searches.setFeatured(
      await this.seekerId(req),
      id,
      p.data.featured,
    );
  }

  @Post('apply-batches')
  async createBatch(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = batchSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid request');
    const seekerId = await this.seekerId(req);
    const made = await this.batches.createBatch(
      seekerId,
      parsed.data.jobIds,
      undefined,
      parsed.data.resumes,
      parsed.data.reapply,
      parsed.data.submitMode,
      parsed.data.hold,
      parsed.data.covered,
    );
    // The apply modal's "Send them for me" / "Let me check each one": kept as the seeker's last choice, preselected
    // next time. Settings never edit it; the batch above carries its own copy.
    if (parsed.data.submitMode)
      await this.settings.put(seekerId, { submitMode: parsed.data.submitMode });
    void this.ahead.kick(seekerId); // its tailored CVs, in the background
    return made;
  }

  // "Let me check the rest" / "Keep sending" on Plato at work.
  @Post('round/hold')
  async hold(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const p = holdSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.setHold(await this.seekerId(req), p.data.hold);
  }

  // Applications: the finished batch's questions, once each (paged), and the jobs waiting on the job site; `item`: one
  // job's questions only.
  @Get('round/questions')
  async roundQuestions(
    @Req() req: AuthenticatedRequest,
    @Query() query: unknown,
  ) {
    const p = pageSchema
      .extend({ item: z.string().min(1).max(40).optional() })
      .safeParse(query);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.roundQuestions(
      await this.seekerId(req),
      p.data.skip,
      p.data.take,
      p.data.item,
    );
  }

  // One answer for every form that asked this question; saved so no form asks it again.
  @Post('round/questions/answer')
  async answerRound(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const p = groupAnswerSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    const jobSeekerId = await this.seekerId(req);
    const r = await this.batches.answerGroup(
      jobSeekerId,
      p.data.key,
      p.data.value,
      true,
    );
    // a form's own unnamed field is no question another form asks: not remembered
    if (!r.solo)
      await this.answersSvc.remember(
        { jobSeekerId, deviceId: 'web', scopes: [] },
        [{ question: r.label.slice(0, 300), value: p.data.value.trim() }],
      );
    return { sent: r.done.length };
  }

  // The picture of a form field a question is about: the seeker's own only (looked up under their id), never public.
  @Get('field-shots/:key')
  async fieldShot(
    @Req() req: AuthenticatedRequest,
    @Param('key') key: string,
    @Res() res: Response,
  ) {
    if (!this.shots) throw new NotFoundException('No picture');
    sendShot(res, await this.shots.get(await this.seekerId(req), key));
  }

  // Every answer of the finished batch at once: checked (free checks, then one AI check for all), the ones that fit go
  // to their forms (fixed to fit where needed), the wrong ones come back with why and a suggestion.
  @Post('round/questions/answers')
  async answerRoundAll(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const p = groupAnswersSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`answers:${req.userId}`, 20, MINUTE, req.res);
    const jobSeekerId = await this.seekerId(req);
    const r = await this.batches.answerGroups(
      jobSeekerId,
      p.data.answers,
      true,
    );
    if (!r.checked) return r;
    // kept for later forms in the seeker's own words, as before; a form's own unnamed field is not
    const keep = r.results.filter((x) => x.verdict !== 'wrong' && !x.solo);
    if (keep.length)
      await this.answersSvc.remember(
        { jobSeekerId, deviceId: 'web', scopes: [] },
        keep.map((x) => ({ question: x.label.slice(0, 300), value: x.value })),
      );
    return {
      checked: true,
      results: r.results.map(
        ({ key, verdict, fixed, reason, suggestion, done }) => ({
          key,
          verdict,
          fixed,
          reason,
          suggestion,
          sent: done.length,
        }),
      ),
    };
  }

  // "Skip these jobs": the browser holding them cancels them before Submit.
  @Post('round/questions/skip')
  async skipRound(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const p = z.object({ key: z.string().min(1).max(2000) }).safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.skipGroup(await this.seekerId(req), p.data.key);
  }

  // Check each CV: "Use my original resume" for one job.
  @Post('items/:id/resume')
  async chooseResume(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = resumeChoiceSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.chooseResume(
      await this.seekerId(req),
      id,
      p.data.choice,
    );
  }

  // Applications > Needs you: the answers to what a running application asked. Kept for every later form too.
  @Post('items/:id/answers')
  async answerItem(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = webAnswersSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    const jobSeekerId = await this.seekerId(req);
    const answers = await this.batches.answerFromWeb(
      jobSeekerId,
      id,
      p.data.answers,
    );
    await this.answersSvc.remember(
      { jobSeekerId, deviceId: 'web', scopes: [] },
      answers.map((a) => ({ question: a.label, value: a.value })),
    );
    return { saved: answers.length };
  }

  // Applications > Needs you: "Try again" / "I did it, continue", or "Send it" once the filled answers were checked.
  @Post('items/:id/continue')
  async continueItem(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = z
      .object({ submit: z.boolean().optional() })
      .safeParse(body ?? {});
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.continueFromWeb(
      await this.seekerId(req),
      id,
      p.data.submit,
    );
  }

  // Applications > Needs you: "Was it sent?" for one the site never confirmed.
  @Post('items/:id/settle')
  async settleItem(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = z.object({ sent: z.boolean() }).safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.settleFromWeb(
      await this.seekerId(req),
      id,
      p.data.sent,
    );
  }

  // Take an item back before the page was ever ready to submit.
  @Post('items/:id/release')
  async release(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.batches.release(await this.seekerId(req), id);
  }

  @Delete('devices/:id')
  async revoke(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.extension.revoke(await this.seekerId(req), id);
  }
}

const featuredSchema = z.object({ featured: z.boolean() });
const holdSchema = z.object({ hold: z.boolean() });
const groupAnswerSchema = z.object({
  key: z.string().min(1).max(2000),
  value: z.string().trim().min(1).max(1000),
});
const groupAnswersSchema = z.object({
  answers: z.array(groupAnswerSchema).min(1).max(100),
});
const pageSchema = z.object({
  skip: z.coerce.number().int().min(0).default(0),
  take: z.coerce.number().int().min(1).max(20).default(5),
});
const webAnswersSchema = z.object({
  answers: z
    .array(z.object({ id: z.string().max(40), value: z.string().max(1000) }))
    .min(1)
    .max(8),
});
// code: the error code the panel shows the seeker (PL-XXXXXX); detail: the raw error behind the stop, for us only
const stopSchema = z.object({
  reason: z.string().min(1).max(60),
  message: z.string().max(300),
  code: z
    .string()
    .regex(/^PL-[A-Z2-9]{6}$/)
    .optional(),
  detail: z.string().max(2000).optional(),
  states: z.array(z.string().max(300)).max(5).optional(),
}); // states: the last pages the run saw ("LOGIN https://…"), newest last
// An error the extension hit on its side (a script error, a page it could not read), for the admin Logs page.
const clientErrorSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  code: z.string().max(100).optional(),
  page: z.string().max(300).optional(),
  stack: z.string().max(8000).optional(),
  data: z.unknown().optional(),
});
const consentSchema = z
  .object({
    decision: z.enum(['allow', 'decline']),
    reason: z.string().trim().min(3).max(500).optional(),
    jobs: z.number().int().min(1).max(50),
    tabs: z.number().int().min(1).max(10),
    // The seeker let Plato press Submit for them (per run, recorded for audit).
    auto_submit: z.boolean().optional(),
    // the run's answer to "Apply for me" / "Check with me before each Submit" (auto_submit = submit_mode === 'auto')
    submit_mode: z.enum(['auto', 'review']).optional(),
  })
  .refine((c) => c.decision === 'allow' || !!c.reason, {
    message: 'A reason is required when declining',
  });

const batchSchema = z.object({
  jobIds: z.array(z.string()).min(1).max(50),
  searchId: z
    .string()
    .regex(/^[0-9a-f]{24}$/)
    .optional(),
  // Per job, from the web's review screen: 'profile' = their own CV, 'tailored' = the approved one.
  resumes: z.record(z.string(), z.enum(['profile', 'tailored'])).optional(),
  // The seeker confirmed "apply again" for jobs Plato already marked as sent.
  reapply: z.boolean().optional(),
  // The seeker was told their tokens cover only part of these jobs, and wants that part.
  covered: z.boolean().optional(),
  // The apply modal: "Send them for me" (auto) or "Let me check each one before it's sent" (review); unset = the seeker's last choice
  submitMode: z.enum(['auto', 'review']).optional(),
  // "Let me check each CV first": tailored jobs wait for the OK on their CV; unset = the seeker's setting decides
  hold: z.boolean().optional(),
});

export const transitionSchema = z.object({
  attempt_id: z.string().min(1).max(64),
  seq: z.number().int().min(1).max(1000),
  to: z.enum(TRANSITION_TARGETS),
  detail: z
    .object({
      failure_kind: z
        .string()
        .regex(/^[a-z_]{1,40}$/)
        .optional(),
      message: z.string().max(300).optional(),
      marker: z.string().max(200).optional(),
      reason: z.string().max(100).optional(),
    })
    .strict()
    .optional(),
});
const heartbeatSchema = z.object({ attempt_id: z.string().min(1).max(64) });

const exchangeSchema = z.object({
  code: z.string().min(1).max(20),
  device_label: z.string().trim().min(1).max(60),
  ext_version: z.string().max(20).optional(),
});

// ---- Group B: pairing exchange. Extension origin only; the code is the credential. ----
@Controller('extension/pairing')
export class ExtensionPairingController {
  constructor(private readonly extension: ExtensionService) {}

  @Post('exchange')
  @ExtensionPublic()
  async exchange(@Req() req: Request, @Body() body: unknown) {
    if (!isExtensionOrigin(req.headers.origin))
      throw new ForbiddenException('Origin not allowed');
    // Wrong guesses are throttled per caller and, as a breaker, across all callers.
    const ip = req.ip ?? 'unknown';
    if (!(await limiter.hit(`xchg:${ip}`, 5, MINUTE)))
      throw await tooManyRequests(`xchg:${ip}`, MINUTE, req.res);
    if ((await limiter.count('xchg-fail')) >= 50)
      throw await tooManyRequests('xchg-fail', 10 * MINUTE, req.res);
    const parsed = exchangeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid request');
    try {
      return await this.extension.exchange(
        parsed.data.code,
        parsed.data.device_label,
        parsed.data.ext_version,
      );
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === 401)
        await limiter.hit('xchg-fail', Infinity, 10 * MINUTE);
      throw e;
    }
  }
}

export const EVENTS_HEARTBEAT_MS = 25_000;

// ---- Group C: token API. Bearer only, per-route scopes, extension origin only. ----
@Controller('extension/v1')
@UseGuards(ExtensionAuthGuard)
export class ExtensionApiController {
  private readonly log = new Logger('ExtensionApi');
  @Get('me')
  @ExtensionScopes('apply:read')
  me(@Req() req: ExtensionRequest) {
    return { device_id: req.extension.deviceId, scopes: req.extension.scopes };
  }

  // Which providers the extension may touch. Unknown = BLOCKED.
  @Get('policy')
  @ExtensionScopes('apply:read')
  policy() {
    return {
      providers: PROVIDER_POLICY,
      matches: enabledMatches(),
      auto_submit: autoSubmitProviders(),
    };
  }

  // The wizard: this seeker's searches (featured first, then newest) and the jobs in one.
  @Get('searches')
  @ExtensionScopes('apply:read')
  searchList(@Req() req: ExtensionRequest) {
    return this.searches.list(req.extension.jobSeekerId);
  }

  @Get('searches/:id/jobs')
  @ExtensionScopes('apply:read')
  searchJobs(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    const q = jobsQuerySchema.safeParse(query);
    if (!q.success) throw new BadRequestException('Invalid filters');
    return this.searches.jobs(req.extension.jobSeekerId, id, q.data);
  }

  // The seeker picked jobs in the wizard: same batch the web creates.
  @Post('apply-batches')
  @ExtensionScopes('apply:write')
  async createBatch(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = batchSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    const made = await this.batches.createBatch(
      req.extension.jobSeekerId,
      p.data.jobIds,
      p.data.searchId,
      undefined,
      p.data.reapply,
      p.data.submitMode,
      undefined,
      p.data.covered,
    );
    void this.ahead.kick(req.extension.jobSeekerId);
    return made;
  }

  // Audit log of the tab-opening consent, a decline carries the seeker's reason.
  @Post('consent')
  @ExtensionScopes('apply:write')
  consent(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = consentSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.searches.recordConsent(req.extension, p.data);
  }

  // The apply orchestrator agent: one stateless turn. It only returns text and
  // UI events (ask, skip, pause...); the panel decides what to do with them.
  @Post('orchestrator')
  @ExtensionScopes('apply:read')
  async orchestrate(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = orchestratorSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`orch:${req.extension.deviceId}`, 20, MINUTE, req.res);
    return this.orchestrator.turn(req.extension, p.data);
  }

  // The whole page in one AI call: page type, every field's value, what is missing, the next move.
  @Post('items/:id/decide')
  @ExtensionScopes('apply:write')
  async decide(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = decideBodySchema.safeParse(body);
    if (!p.success) {
      // Audit: which part of the page snapshot the schema refused (the extension only shows "Invalid request").
      this.log.warn(
        `decide ${id} rejected: ${JSON.stringify(p.error.issues.slice(0, 5))}`,
      );
      throw new BadRequestException('Invalid request');
    }
    await hitOrThrow(`decide:${req.extension.deviceId}`, 60, MINUTE, req.res);
    return this.answersSvc.decide(req.extension, id, p.data);
  }

  // Which resume this application uploads (asked once per application, kept on the item).
  @Post('items/:id/resume')
  @ExtensionScopes('apply:write')
  async resumeChoice(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = resumeChoiceSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.resumeFiles.choose(req.extension, id, p.data.choice);
  }

  // A job gone from this browser's list: how it ended (let go, sent from another browser, ...).
  @Get('items/:id/state')
  @ExtensionScopes('apply:read')
  itemState(@Req() req: ExtensionRequest, @Param('id') id: string) {
    return this.batches.itemState(req.extension, id);
  }

  // The site says "you already applied": whether Plato sent this application (or the same role there) before.
  @Get('items/:id/prior-application')
  @ExtensionScopes('apply:read')
  priorApplication(@Req() req: ExtensionRequest, @Param('id') id: string) {
    return this.batches.priorApplication(req.extension, id);
  }

  // The chosen resume's bytes, for the page's upload field.
  @Get('items/:id/file')
  @ExtensionScopes('apply:read')
  async resumeFile(@Req() req: ExtensionRequest, @Param('id') id: string) {
    await hitOrThrow(`file:${req.extension.deviceId}`, 20, MINUTE, req.res);
    return this.resumeFiles.file(req.extension, id);
  }

  // The cover letter as a PDF, for a form's cover-letter upload field (made the first time a form asks for it).
  @Get('items/:id/cover-letter-file')
  @ExtensionScopes('apply:read')
  async coverLetterFile(@Req() req: ExtensionRequest, @Param('id') id: string) {
    await hitOrThrow(`file:${req.extension.deviceId}`, 20, MINUTE, req.res);
    return this.letterFiles.file(req.extension, id);
  }

  // The seeker's answers to form questions: remembered for every later form, never asked again.
  @Post('answers/remember')
  @ExtensionScopes('apply:write')
  async remember(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = rememberSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`remember:${req.extension.deviceId}`, 60, MINUTE, req.res);
    return this.answersSvc.remember(req.extension, p.data.entries);
  }

  // The batch looped every job: what waits for the seeker may now be asked on the platform too (owner, 23 Dec).
  @Post('round/looped')
  @ExtensionScopes('apply:write')
  looped(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = z
      .object({ itemIds: z.array(z.string().max(40)).min(1).max(50) })
      .safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.markLooped(req.extension, p.data.itemIds);
  }

  // The answers given on the web went to the run: used once (a start or a new claim keeps unused ones).
  @Post('items/:id/web-answer/used')
  @ExtensionScopes('apply:write')
  usedWebAnswer(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = z.object({ at: z.string().min(1).max(40) }).safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.usedWebAnswer(req.extension, id, p.data.at);
  }

  // One answer, given in the panel, for every form of the round that asked it: kept on each form (so the platform
  // does not ask it again) and saved for later forms. The panel carries the forms on itself.
  @Post('questions/answer')
  @ExtensionScopes('apply:write')
  async answerQuestion(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = groupAnswerSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`remember:${req.extension.deviceId}`, 60, MINUTE, req.res);
    const r = await this.batches.answerGroup(
      req.extension.jobSeekerId,
      p.data.key,
      p.data.value,
      false,
    );
    await this.answersSvc.remember(req.extension, [
      { question: r.label.slice(0, 300), value: p.data.value.trim() },
    ]);
    return { done: r.done };
  }

  // The run stopped for the seeker: keep why (state is unchanged), for the stop report.
  @Post('items/:id/stops')
  @ExtensionScopes('apply:write')
  async stop(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = stopSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`stop:${req.extension.deviceId}`, 60, MINUTE, req.res);
    await this.batches.recordStop(req.extension, id, p.data);
    return { ok: true };
  }

  // Draft answers for form questions the engine could not map. Profile facts only; null = unknown.
  @Post('items/:id/answers')
  @ExtensionScopes('apply:write')
  async answers(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = answersSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`ans:${req.extension.deviceId}`, 40, MINUTE, req.res);
    return this.answersSvc.draft(req.extension, id, p.data);
  }

  // Run settings shown on the panel's "Ready to apply" card (resume, cover letter, speed, auto-submit).
  @Get('settings')
  @ExtensionScopes('apply:read')
  getSettings(@Req() req: ExtensionRequest) {
    return this.settings.get(req.extension.jobSeekerId);
  }

  @Post('settings')
  @ExtensionScopes('apply:write')
  saveSettings(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = settingsPatchSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    // the seeker's consent comes from their own web session, never from an extension token
    if (p.data.createAccounts !== undefined)
      throw new ForbiddenException('Change this setting on the Plato website');
    return this.settings.put(req.extension.jobSeekerId, p.data);
  }

  // The extension made a job-site account: only its reference (the password stays in that browser).
  @Post('site-accounts')
  @ExtensionScopes('apply:write')
  async addSiteAccount(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = siteAccountSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`acct:${req.extension.deviceId}`, 20, MINUTE, req.res);
    return this.settings.addSiteAccount(
      req.extension.jobSeekerId,
      req.extension.deviceId,
      p.data,
    );
  }

  // The waiting queue with company and match %, and narrowing it (min match, skip companies, by id).
  @Get('queue')
  @ExtensionScopes('apply:read')
  queue(@Req() req: ExtensionRequest) {
    return this.queueSvc.pending(req.extension.jobSeekerId);
  }

  @Post('queue/drop')
  @ExtensionScopes('apply:write')
  async dropFromQueue(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = dropSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    const id = req.extension.jobSeekerId;
    const r = await this.queueSvc.drop(id, p.data);
    // "Skip" names its jobs: one taken off PENDING meanwhile (claimed, not armed) is let go like Release, so the panel
    // never hides a job the server still lists as applying. Armed/sent/settled ones refuse and stay as they are.
    let released = 0;
    for (const itemId of p.data.itemIds ?? [])
      released += await this.batches.release(id, itemId).then(
        () => 1,
        () => 0,
      );
    return { ...r, dropped: r.dropped + released };
  }

  // "Clear queue": cancel everything still waiting. Jobs already started are not touched.
  @Post('queue/clear')
  @ExtensionScopes('apply:write')
  clearQueue(@Req() req: ExtensionRequest) {
    return this.batches.clearPending(req.extension.jobSeekerId);
  }

  // The seeker's live events (the web's stream: queue changes and every application step), so the panel reads its
  // batches again the moment something changes on the web or the server, not on its next poll. Bearer, so the panel
  // reads it with fetch (EventSource cannot send the header).
  // Every 25 s: a heartbeat (a quiet stream is not cut by a proxy's idle timeout) and the token checked again, so a
  // browser unlinked or revoked on the web stops hearing this seeker's events then, not when the stream next ends.
  @Sse('events')
  @ExtensionScopes('apply:read')
  events(@Req() req: ExtensionRequest) {
    const token = (req.headers.authorization ?? '').slice(7);
    const beats = interval(EVENTS_HEARTBEAT_MS).pipe(
      concatMap(
        async () =>
          !!(await this.service.authenticate(token).catch(() => null)),
      ),
      share(),
    );
    return merge(
      this.applyEvents.stream(req.extension.jobSeekerId),
      beats.pipe(
        filter(Boolean),
        map(() => ApplyEventsBus.heartbeat()),
      ),
    ).pipe(
      takeUntil(beats.pipe(filter((live) => !live))),
      map((data) => ({ data })),
    );
  }

  // The Applications page in short (owner, 26 Dec): the web's own board read, so the panel shows exactly the jobs,
  // counts and words Plato shows. Every job that needs the seeker is listed on its own (no question box on top).
  @Get('applications')
  @ExtensionScopes('apply:read')
  applications(@Req() req: ExtensionRequest, @Query() query: unknown) {
    const p = z
      .object({ take: z.coerce.number().int().min(1).max(20).default(6) })
      .safeParse(query);
    if (!p.success) throw new BadRequestException('Invalid page');
    return this.boards.board(req.extension.jobSeekerId, p.data.take, true);
  }

  // Work waiting for this seeker (also sweeps expired leases).
  @Get('batches')
  @ExtensionScopes('apply:read')
  list(@Req() req: ExtensionRequest) {
    void this.ahead.kick(req.extension.jobSeekerId); // CVs a server restart left unmade
    return this.batches.list(req.extension);
  }

  @Post('items/:id/claim')
  @ExtensionScopes('apply:write')
  claim(@Req() req: ExtensionRequest, @Param('id') id: string) {
    return this.batches.claim(req.extension, id);
  }

  @Post('items/:id/heartbeat')
  @ExtensionScopes('apply:write')
  heartbeat(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = heartbeatSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches
      .heartbeat(req.extension, id, p.data.attempt_id)
      .catch((e: unknown) => {
        if (e instanceof TooManyRequests)
          req.res?.setHeader('Retry-After', String(e.retryAfterSec));
        throw e;
      });
  }

  @Post('items/:id/transition')
  @ExtensionScopes('apply:write')
  transition(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = transitionSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    return this.batches.transition(req.extension, id, p.data);
  }

  // Proof of apply: a screenshot of the submitted / thank-you page (PNG or JPEG, <= 5 MB, base64).
  // Only for an item this device just submitted (within 15 minutes); a re-upload replaces it.
  @Post('items/:id/proof')
  @ExtensionScopes('apply:write')
  async proof(
    @Req() req: ExtensionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const p = proofSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`proof:${req.extension.deviceId}`, 20, MINUTE, req.res);
    return this.proofs.save(req.extension, id, p.data);
  }

  // The seeker's application snapshot, only while this device holds the item.
  @Get('items/:id/candidate')
  @ExtensionScopes('apply:read')
  async candidate(@Req() req: ExtensionRequest, @Param('id') id: string) {
    await this.batches.assertWorking(req.extension, id);
    return this.candidates.load(req.extension.jobSeekerId);
  }

  // The extension reports an error of its own; stored for the admin Logs page (platform extension, source client).
  @Post('errors')
  @ExtensionScopes()
  async clientError(@Req() req: ExtensionRequest, @Body() body: unknown) {
    const p = clientErrorSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    await hitOrThrow(`err:${req.extension.deviceId}`, 30, MINUTE, req.res);
    this.errorLog.client(req, req.extension.jobSeekerId, p.data);
    return { ok: true };
  }

  // The extension unpairs itself.
  @Delete('device')
  @ExtensionScopes()
  async unpair(@Req() req: ExtensionRequest) {
    return this.service.revoke(
      req.extension.jobSeekerId,
      req.extension.deviceId,
    );
  }

  constructor(
    private readonly service: ExtensionService,
    private readonly batches: ExtensionBatchService,
    private readonly candidates: CandidateService,
    private readonly searches: SearchesService,
    private readonly orchestrator: OrchestratorService,
    private readonly answersSvc: AnswersService,
    private readonly settings: ExtensionSettingsService,
    private readonly queueSvc: QueueService,
    private readonly resumeFiles: ResumeFileService,
    private readonly proofs: ProofService,
    private readonly errorLog: ErrorLogService,
    private readonly ahead: ResumeAheadService,
    private readonly applyEvents: ApplyEventsBus,
    private readonly letterFiles: CoverLetterFileService,
    private readonly boards: ApplicationsBoardService,
  ) {}
}
