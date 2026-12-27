import { BadRequestException, Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { VerificationService } from '../../email/verification.service';
import { ExtensionAuthGuard, ExtensionRequest, ExtensionScopes, hitOrThrow } from '../extension-auth.guard';
import { emailCodeSchema, turnRequestSchema } from './v3-contract';
import { V3SessionService } from './v3-session.service';

const EMAIL_LOOKBACK_MS = 15 * 60_000; // never further back in the mailbox, whatever the extension asks

// Engine v3 routes, token-authenticated like the rest of /extension/v1.
@Controller('extension/v1')
@UseGuards(ExtensionAuthGuard)
export class V3Controller {
  constructor(
    private readonly sessions: V3SessionService,
    private readonly verification: VerificationService,
  ) {}

  /** One model turn: the executor posts what happened, gets the next browser actions or the outcome. */
  @Post('items/:id/v3/turn')
  @ExtensionScopes('apply:write')
  async turn(@Req() req: ExtensionRequest, @Param('id') id: string, @Body() body: unknown) {
    const p = turnRequestSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(`Invalid request: ${p.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    return this.sessions.turn(req.extension, id, p.data);
  }

  /**
   * The code or link the job site emailed, for the run waiting on that page. Nothing is kept: the answer goes to the
   * extension only, and a failure is logged with the request (page and time), never with a code.
   */
  @Post('items/:id/v3/email-code')
  @ExtensionScopes('apply:write')
  async emailCode(@Req() req: ExtensionRequest, @Param('id') id: string, @Body() body: unknown) {
    const p = emailCodeSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Invalid request');
    // 10 jobs at once, each asking every 5 seconds
    await hitOrThrow(`email-code:${req.extension.deviceId}`, 150, 60_000, req.res);
    const { company } = await this.sessions.emailPage(req.extension, id, p.data.url);
    const since = new Date(Math.max(Date.parse(p.data.since), Date.now() - EMAIL_LOOKBACK_MS));
    return this.verification.find(req.extension.jobSeekerId, { pageUrl: p.data.url, company, since });
  }

  @Get('items/:id/v3/status')
  @ExtensionScopes('apply:read')
  status(@Req() req: ExtensionRequest, @Param('id') id: string) {
    return this.sessions.status(req.extension, id) ?? { session: null };
  }
}
