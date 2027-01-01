import type { PrismaService } from '../prisma/prisma.service';
import type { Range } from '../usage/usage-stats';

/** off = nothing can be paid; test = Stripe's test key, no real money; live = real cards. */
export function paymentsMode(env = process.env): 'off' | 'test' | 'live' {
  if (
    env.PAYMENTS_PROVIDER?.trim().toLowerCase() !== 'stripe' ||
    !env.STRIPE_SECRET_KEY ||
    !env.STRIPE_WEBHOOK_SECRET
  )
    return 'off';
  return /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY) ? 'live' : 'test';
}

/**
 * Money Stripe reported in the range, in USD (checkout only sells in USD).
 * ponytail: sandbox payments look the same as real ones once stored, so rows made before going live
 * stay in the sum; clear them when the live key goes in.
 */
export async function received(prisma: PrismaService, range: Range) {
  const s = await prisma.payment.aggregate({
    where: { created_at: { gte: range.from, lt: range.to }, currency: 'usd' },
    _sum: { amount: true, refunded: true },
    _count: { _all: true },
  });
  const paid = s._sum.amount ?? 0;
  const back = s._sum.refunded ?? 0;
  return {
    payments: s._count._all,
    receivedUsd: paid / 100,
    refundedUsd: back / 100,
    netUsd: (paid - back) / 100,
  };
}
