import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Query,
  Param,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type Stripe from 'stripe';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PaymentsService } from './payments.service';
import { StripeApi, stripeReady } from './stripe-api';

/** main.ts keeps this route's body as raw bytes: the signature covers them exactly. */
export const STRIPE_WEBHOOK_PATH = '/payments/stripe/webhook';

const confirmSchema = z.object({
  session: z.string().regex(/^cs_[A-Za-z0-9_]{5,200}$/),
});

// Stripe calls this. No login: the signature is the proof.
@Controller('payments/stripe')
export class StripeWebhookController {
  private readonly logger = new Logger('Payments');

  constructor(
    private readonly stripe: StripeApi,
    private readonly payments: PaymentsService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: Request,
    @Headers('stripe-signature') signature?: string,
  ) {
    if (!stripeReady()) throw new NotFoundException();
    const body: unknown = req.body;
    req.body = undefined; // a failure is logged with its body: customer details stay out of our logs
    if (!Buffer.isBuffer(body) || !signature)
      throw new BadRequestException('Not a signed Stripe event');
    let event: Stripe.Event;
    try {
      event = this.stripe.verify(body, signature);
    } catch {
      throw new BadRequestException('Bad signature');
    }
    try {
      await this.payments.handle(event);
    } catch (e) {
      this.logger.error(
        `${event.type} ${event.id} failed, Stripe will send it again: ${e instanceof Error ? e.message : String(e)}`,
      );
      throw e;
    }
    return { received: true };
  }
}

@Controller('job-seeker/credits')
@UseGuards(JwtAuthGuard)
export class PaymentsController {
  constructor(
    private readonly stripe: StripeApi,
    private readonly payments: PaymentsService,
  ) {}

  /** Back from Stripe's page with ?paid=<session>: is it in? Safe to ask again. */
  @Post('confirm')
  @HttpCode(200)
  confirm(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const p = confirmSchema.safeParse(body);
    if (!p.success || !stripeReady())
      throw new NotFoundException('No such payment');
    return this.payments.confirm(req.userId, p.data.session);
  }

  /** What they paid so far. Works with payments switched off too: old invoices stay theirs. */
  @Get('payments')
  list(@Req() req: AuthenticatedRequest, @Query('before') before?: string) {
    const d = before ? new Date(before) : undefined;
    if (d && Number.isNaN(d.getTime()))
      throw new BadRequestException('Bad date');
    return this.payments.list(req.userId, d);
  }

  @Get('payments/:id/invoice')
  async invoice(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const url = await this.stripe.invoiceUrl(req.userId, id);
    if (!url) throw new NotFoundException('There is no invoice for this yet.');
    return { url };
  }

  /** Stripe's page for the card, the invoices and cancelling. */
  @Post('portal')
  @HttpCode(200)
  portal(@Req() req: AuthenticatedRequest) {
    return this.stripe.portal(req.userId);
  }
}
