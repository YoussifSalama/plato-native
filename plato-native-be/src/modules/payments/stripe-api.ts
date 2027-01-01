import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import Stripe from 'stripe';
import {
  EVERY,
  type Every,
  everyOf,
  planOf,
  priceOf,
  topupOf,
} from '../credits/credit-prices';
import { RateLimiter } from '../extension/extension-token';
import { PrismaService } from '../prisma/prisma.service';

// Everything Plato asks of Stripe: the customer, the hosted checkout, a cheaper plan at the next
// renewal, the billing portal, and stopping a subscription. The card is typed on Stripe's pages only.
// Nothing here gives tokens or a plan: that happens when Stripe reports the money (payments.service.ts).

export type CheckoutItem = { plan: string; every?: Every } | { pack: string };
/** `url`: go and pay there. `scheduled`: nothing to pay, the paid plan changes (or stays) at its next renewal. */
export type CheckoutResult =
  | { url: string }
  | { scheduled: { plan: string; label: string; every: Every; at: Date } };

const CURRENCY = 'usd';
const cents = (usd: number) => Math.round(usd * 100);
const idOf = (x: string | { id: string } | null | undefined) =>
  typeof x === 'string' ? x : (x?.id ?? null);
const webUrl = () =>
  (process.env.FRONTEND_URL ?? 'http://localhost:3001')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');

/** How often a Stripe price is paid. */
export const everyOfPrice = (p: Pick<Stripe.Price, 'recurring'>): Every =>
  p.recurring?.interval === 'year'
    ? 'year'
    : p.recurring?.interval_count === 3
      ? 'quarter'
      : 'month';

/** Both keys are set: Stripe can be called and its webhooks can be checked. */
export const stripeReady = () =>
  !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_WEBHOOK_SECRET;
// Anything but a live key: Stripe's public test cards pay with no real money.
const testMode = () => !/^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY!);
/**
 * This seeker can pay. PAYMENTS_PROVIDER is the switch: emptied, nothing new is sold, but renewals
 * still arrive. With a test key only PAYMENTS_TEST_EMAILS can (nobody when it is empty): anyone else
 * would get a plan, and the AI it buys, for free.
 */
