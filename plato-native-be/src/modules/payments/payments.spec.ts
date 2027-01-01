import type { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { raw } from 'express';
import Stripe from 'stripe';
import request from 'supertest';
import {
  STRIPE_WEBHOOK_PATH,
  StripeWebhookController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import { paymentsOpen, StripeApi } from './stripe-api';

// ESM only, and the login guard is not under test here
jest.mock('@nestjs/jwt', () => ({ JwtService: class {}, JwtModule: class {} }));

const env = { ...process.env };
beforeEach(() => {
  process.env.PAYMENTS_PROVIDER = 'stripe';
  process.env.STRIPE_SECRET_KEY = 'sk_test_unit';
  process.env.PAYMENTS_TEST_EMAILS = 'owner@test.dev, Second@test.dev';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_unit';
  process.env.FRONTEND_URL = 'https://app.test';
});
afterAll(() => {
  process.env = env;
});

it('with a test key only the listed emails can pay; with a live key everyone can', () => {
  expect(paymentsOpen('Owner@test.dev')).toBe(true);
  expect(paymentsOpen('second@test.dev')).toBe(true);
  for (const e of ['x@test.dev', 'wner@test.dev', '', null, undefined])
    expect(paymentsOpen(e)).toBe(false);
  process.env.PAYMENTS_TEST_EMAILS = '';
  expect(paymentsOpen('owner@test.dev')).toBe(false);
  expect(paymentsOpen('')).toBe(false);
  process.env.STRIPE_SECRET_KEY = 'sk_live_unit';
  expect(paymentsOpen('x@test.dev')).toBe(true);
});

it('payment is open only with the switch and both keys', () => {
  process.env.STRIPE_SECRET_KEY = 'sk_live_unit';
  expect(paymentsOpen()).toBe(true);
  process.env.PAYMENTS_PROVIDER = '';
  expect(paymentsOpen()).toBe(false);
  process.env.PAYMENTS_PROVIDER = 'stripe';
  process.env.STRIPE_WEBHOOK_SECRET = '';
  expect(paymentsOpen()).toBe(false);
});

// The real route, parser order and signature check of main.ts; only what the event leads to is faked.
describe('the webhook', () => {
  let app: INestApplication;
  const handle = jest.fn();
  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [StripeWebhookController],
      providers: [
        { provide: StripeApi, useValue: new StripeApi({} as never) },
        { provide: PaymentsService, useValue: { handle } },
      ],
    }).compile();
    const nest = mod.createNestApplication<NestExpressApplication>();
    nest.useLogger(false);
    nest.use(STRIPE_WEBHOOK_PATH, raw({ type: () => true, limit: '1mb' }));
    nest.useBodyParser('json', { limit: '12mb' });
    app = await nest.init();
  });
  afterAll(() => app.close());
  beforeEach(() => handle.mockReset());

  const body = '{ "id": "evt_1",  "object": "event", "type": "invoice.paid" }'; // odd spacing: the exact bytes count
  const sign = (payload: string, secret = 'whsec_unit') =>
    new Stripe('sk_test_unit').webhooks.generateTestHeaderString({
      payload,
      secret,
    });
  const send = (payload: string, signature?: string) => {
    const r = request(app.getHttpServer() as Server)
      .post(STRIPE_WEBHOOK_PATH)
      .set('content-type', 'application/json');
    if (signature) r.set('stripe-signature', signature);
    return r.send(payload);
  };

  it('a signed event is handled', async () => {
    await send(body, sign(body)).expect(200);
    expect(handle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'evt_1' }),
    );
  });

  it('unsigned, signed by someone else, or changed on the way: refused, nothing happens', async () => {
    await send(body).expect(400);
    await send(body, sign(body, 'whsec_other')).expect(400);
    await send(body.replace('evt_1', 'evt_2'), sign(body)).expect(400);
    expect(handle).not.toHaveBeenCalled();
  });

  it('a failure answers 500, so Stripe sends it again', async () => {
    handle.mockRejectedValue(new Error('db down'));
    await send(body, sign(body)).expect(500);
  });

  it('without keys the route is not there', async () => {
    process.env.STRIPE_SECRET_KEY = '';
    await send(body, sign(body)).expect(404);
  });
});

