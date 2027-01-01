import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AdminGuard, AdminPage } from '../admin/admin-auth.guard';
import { REQUEST_OPEN_DAYS } from '../credits/plan-requests.service';
import { PrismaService } from '../prisma/prisma.service';
import { OBJECT_ID, PAGE_SIZE, pageOf, parseRange } from '../usage/usage-stats';
import { paymentsMode, received } from './received';

const STATUSES = new Set(['applied', 'review', 'refunded']);
const KINDS = new Set(['plan', 'topup']);

// Admin panel, Payments page: the money Stripe reported, who pays every month, and what waits for the
// team. Read only: a refund or a cancellation is made in Stripe, and its webhook brings it here.
@Controller('admin/payments')
@UseGuards(AdminGuard)
@AdminPage('credits')
export class PaymentsAdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
  ) {
    const range = parseRange(from, to);
    const needle = q?.trim();
    const ids = needle
      ? (
          await this.prisma.user.findMany({
            where: {
              OR: [
                { email: { contains: needle, mode: 'insensitive' } },
                { full_name: { contains: needle, mode: 'insensitive' } },
                ...(OBJECT_ID.test(needle) ? [{ id: needle }] : []),
              ],
            },
            select: { id: true },
            take: 1000,
          })
        ).map((u) => u.id)
      : null;
    const where: Prisma.PaymentWhereInput = {
      // a payment that waits for a decision is shown whatever its date
      ...(status !== 'review' && {
        created_at: { gte: range.from, lt: range.to },
      }),
      ...(status && STATUSES.has(status) && { status }),
      ...(kind && KINDS.has(kind) && { kind }),
      ...(ids && { user_id: { in: ids } }),
    };
    const openSince = new Date(Date.now() - REQUEST_OPEN_DAYS * 86_400_000);
    const [rows, total, money, review, subs, ending, requests] =
      await Promise.all([
        this.prisma.payment.findMany({
          where,
          orderBy: { created_at: 'desc' },
          skip: (pageOf(page) - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
        }),
        this.prisma.payment.count({ where }),
        received(this.prisma, range),
        this.prisma.payment.count({ where: { status: 'review' } }),
        this.prisma.creditAccount.groupBy({
          by: ['stripe_status'],
          where: { stripe_subscription_id: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.creditAccount.count({
          where: {
            stripe_subscription_id: { not: null },
            stripe_cancel_at: { not: null },
          },
        }),
        this.prisma.planRequest.findMany({
          where: { status: 'open', created_at: { gte: openSince } },
          orderBy: { created_at: 'desc' },
          take: PAGE_SIZE,
        }),
      ]);
    const users = await this.prisma.user.findMany({
      where: {
        id: {
          in: [...rows, ...requests]
            .map((r) => r.user_id)
            .filter((x): x is string => !!x),
        },
      },
      select: { id: true, email: true },
    });
    const email = new Map(users.map((u) => [u.id, u.email]));
    const subCount = (ok: (s: string | null) => boolean) =>
      subs
        .filter((s) => ok(s.stripe_status))
        .reduce((n, s) => n + s._count._all, 0);
    return {
      mode: paymentsMode(),
      totals: money,
      review,
      subscriptions: {
        active: subCount((s) => s === 'active' || s === 'trialing'),
        // the card failed: Stripe is still trying
        failing: subCount((s) => s !== 'active' && s !== 'trialing'),
        ending,
      },
      requests: requests.map((r) => ({
        id: r.id,
        userId: r.user_id,
        email: email.get(r.user_id) ?? null,
        kind: r.kind,
        label: r.label,
        every: r.every,
        priceUsd: r.price_usd,
        at: r.created_at,
      })),
      items: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        email: r.user_id ? (email.get(r.user_id) ?? null) : null,
        kind: r.kind,
        key: r.key,
        every: r.every,
        tokens: r.tokens,
        amount: r.amount / 100,
        refunded: r.refunded / 100,
        currency: r.currency,
        status: r.status,
        periodEnd: r.period_end,
        at: r.created_at,
      })),
      total,
    };
  }
}
