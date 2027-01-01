import { paymentsMode, received } from './received';

const env = (key?: string) =>
  ({
    PAYMENTS_PROVIDER: 'stripe',
    STRIPE_WEBHOOK_SECRET: 'x',
    ...(key && { STRIPE_SECRET_KEY: key }),
  }) as NodeJS.ProcessEnv;

it('payments are off, test (no real money) or live', () => {
  expect(paymentsMode({})).toBe('off');
  expect(paymentsMode(env())).toBe('off');
  expect(paymentsMode(env('sk_test_1'))).toBe('test');
  expect(paymentsMode(env('sk_live_1'))).toBe('live');
  expect(paymentsMode(env('rk_live_1'))).toBe('live');
});

it('net = received - refunded, from cents', async () => {
  const prisma = {
    payment: {
      aggregate: jest.fn().mockResolvedValue({
        _sum: { amount: 3800, refunded: 1900 },
        _count: { _all: 2 },
      }),
    },
  };
  expect(
    await received(prisma as never, { from: new Date(0), to: new Date() }),
  ).toEqual({ payments: 2, receivedUsd: 38, refundedUsd: 19, netUsd: 19 });
});