describe('PaymentsService', () => {
  const end = 1_798_761_600;
  const setup = () => {
    const sub = {
      id: 'sub_1',
      status: 'active',
      metadata: { user_id: 'u1' } as Record<string, string>,
    };
    const invoice = {
      id: 'in_1',
      status: 'paid',
      amount_paid: 1500,
      currency: 'usd',
      billing_reason: 'subscription_create',
      parent: { subscription_details: { subscription: 'sub_1' } },
      lines: {
        data: [
          {
            parent: {
              type: 'subscription_item_details',
              subscription_item_details: { proration: false },
            },
            period: { end },
            pricing: { price_details: { price: 'price_1' } },
          },
        ],
      },
    };
    const session = {
      id: 'cs_1',
      status: 'complete',
      payment_status: 'paid',
      amount_total: 600,
      currency: 'usd',
      payment_intent: 'pi_1',
      metadata: { user_id: 'u1', kind: 'topup', key: 'small', tokens: '5000' },
    };
    const client = {
      checkout: {
        sessions: { retrieve: jest.fn(() => Promise.resolve(session)) },
      },
      invoices: { retrieve: jest.fn(() => Promise.resolve(invoice)) },
      subscriptions: { retrieve: jest.fn(() => Promise.resolve(sub)) },
      prices: {
        retrieve: jest.fn(() =>
          Promise.resolve({
            metadata: { plan: 'pro' },
            recurring: { interval: 'month', interval_count: 3 },
          }),
        ),
      },
      charges: {
        retrieve: jest.fn(() =>
          Promise.resolve({
            payment_intent: 'pi_9',
            amount_refunded: 1500,
            refunded: true,
          }),
        ),
      },
      invoicePayments: {
        list: jest.fn(() => Promise.resolve({ data: [{ invoice: 'in_1' }] })),
      },
    };
    const stripe = {
      client,
      sync: jest.fn(),
      stop: jest.fn(),
      stopOlder: jest.fn(),
    };
    const credits = {
      paid: jest.fn(() => Promise.resolve('applied')),
      recordForReview: jest.fn(() => Promise.resolve('review')),
      refunded: jest.fn(() => Promise.resolve('sub_1')),
    };
    const prisma = {
      user: {
        findUnique: jest.fn((): Promise<unknown> =>
          Promise.resolve({ id: 'u1' }),
        ),
      },
      payment: { findFirst: jest.fn(() => Promise.resolve(null)) },
    };
    const mail = { send: jest.fn(() => Promise.resolve(true)) };
    process.env.SUPER_ADMIN_EMAIL = 'admin@test.dev';
    const svc = new PaymentsService(
      stripe as never,
      credits as never,
      prisma as never,
      mail as never,
    );
    jest.spyOn(svc['logger'], 'error').mockImplementation();
    jest.spyOn(svc['logger'], 'log').mockImplementation();
    const event = (type: string, id: string) =>
      svc.handle({ type, data: { object: { id } } } as never);
    return { svc, stripe, credits, prisma, mail, sub, session, invoice, event };
  };

  it('a paid invoice gives the plan its price names, until the end of the paid month, then stops the plan it replaces', async () => {
    const t = setup();
    await t.event('invoice.paid', 'in_1');
    expect(t.credits.paid).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        id: 'in_1',
        kind: 'plan',
        key: 'pro',
        amount: 1500,
        subscriptionId: 'sub_1',
        every: 'quarter',
        periodEnd: new Date(end * 1000),
      }),
    );
    expect(t.stripe.stopOlder).toHaveBeenCalledWith(t.sub);
    t.invoice.billing_reason = 'subscription_cycle';
    t.stripe.stopOlder.mockClear();
    await t.event('invoice.paid', 'in_1');
    expect(t.stripe.stopOlder).not.toHaveBeenCalled();
  });

  it('an unpaid session or invoice gives nothing', async () => {
    const t = setup();
    t.session.payment_status = 'unpaid';
    t.invoice.status = 'open';
    await t.event('checkout.session.completed', 'cs_1');
    await t.event('invoice.paid', 'in_1');
    expect(t.credits.paid).not.toHaveBeenCalled();
  });

  it('money for a deleted account or a stopped subscription is kept for the team, with an email', async () => {
    const t = setup();
    t.prisma.user.findUnique.mockResolvedValueOnce(null);
    await t.event('checkout.session.completed', 'cs_1');
    expect(t.credits.recordForReview).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ id: 'cs_1' }),
    );
    t.sub.status = 'canceled';
    await t.event('invoice.paid', 'in_1');
    expect(t.credits.recordForReview).toHaveBeenLastCalledWith(
      'u1',
      expect.objectContaining({ id: 'in_1' }),
    );
    expect(t.credits.paid).not.toHaveBeenCalled();
    expect(t.mail.send).toHaveBeenCalledTimes(2);
  });

  it('a refund finds the month it paid for and stops the subscription', async () => {
    const t = setup();
    await t.event('charge.refunded', 'ch_1');
    expect(t.credits.refunded).toHaveBeenCalledWith('in_1', 1500, true);
    expect(t.stripe.stop).toHaveBeenCalledWith('sub_1');
  });

  it("confirm applies the seeker's own payment only", async () => {
    const t = setup();
    expect(await t.svc.confirm('u1', 'cs_1')).toEqual({
      status: 'done',
      kind: 'topup',
      label: '5,000 tokens',
      tokens: 5000,
    });
    await expect(t.svc.confirm('u2', 'cs_1')).rejects.toThrow(
      'No such payment',
    );
    expect(t.credits.paid).toHaveBeenCalledTimes(1);
  });
});

