import {
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type Stripe from 'stripe';
import { EVERY, everyOf, planOf } from '../credits/credit-prices';
import { CreditsService, type PaymentIn } from '../credits/credits.service';
import { actionEmail } from '../mail/action-email';
import { MailService } from '../mail/mail.service';
import { type Notice, NoticesService } from '../notifications/notices.service';
import { PrismaService } from '../prisma/prisma.service';
import { dayWords } from '../reminders/reminder-rules';
import { everyOfPrice, StripeApi } from './stripe-api';

const idOf = (x: string | { id: string } | null | undefined) =>
  typeof x === 'string' ? x : (x?.id ?? null);

export type Confirmed = {
  status: 'done' | 'processing';
  kind: 'plan' | 'topup';
  label: string;
  tokens: number;
};

// What Stripe reports becomes a plan or tokens here, and nowhere else. An event only says "look at
// this": the object is read again from Stripe, so an old, repeated or out-of-order event does no harm,
// and each payment is applied once (its id is the payments row's id). Anything thrown answers 500 and
// Stripe sends the event again, for up to three days.
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');

  constructor(
    private readonly stripe: StripeApi,
    private readonly credits: CreditsService,
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    @Optional() private readonly notices?: NoticesService,
  ) {}

  async handle(event: Stripe.Event) {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        await this.fulfil(
          await this.stripe.client.checkout.sessions.retrieve(
            event.data.object.id,
          ),
        );
        return;
      case 'invoice.paid':
        if (event.data.object.id) await this.invoicePaid(event.data.object.id);
        return;
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await this.subscriptionChanged(event.data.object.id);
        return;
      case 'charge.refunded':
        await this.refunded(event.data.object.id);
        return;
      case 'charge.dispute.created':
        await this.alert(
          'a payment is disputed',
          `Dispute ${event.data.object.id}. Answer it in the Stripe Dashboard before its deadline. The seeker's tokens were not changed.`,
        );
        return;
    }
  }

  private async subscriptionChanged(id: string) {
    const sub = await this.stripe.client.subscriptions.retrieve(id);
    await this.stripe.sync(sub);
    if (sub.status !== 'past_due' || !sub.metadata.user_id) return;
    // once per unpaid bill, however often Stripe tries the card again
    await this.tell(sub.metadata.user_id, {
      key: `pastdue:${idOf(sub.latest_invoice) ?? sub.id}`,
      kind: 'account',
      status: 'PAYMENT_FAILED',
      tone: 'warning',
      title: "Your payment didn't go through",
      body: 'Update your card to keep your plan.',
      href: '/plans',
      mail: {
        subject: "Your Plato payment didn't go through",
        lines: [
          "Your bank didn't accept the payment for your Plato plan.",
          'Update your card and we will try again. Your tokens stay where they are.',
        ],
        button: 'Update my card',
        href: '/plans',
        category: 'payments',
        always: true,
      },
    });
  }

  private async tell(userId: string, n: Notice) {
    if (!this.notices) return;
    // The money is already handled: news that can't be told must not make Stripe send the event again.
    try {
      const seeker = await this.prisma.jobSeeker.findUnique({
        where: { user_id: userId },
        select: { id: true },
      });
      if (seeker) await this.notices.tell(seeker.id, n);
    } catch (e) {
      this.logger.warn(`${n.key} not told: ${(e as Error).name}`);
    }
  }

  /** The seeker is back from Stripe's page: apply the payment now instead of waiting for the webhook. */
  async confirm(userId: string, sessionId: string): Promise<Confirmed> {
    const s = await this.stripe.client.checkout.sessions
      .retrieve(sessionId)
      .catch(() => null);
    if (!s || s.metadata?.user_id !== userId)
      throw new NotFoundException('No such payment');
    const done = await this.fulfil(s);
    const plan = s.metadata.kind === 'plan';
    const p = planOf(s.metadata.key);
    const tokens = plan ? p.monthly : Number(s.metadata.tokens);
    return {
      status: done ? 'done' : 'processing',
      kind: plan ? 'plan' : 'topup',
      label: plan ? p.label : `${tokens.toLocaleString('en-US')} tokens`,
      tokens,
    };
  }

  /** What the seeker paid, newest first, ten a page; `before` = the last one's date. */
  async list(userId: string, before?: Date) {
    const rows = await this.prisma.payment.findMany({
      where: { user_id: userId, ...(before && { created_at: { lt: before } }) },
      orderBy: { created_at: 'desc' },
      take: 11,
    });
    const page = rows.slice(0, 10);
    return {
      items: page.map((p) => ({
        id: p.id,
        label:
          p.kind === 'plan'
            ? `${planOf(p.key).label} plan, ${EVERY[everyOf(p.every)].words}`
            : `${p.tokens.toLocaleString('en-US')} tokens`,
        amount: p.amount,
        refunded: p.refunded,
        currency: p.currency,
        status: p.status,
        at: p.created_at,
      })),
      nextBefore: rows.length > 10 ? page[9].created_at : null,
    };
  }

  /** True once the session's payment is applied; false while the money is on its way. */
  private async fulfil(s: Stripe.Checkout.Session): Promise<boolean> {
    const m = s.metadata ?? {};
    if (!m.user_id || !m.kind) return false; // not one of ours
    if (s.status !== 'complete' || s.payment_status === 'unpaid') return false;
    if (m.kind === 'plan') {
      const invoice = idOf(s.invoice);
      return invoice ? this.invoicePaid(invoice) : false;
    }
    const invoiceId = idOf(s.invoice);
    const inv = invoiceId
      ? await this.stripe.client.invoices.retrieve(invoiceId).catch(() => null)
      : null;
    await this.apply(
      m.user_id,
      {
        id: s.id,
        kind: 'topup',
        key: m.key,
        tokens: Number(m.tokens),
        amount: s.amount_total ?? 0,
        currency: s.currency ?? 'usd',
        paymentIntent: idOf(s.payment_intent),
      },
      false,
      inv,
    );
    return true;
  }

  /** A plan's month (or 3 months, or year) is paid: the first one, a renewal, or one Stripe collected late. */
  private async invoicePaid(id: string): Promise<boolean> {
    const inv = await this.stripe.client.invoices.retrieve(id);
    const subId = idOf(inv.parent?.subscription_details?.subscription);
    if (!subId || inv.status !== 'paid') return false;
    const sub = await this.stripe.client.subscriptions.retrieve(subId);
    const userId = sub.metadata.user_id;
    if (!userId) return false; // not one of ours
    // the month being paid for, and the plan it was billed at (the subscription may already point at the next one)
    const line = inv.lines.data
      .filter(
        (l) =>
          l.parent?.type === 'subscription_item_details' &&
          !l.parent.subscription_item_details?.proration,
      )
      .sort((a, b) => b.period.end - a.period.end)[0];
    const priceId = idOf(line?.pricing?.price_details?.price);
    if (!line || !priceId) return false;
    const price = await this.stripe.client.prices.retrieve(priceId);
    const key = price.metadata.plan;
    if (!key) return false;
    await this.apply(
      userId,
      {
        id: inv.id,
        kind: 'plan',
        key,
        tokens: planOf(key).monthly,
        amount: inv.amount_paid,
        currency: inv.currency,
        subscriptionId: sub.id,
        every: everyOfPrice(price),
        periodEnd: new Date(line.period.end * 1000),
      },
      // stopped before this payment arrived (replaced, refunded): nothing to give it to
      sub.status === 'canceled' || sub.status === 'incomplete_expired',
      inv,
    );
    // Both are safe to repeat, so a retry finishes what an earlier attempt could not.
    if (inv.billing_reason === 'subscription_create' && sub.status === 'active')
      await this.stripe.stopOlder(sub);
    await this.stripe.sync(sub);
    return true;
  }

  private async apply(
    userId: string,
    p: PaymentIn,
    orphan = false,
    inv: Stripe.Invoice | null = null,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    const result =
      !user || orphan
        ? await this.credits.recordForReview(user ? userId : null, p)
        : await this.credits.paid(userId, p);
    if (result === 'applied') {
      this.logger.log(`${p.id}: ${p.kind} ${p.key} for user ${userId}`);
      const plan = p.kind === 'plan' ? planOf(p.key).label : null;
      const tokens = p.tokens.toLocaleString('en-US');
      const every = everyOf(p.every);
      await this.tell(userId, {
        key: `paid:${p.id}`,
        kind: 'account',
        status: 'PAID',
        tone: 'success',
        title: plan ? `Your ${plan} plan is paid` : 'Your tokens are here',
        body: `${tokens} tokens were added to your account.`,
        href: '/plans',
        mail: {
          subject: plan
            ? `Your Plato ${plan} plan is paid`
            : 'Your Plato tokens are here',
          lines: [
            `Thank you. We received your payment of ${(p.amount / 100).toFixed(2)} ${p.currency.toUpperCase()}.`,
            `What you bought: ${plan ? `${plan} plan, ${EVERY[every].words}, ${tokens} tokens${every === 'month' ? '' : ' every month'}` : `${tokens} tokens, they never expire`}.`,
            `Date: ${dayWords(new Date())}.`,
            ...(inv?.number ? [`Invoice number: ${inv.number}.`] : []),
            ...(p.periodEnd
              ? [
                  `Your plan renews on ${dayWords(p.periodEnd)}. You can change or cancel it any time.`,
                ]
              : []),
          ],
          button: 'View and download invoice',
          href: inv?.hosted_invoice_url ?? '/plans#payments',
          category: 'payments',
          always: true,
        },
      });
    }
    if (result === 'review')
      await this.alert(
        'a payment needs a look',
        `${p.id}: ${(p.amount / 100).toFixed(2)} ${p.currency.toUpperCase()} was paid for ${p.key}, but ${user ? 'the subscription was already stopped or that month was already covered' : 'the account no longer exists'}. Nothing was given. Refund it in the Stripe Dashboard, or add the tokens on the Credits page.`,
      );
  }

  /** A refund made in the Stripe Dashboard. A full one takes back what the payment gave; a partial one is only noted. */
  private async refunded(chargeId: string) {
    const c = await this.stripe.client.charges.retrieve(chargeId);
    const pi = idOf(c.payment_intent);
    if (!pi) return;
    const direct = await this.prisma.payment.findFirst({
      where: { payment_intent: pi },
    });
    let id = direct?.id;
    if (!id) {
      const paid = await this.stripe.client.invoicePayments.list({
        payment: { type: 'payment_intent', payment_intent: pi },
        limit: 1,
      });
      id = idOf(paid.data[0]?.invoice) ?? undefined;
    }
    if (!id) return;
    const stop = await this.credits.refunded(id, c.amount_refunded, c.refunded);
    // the refunded month was the running one: no next month either
    if (stop) await this.stripe.stop(stop);
    // last, and never in the way of stopping the subscription above
    const p = await this.prisma.payment
      .findFirst({ where: { id } })
      .catch(() => null);
    if (p?.user_id) {
      const money = `${(c.amount_refunded / 100).toFixed(2)} ${c.currency.toUpperCase()}`;
      await this.tell(p.user_id, {
        // the amount is in the key: a second partial refund is news again
        key: `refund:${c.id}:${c.amount_refunded}`,
        kind: 'account',
        status: 'REFUNDED',
        tone: 'info',
        title: 'Your payment was refunded',
        body: `${money} is on its way back to your card.`,
        href: '/plans',
        mail: {
          subject: 'Your Plato payment was refunded',
          lines: [
            `${money} is on its way back to the card you paid with. Banks usually take 5 to 10 days to show it.`,
            ...(c.refunded
              ? ['What was left of the tokens from that payment was removed.']
              : []),
          ],
          button: 'See my plan',
          href: '/plans',
          category: 'payments',
          always: true,
        },
      });
    }
  }

  // One email to the super admins, like a plan request. Mail off only logs.
  private async alert(what: string, detail: string) {
    this.logger.error(`${what}: ${detail}`);
    const to = (process.env.SUPER_ADMIN_EMAIL ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await Promise.all(
      to.map((addr) =>
        this.mail
          .send({
            to: addr,
            ...actionEmail({
              subject: `Plato: ${what}`,
              name: '',
              lines: [detail],
              button: 'Open Stripe',
              url: 'https://dashboard.stripe.com/payments',
              footer: 'Sent by Plato to the super admins.',
            }),
            category: 'payments',
          })
          .catch(() => false),
      ),
    );
  }
}
