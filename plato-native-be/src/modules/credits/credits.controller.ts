import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { activePlans, activeTopups, EVERY, type Every } from './credit-prices';
import { paymentsOpen } from '../payments/stripe-api';
import { CreditsService } from './credits.service';
import { CreditsEstimatesService } from './estimates.service';
import { PlanRequestsService } from './plan-requests.service';

// Only what is on sale now (the plans collection can switch a plan or pack off); never Free.
const checkoutSchema = z.union([
  z.object({
    plan: z.string().refine((k) => k !== 'free' && k in activePlans()),
    // how it is paid; a month at a time when not said
    every: z.enum(Object.keys(EVERY) as [Every, ...Every[]]).optional(),
  }),
  z.object({ pack: z.string().refine((k) => k in activeTopups()) }),
]);
// The public shape: { label, monthly, priceUsd, priceQuarterUsd, priceYearUsd, description, badge } / { label, tokens, priceUsd }, keyed by plan or pack.
const publicList = <T extends { active: boolean }>(r: Record<string, T>) =>
  Object.fromEntries(
    Object.entries(r).map(([k, { active: _active, ...v }]) => [k, v]),
  );

// The seeker's Plato tokens. Never returns what anything costs Plato: only
// tokens, and the public plan and top-up prices.
@Controller('job-seeker/credits')
@UseGuards(JwtAuthGuard)
export class CreditsController {
  constructor(
    private readonly credits: CreditsService,
    private readonly estimates: CreditsEstimatesService,
    private readonly requests: PlanRequestsService,
  ) {}

  /** Balance, plan, refill date, this period's spending and one page of history (`before` = the last page's nextBefore). */
  @Get()
  get(
    @Req() req: AuthenticatedRequest,
    @Query('limit') limit = '20',
    @Query('before') before?: string,
  ) {
    const at = before ? new Date(before) : undefined;
    return this.credits.overview(
      req.userId,
      Number(limit),
      at && !isNaN(at.getTime()) ? at : undefined,
    );
  }

  /** The plans and top-up packs on offer, and whether this seeker can pay for them online. */
  @Get('prices')
  async prices(@Req() req: AuthenticatedRequest) {
    return {
      ...prices(),
      // true: Upgrade and Buy open the payment page; false: they send a request to the team
      onlinePayment: await this.credits.canPay(req.userId),
    };
  }

  /** What things are likely to cost, in rounded figures: the same answer the assistants get. */
  @Get('estimates')
  estimatesFor(@Req() req: AuthenticatedRequest) {
    return this.estimates.summary(req.userId);
  }

  /** Start paying for a plan (a month, 3 months or a year) or a top-up pack (one-time). */
  @Post('checkout')
  checkout(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const p = checkoutSchema.safeParse(body);
    if (!p.success) throw new BadRequestException('Choose a plan or a top-up.');
    return this.credits.checkout(req.userId, p.data);
  }

  /** The seeker's open plan and top-up requests (made while online payment is closed). */
  @Get('requests')
  openRequests(@Req() req: AuthenticatedRequest) {
    return this.requests.list(req.userId);
  }

  /** Undo: withdraw an open request. */
  @Delete('requests/:id')
  cancelRequest(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.requests.cancel(req.userId, id);
  }
}

const prices = () => ({
  plans: publicList(activePlans()),
  topups: publicList(activeTopups()),
});

/** The same prices with no sign-in: the public landing page shows what the admin set. */
@Controller('public/prices')
export class PublicPricesController {
  @Get()
  get() {
    // false: a plan is set up by email, so the page does not promise a payment page
    return { ...prices(), onlinePayment: paymentsOpen() };
  }
}