describe('StripeApi.checkout', () => {
  let n = 0;
  const setup = (over: {
    acc?: Record<string, unknown>;
    sub?: Record<string, unknown>;
  }) => {
    const acc = {
      id: 'a1',
      plan: 'free',
      stripe_customer_id: 'cus_1',
      stripe_subscription_id: null,
      stripe_next_plan: null,
      ...over.acc,
    };
    const subs = over.sub
      ? [
          {
            id: 'sub_1',
            status: 'active',
            created: 1,
            customer: 'cus_1',
            cancel_at: null,
            metadata: { user_id: 'u1' },
            items: {
              data: [
                {
                  id: 'si_1',
                  current_period_end: 1_798_761_600,
                  current_period_start: 1_796_083_200,
                  price: {
                    id: 'price_now',
                    metadata: { plan: 'max' },
                    recurring: { interval: 'month', interval_count: 1 },
                  },
                },
              ],
            },
            ...over.sub,
          },
        ]
      : [];
    const api = new StripeApi({
      creditAccount: {
        findUniqueOrThrow: () => Promise.resolve(acc),
        findUnique: () => Promise.resolve(acc),
        findFirst: () => Promise.resolve(acc),
        updateMany: () => Promise.resolve({ count: 1 }),
      },
    } as never);
    const client = {
      subscriptions: {
        list: jest.fn(() => Promise.resolve({ data: subs })),
        update: jest.fn(() => Promise.resolve(subs[0])),
        retrieve: jest.fn(() => Promise.resolve(subs[0])),
        cancel: jest.fn(() => Promise.resolve({})),
      },
      subscriptionSchedules: {
        create: jest.fn(() =>
          Promise.resolve({
            id: 'sched_1',
            phases: [{ start_date: 1_796_083_200 }],
          }),
        ),
        update: jest.fn(() => Promise.resolve({})),
        release: jest.fn(() => Promise.resolve({})),
      },
      prices: {
        list: jest.fn(() => Promise.resolve({ data: [{ id: 'price_x' }] })),
      },
      checkout: {
        sessions: {
          list: jest.fn(() =>
            Promise.resolve({ data: [{ id: 'cs_old', mode: 'subscription' }] }),
          ),
          expire: jest.fn(() => Promise.resolve({})),
          create: jest.fn(() => Promise.resolve({ url: 'https://pay.test' })),
        },
      },
    };
    (api as unknown as { stripe: unknown }).stripe = client;
    return { api, client, user: `u${++n}` };
  };

  it('a top-up is sold with an invoice', async () => {
    const { api, client, user } = setup({});
    await api.checkout(user, { pack: 'small' });
    expect(client.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'payment',
        invoice_creation: expect.objectContaining({ enabled: true }) as object,
      }),
    );
  });

  it("an invoice opens for the one who paid, and never for someone else's payment", async () => {
    const retrieve = jest.fn(() =>
      Promise.resolve({ hosted_invoice_url: 'https://inv.test' }),
    );
    const api = new StripeApi({
      payment: {
        findFirst: ({ where }: { where: { id: string; user_id: string } }) =>
          Promise.resolve(where.user_id === 'u1' ? { id: where.id } : null),
      },
    } as never);
    (api as unknown as { stripe: unknown }).stripe = { invoices: { retrieve } };
    expect(await api.invoiceUrl('u1', 'in_1')).toBe('https://inv.test');
    expect(await api.invoiceUrl('u2', 'in_1')).toBeNull();
    expect(retrieve).toHaveBeenCalledTimes(1);
  });

  it('a first plan opens the payment page and closes an older open one', async () => {
    const { api, client, user } = setup({});
    expect(await api.checkout(user, { plan: 'pro' })).toEqual({
      url: 'https://pay.test',
    });
    expect(client.checkout.sessions.expire).toHaveBeenCalledWith('cs_old');
    expect(client.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'subscription',
        customer: 'cus_1',
        line_items: [{ quantity: 1, price: 'price_x' }],
        success_url: 'https://app.test/plans?paid={CHECKOUT_SESSION_ID}',
      }),
    );
  });

  it('a cheaper plan is booked for the next renewal, with nothing charged now', async () => {
    const { api, client, user } = setup({
      acc: { plan: 'max', stripe_subscription_id: 'sub_1' },
      sub: {},
    });
    expect(await api.checkout(user, { plan: 'pro' })).toMatchObject({
      scheduled: { plan: 'pro', at: new Date(1_798_761_600_000) },
    });
    expect(client.subscriptions.update).toHaveBeenCalledWith('sub_1', {
      items: [{ id: 'si_1', price: 'price_x', quantity: 1 }],
      proration_behavior: 'none',
    });
    expect(client.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('a dearer plan is a new payment', async () => {
    const { api, client, user } = setup({
      acc: { plan: 'pro', stripe_subscription_id: 'sub_1' },
      sub: {},
    });
    expect(await api.checkout(user, { plan: 'max' })).toHaveProperty('url');
    expect(client.subscriptions.update).not.toHaveBeenCalled();
  });

  it('the same plan for longer is paid now, at its own Stripe price', async () => {
    const { api, client, user } = setup({
      acc: { plan: 'max', stripe_subscription_id: 'sub_1' },
      sub: {},
    });
    expect(
      await api.checkout(user, { plan: 'max', every: 'quarter' }),
    ).toHaveProperty('url');
    expect(client.prices.list).toHaveBeenCalledWith(
      expect.objectContaining({
        lookup_keys: ['plato_plan_max_quarter_usd_14700'],
      }),
    );
    expect(client.subscriptionSchedules.create).not.toHaveBeenCalled();
  });

  it('a cheaper plan with another length is a schedule: the paid time runs out first, nothing is charged now', async () => {
    const { api, client, user } = setup({
      acc: { plan: 'max', stripe_subscription_id: 'sub_1' },
      sub: { schedule: 'sched_old' },
    });
    (api as unknown as { bookedPrice: unknown }).bookedPrice = () =>
      Promise.resolve(null);
    expect(
      await api.checkout(user, { plan: 'pro', every: 'quarter' }),
    ).toMatchObject({
      scheduled: {
        plan: 'pro',
        every: 'quarter',
        at: new Date(1_798_761_600_000),
      },
    });
    expect(client.subscriptionSchedules.release).toHaveBeenCalledWith(
      'sched_old',
    );
    expect(client.subscriptions.update).not.toHaveBeenCalled();
    expect(client.subscriptionSchedules.update).toHaveBeenCalledWith(
      'sched_1',
      expect.objectContaining({
        end_behavior: 'release',
        phases: [
          expect.objectContaining({
            items: [{ price: 'price_now', quantity: 1 }],
            end_date: 1_798_761_600,
          }),
          expect.objectContaining({
            items: [{ price: 'price_x', quantity: 1 }],
            duration: { interval: 'month', interval_count: 3 },
          }),
        ],
      }),
    );
  });

  it('choosing the plan being cancelled keeps it at the price already agreed', async () => {
    const { api, client, user } = setup({
      acc: { plan: 'max', stripe_subscription_id: 'sub_1' },
      sub: { cancel_at: 1_798_761_600 },
    });
    await api.checkout(user, { plan: 'max' });
    expect(client.subscriptions.update).toHaveBeenCalledWith('sub_1', {
      cancel_at: '',
    });
  });

  it('no second charge: same plan, a failed card, or a payment still being applied', async () => {
    const mine = { plan: 'max', stripe_subscription_id: 'sub_1' };
    for (const [over, says] of [
      [{ acc: mine, sub: {} }, 'already on'],
      [{ acc: mine, sub: { status: 'past_due' } }, 'Update your card'],
      [{ sub: {} }, 'still being set up'],
    ] as const) {
      const { api, client, user } = setup(over);
      await expect(api.checkout(user, { plan: 'max' })).rejects.toThrow(says);
      expect(client.checkout.sessions.create).not.toHaveBeenCalled();
    }
  });

  it('deleting an account closes open payment pages and stops what still bills', async () => {
    const { api, client, user } = setup({ sub: { status: 'past_due' } });
    await api.stopAll(user);
    expect(client.checkout.sessions.expire).toHaveBeenCalledWith('cs_old');
    expect(client.subscriptions.cancel).toHaveBeenCalledWith(
      'sub_1',
      expect.objectContaining({ prorate: false }),
    );
    client.subscriptions.list.mockRejectedValueOnce(new Error('offline'));
    await expect(api.stopAll(user)).rejects.toThrow('offline');
  });
});