export const paymentsOpen = (email?: string | null) =>
  process.env.PAYMENTS_PROVIDER?.trim().toLowerCase() === 'stripe' &&
  stripeReady() &&
  (!testMode() ||
    (!!email &&
      (process.env.PAYMENTS_TEST_EMAILS ?? '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .includes(email.trim().toLowerCase())));

// A subscription that still bills, or could again without a new checkout.
const LIVE = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']);

// A person clicks this a few times; a script should not be able to fill our Stripe account.
const limiter = new RateLimiter('payments');
const limited = async (userId: string) => {
  if (!(await limiter.hit(userId, 30, 10 * 60_000)))
    throw new HttpException('Too many tries. Wait a few minutes.', 429);
};

const periodEndOf = (sub: Stripe.Subscription) =>
  new Date((sub.items.data[0]?.current_period_end ?? 0) * 1000);

@Injectable()
export class StripeApi {
  private readonly logger = new Logger('Stripe');
  private stripe?: Stripe;
  private portalConfig?: string;

  constructor(private readonly prisma: PrismaService) {}

  /** The client, made on first use. */
  get client(): Stripe {
    if (!process.env.STRIPE_SECRET_KEY)
      throw new ServiceUnavailableException('Payments are not set up.');
    return (this.stripe ??= new Stripe(process.env.STRIPE_SECRET_KEY, {
      maxNetworkRetries: 2,
      timeout: 20_000,
    }));
  }

  /** Reads and verifies a webhook: throws unless Stripe signed these exact bytes. */
  verify(body: Buffer, signature: string) {
    return this.client.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!,
    );
  }

  /** The seeker's Stripe customer, made on their first payment. Their token account must exist. */
  private async customer(userId: string): Promise<string> {
    const acc = await this.prisma.creditAccount.findUniqueOrThrow({
      where: { user_id: userId },
      select: { id: true, stripe_customer_id: true },
    });
    if (acc.stripe_customer_id) return acc.stripe_customer_id;
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, full_name: true },
    });
    const c = await this.client.customers.create(
      {
        email: user.email,
        name: user.full_name,
        metadata: { user_id: userId },
      },
      // two first clicks at once make one customer
      { idempotencyKey: `customer:${acc.id}:${user.email}` },
    );
    await this.prisma.creditAccount.update({
      where: { user_id: userId },
      data: { stripe_customer_id: c.id },
    });
    return c.id;
  }

  /** The customer's subscriptions that still bill, newest first. */
  async liveSubscriptions(customer: string) {
    const all = await this.client.subscriptions.list({
      customer,
      status: 'all',
      limit: 100,
    });
    return all.data
      .filter((s) => LIVE.has(s.status))
      .sort((a, b) => b.created - a.created);
  }

  /**
   * The Stripe price of a plan as the admin sells it now. A new amount makes a new price: people who
   * already pay keep the price they agreed to until they change plan. metadata.plan names the plan.
   */
  private async planPrice(key: string, every: Every): Promise<string> {
    const p = planOf(key);
    const usd = priceOf(p, every);
    if (!usd) throw new BadRequestException('That plan is not on sale.');
    const amount = cents(usd);
    const lookup = `plato_plan_${key}_${every}_${CURRENCY}_${amount}`;
    const find = async () =>
      (
        await this.client.prices.list({
          lookup_keys: [lookup],
          active: true,
          limit: 1,
        })
      ).data[0]?.id;
    const known = await find();
    if (known) return known;
    const product = `plato_plan_${key}`;
    await this.client.products
      .create({
        id: product,
        name: `Plato ${p.label}`,
        metadata: { plan: key },
      })
      .catch((e: unknown) => {
        if ((e as { code?: string }).code !== 'resource_already_exists')
          throw e;
      });
    try {
      const made = await this.client.prices.create({
        product,
        currency: CURRENCY,
        unit_amount: amount,
        recurring:
          every === 'year'
            ? { interval: 'year' }
            : { interval: 'month', interval_count: EVERY[every].months },
        lookup_key: lookup,
        metadata: { plan: key },
      });
      return made.id;
    } catch (e) {
      // made a moment ago by another request: the lookup key is unique
      const other = await find();
      if (other) return other;
      throw e;
    }
  }

  /** Opens Stripe's page for a plan or a pack, or books a cheaper plan for the next renewal. */
  async checkout(userId: string, item: CheckoutItem): Promise<CheckoutResult> {
    await limited(userId);
    return this.friendly(() =>
      'plan' in item
        ? this.checkoutPlan(userId, item.plan, everyOf(item.every))
        : this.checkoutPack(userId, item.pack),
    );
  }

  private async checkoutPack(userId: string, key: string) {
    const p = topupOf(key)!;
    const metadata = {
      user_id: userId,
      kind: 'topup',
      key,
      // what was sold: an edit in the admin panel meanwhile does not change it
      tokens: String(p.tokens),
    };
    return this.open({
      mode: 'payment',
      customer: await this.customer(userId),
      client_reference_id: userId,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: CURRENCY,
            unit_amount: cents(p.priceUsd),
            product_data: {
              name: `${p.tokens.toLocaleString('en-US')} Plato tokens`,
              description: 'One-time. They never expire.',
            },
          },
        },
      ],
      metadata,
      payment_intent_data: { metadata },
      // A plan has invoices by itself; a one-time payment gets one only when asked (Stripe: 0.4% of it, 2 USD at most).
      invoice_creation: { enabled: true, invoice_data: { metadata } },
    });
  }

  private async checkoutPlan(
    userId: string,
    key: string,
    every: Every,
  ): Promise<CheckoutResult> {
    const customer = await this.customer(userId);
    const [current] = await this.liveSubscriptions(customer);
    const acc = await this.prisma.creditAccount.findUniqueOrThrow({
      where: { user_id: userId },
    });
    if (current && acc.stripe_subscription_id === current.id) {
      const has = everyOfPrice(current.items.data[0].price);
      const mine = acc.plan === key;
      if (current.status !== 'active') {
        if (mine)
          throw new ConflictException(
            'Your last payment did not go through. Update your card in Manage billing.',
          );
        // Paid now: a bigger plan, or the same one for longer. Anything else waits for the renewal.
      } else if (
        mine
          ? EVERY[every].months <= EVERY[has].months
          : planOf(key).priceUsd <= planOf(acc.plan).priceUsd
      ) {
        const leaving = current.cancel_at !== null;
        if (mine && every === has && !leaving && !acc.stripe_next_plan)
          throw new BadRequestException(
            `You are already on ${planOf(key).label}.`,
          );
        return this.changeAtRenewal(current, key, every, leaving);
      }
    }
    // paid a moment ago and not applied yet: a second checkout would charge twice
    if (
      current?.status === 'active' &&
      acc.stripe_subscription_id !== current.id
    )
      throw new ConflictException(
        'Your payment is still being set up. Refresh this page in a minute.',
      );
    // One open checkout at a time: an older tab cannot start a second subscription. If two are still
    // paid, the newer one stays and the older is stopped when its payment is reported.
    const open = await this.client.checkout.sessions.list({
      customer,
      status: 'open',
      limit: 100,
    });
    for (const s of open.data)
      if (s.mode === 'subscription')
        await this.client.checkout.sessions.expire(s.id).catch(() => undefined); // finished or expired meanwhile
    const metadata = { user_id: userId, kind: 'plan', key };
    return this.open({
      mode: 'subscription',
      customer,
      client_reference_id: userId,
      line_items: [{ quantity: 1, price: await this.planPrice(key, every) }],
      metadata,
      subscription_data: { metadata: { user_id: userId } },
    });
  }

  // The time already paid for runs to its end; the next invoice is for `key`. Nothing is charged or refunded now.
  // Stripe bills a price with another length the moment it is put on a subscription, so that change is a schedule.
  private async changeAtRenewal(
    sub: Stripe.Subscription,
    key: string,
    every: Every,
    leaving: boolean,
  ): Promise<CheckoutResult> {
    const item = sub.items.data[0];
    const booked = idOf(sub.schedule);
    if (booked) await this.client.subscriptionSchedules.release(booked);
    const at = periodEndOf(sub);
    const scheduled = { plan: key, label: planOf(key).label, every, at };
    if (every !== everyOfPrice(item.price)) {
      const price = await this.planPrice(key, every);
      if (leaving)
        await this.client.subscriptions.update(sub.id, { cancel_at: '' });
      const s = await this.client.subscriptionSchedules.create({
        from_subscription: sub.id,
      });
      await this.client.subscriptionSchedules.update(s.id, {
        end_behavior: 'release',
        proration_behavior: 'none',
        phases: [
          {
            items: [{ price: item.price.id, quantity: 1 }],
            start_date: s.phases[0].start_date,
            end_date: item.current_period_end,
            proration_behavior: 'none',
          },
          {
            items: [{ price, quantity: 1 }],
            duration:
              every === 'year'
                ? { interval: 'year', interval_count: 1 }
                : {
                    interval: 'month',
                    interval_count: EVERY[every].months,
                  },
            proration_behavior: 'none',
          },
        ],
      });
      await this.sync(await this.client.subscriptions.retrieve(sub.id));
      return { scheduled };
    }
    const updated = await this.client.subscriptions.update(sub.id, {
      // back to the plan they have, at the price they already pay, when only the cancellation is undone
      ...(item.price.metadata.plan !== key && {
        items: [
          { id: item.id, price: await this.planPrice(key, every), quantity: 1 },
        ],
        proration_behavior: 'none' as const,
      }),
      ...(leaving && { cancel_at: '' as const }),
    });
    await this.sync(updated);
    return { scheduled };
  }

  private async open(p: Stripe.Checkout.SessionCreateParams) {
    const s = await this.client.checkout.sessions.create({
      ...p,
      success_url: `${webUrl()}/plans?paid={CHECKOUT_SESSION_ID}`,
      cancel_url: `${webUrl()}/plans`,
    });
    if (!s.url) throw new Error('Stripe returned no checkout URL');
    return { url: s.url };
  }

  /** Stripe's own page for the card, the invoices and cancelling (at the end of the paid month). */
  async portal(userId: string): Promise<{ url: string }> {
    const acc = await this.prisma.creditAccount.findUnique({
      where: { user_id: userId },
      select: { stripe_customer_id: true },
    });
    const customer = acc?.stripe_customer_id;
    if (!stripeReady() || !customer)
      throw new NotFoundException('There is no billing to manage yet.');
    await limited(userId);
    return this.friendly(async () => {
      const s = await this.client.billingPortal.sessions.create({
        customer,
        configuration: await this.portalConfiguration(),
        return_url: `${webUrl()}/plans`,
      });
      return { url: s.url };
    });
  }

  /** Stripe's page for one payment of theirs, with the PDF. A top-up from before invoices has its card receipt. */
  async invoiceUrl(userId: string, paymentId: string): Promise<string | null> {
    const p = await this.prisma.payment.findFirst({
      where: { id: paymentId, user_id: userId },
      select: { id: true },
    });
    if (!p || !stripeReady()) return null;
    return this.friendly(async () => {
      let invoice: string | null = p.id;
      if (!p.id.startsWith('in_')) {
        const s = await this.client.checkout.sessions.retrieve(p.id, {
          expand: ['payment_intent.latest_charge'],
        });
        invoice = idOf(s.invoice);
        if (!invoice) {
          const pi = s.payment_intent as Stripe.PaymentIntent | null;
          return (
            (pi?.latest_charge as Stripe.Charge | null)?.receipt_url ?? null
          );
        }
      }
      return (
        (await this.client.invoices.retrieve(invoice)).hosted_invoice_url ??
        null
      );
    });
  }

  // Ours, not the Dashboard's default: plans are changed on Plato's page, where the token rules live.
  private async portalConfiguration() {
    if (this.portalConfig) return this.portalConfig;
    const tag = 'plato_v1';
    for await (const c of this.client.billingPortal.configurations.list({
      active: true,
      limit: 100,
    }))
      if (c.metadata?.app === tag) return (this.portalConfig = c.id);
    const made = await this.client.billingPortal.configurations.create(
      {
        features: {
          payment_method_update: { enabled: true },
          invoice_history: { enabled: true },
          subscription_cancel: { enabled: true, mode: 'at_period_end' },
          subscription_update: { enabled: false },
        },
        metadata: { app: tag },
      },
      { idempotencyKey: `portal:${tag}` },
    );
    return (this.portalConfig = made.id);
  }

  /**
   * Copies a subscription's state to the account it pays for (what the Plans page says). Never the
   * plan or the tokens. A subscription the account is not on (replaced, or not paid yet) changes nothing.
   */
  async sync(sub: Stripe.Subscription) {
    const userId = sub.metadata.user_id;
    if (!userId) return;
    const where = { user_id: userId, stripe_subscription_id: sub.id };
    if (!LIVE.has(sub.status)) {
      // over: the plan stays until paid_until, then the account goes back to Free by itself
      await this.prisma.creditAccount.updateMany({
        where,
        data: {
          stripe_subscription_id: null,
          stripe_status: null,
          stripe_cancel_at: null,
          stripe_next_plan: null,
          stripe_every: null,
          stripe_next_every: null,
        },
      });
      return;
    }
    const acc = await this.prisma.creditAccount.findFirst({ where });
    if (!acc) return;
    const price = sub.items.data[0]?.price;
    const next = (await this.bookedPrice(sub)) ?? price;
    const nextPlan = next?.metadata.plan ?? null;
    const every = price ? everyOfPrice(price) : 'month';
    const nextEvery = next ? everyOfPrice(next) : every;
    const changes =
      acc.plan !== 'free' && (nextPlan !== acc.plan || nextEvery !== every);
    await this.prisma.creditAccount.updateMany({
      where,
      data: {
        stripe_status: sub.status,
        stripe_cancel_at:
          sub.cancel_at === null ? null : new Date(sub.cancel_at * 1000),
        stripe_next_plan: changes ? nextPlan : null,
        stripe_every: every,
        stripe_next_every: changes ? nextEvery : null,
      },
    });
  }

  /** The price a schedule moves the subscription to when its paid time ends, if one is booked. */
  private async bookedPrice(sub: Stripe.Subscription) {
    const id = idOf(sub.schedule);
    if (!id) return null;
    const s = await this.client.subscriptionSchedules.retrieve(id, {
      expand: ['phases.items.price'],
    });
    const now = Date.now() / 1000;
    const price = s.phases.find((p) => p.start_date > now)?.items[0]?.price;
    return price && typeof price === 'object' && !('deleted' in price)
      ? price
      : null;
  }

  /** Stops the customer's subscriptions started before `sub`: it replaces them. */
  async stopOlder(sub: Stripe.Subscription) {
    for (const s of await this.liveSubscriptions(idOf(sub.customer)!))
      if (s.id !== sub.id && s.created <= sub.created) await this.stop(s.id);
  }

  /** Ends a subscription now, with no refund. Already ended is fine. */
  async stop(id: string) {
    await this.client.subscriptions
      .cancel(id, { prorate: false, invoice_now: false })
      .catch((e: unknown) => {
        if ((e as { code?: string }).code !== 'resource_missing') throw e;
      });
  }

  /** Before an account is deleted or reset: nobody is billed for an account that is gone. Throws if Stripe can't be reached. */
  async stopAll(userId: string) {
    const acc = await this.prisma.creditAccount.findUnique({
      where: { user_id: userId },
      select: { stripe_customer_id: true },
    });
    if (!acc?.stripe_customer_id) return;
    const open = await this.client.checkout.sessions.list({
      customer: acc.stripe_customer_id,
      status: 'open',
      limit: 100,
    });
    for (const s of open.data)
      await this.client.checkout.sessions.expire(s.id).catch(() => undefined);
    for (const s of await this.liveSubscriptions(acc.stripe_customer_id))
      await this.stop(s.id);
  }

  // Stripe's own words ("No such price...") are for the log, not for the seeker.
  private async friendly<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof Stripe.errors.StripeError)) throw e;
      this.logger.error(
        `${e.type} ${e.code ?? ''} (request ${e.requestId ?? '-'}): ${e.message}`,
      );
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: 'payment_failed_to_start',
        message:
          'The payment page could not open. Nothing was charged. Try again in a minute.',
      });
    }
  }
}
