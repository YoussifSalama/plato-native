import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { actionEmail } from '../mail/action-email';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  EVERY,
  type Every,
  everyOf,
  planOf,
  priceOf,
  topupOf,
} from './credit-prices';

/** A request still counts as open (no second one, the button says "Request sent") this long. */
export const REQUEST_OPEN_DAYS = 14;
const OPEN_MS = REQUEST_OPEN_DAYS * 86_400_000;

export type RequestItem = { plan: string; every?: Every } | { pack: string };
export type PlanRequestView = {
  id: string;
  kind: 'plan' | 'topup';
  key: string;
  /** plans: how it would be paid */
  every: Every | null;
  label: string;
  tokens: number;
  priceUsd: number;
  at: Date;
};

type Row = {
  id: string;
  kind: string;
  key: string;
  every?: string | null;
  label: string;
  tokens: number;
  price_usd: number;
  created_at: Date;
};
const view = (r: Row): PlanRequestView => ({
  id: r.id,
  kind: r.kind === 'topup' ? 'topup' : 'plan',
  key: r.key,
  every: r.kind === 'topup' ? null : everyOf(r.every),
  label: r.label,
  tokens: r.tokens,
  priceUsd: r.price_usd,
  at: r.created_at,
});
const kindKey = (item: RequestItem) =>
  'plan' in item
    ? { kind: 'plan', key: item.plan }
    : { kind: 'topup', key: item.pack };

// Upgrade and Buy while online payment is closed: the request is kept (plan_requests), the super
// admins get one email per new request, and the team sets it up by hand (admin Credits page:
// set plan / record top-up, which closes it). Asking again for the same thing returns the open
// request, with no second email.
@Injectable()
export class PlanRequestsService {
  private readonly logger = new Logger('PlanRequests');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  private openWhere(userId: string, now: Date) {
    return {
      user_id: userId,
      status: 'open',
      created_at: { gte: new Date(now.getTime() - OPEN_MS) },
    };
  }

  /** The seeker's open requests, newest first (a handful at most: one per item). */
  async list(userId: string, now = new Date()) {
    const rows = await this.prisma.planRequest.findMany({
      where: this.openWhere(userId, now),
      orderBy: { created_at: 'desc' },
      take: 20,
    });
    return { items: rows.map(view) };
  }

  /** Records the request (or finds the open one) and tells the team about a new one. The item is already validated. */
  async open(userId: string, item: RequestItem, now = new Date()) {
    const { kind, key } = kindKey(item);
    const every = 'plan' in item ? everyOf(item.every) : null;
    const same = await this.prisma.planRequest.findFirst({
      where: { ...this.openWhere(userId, now), kind, key },
      orderBy: { created_at: 'desc' },
    });
    if (same && (!every || everyOf(same.every) === every))
      return { request: view(same), duplicate: true };
    // one plan at a time: asking for Max after Pro replaces the Pro request
    if (kind === 'plan')
      await this.prisma.planRequest.updateMany({
        where: { user_id: userId, status: 'open', kind: 'plan' },
        data: { status: 'superseded', closed_at: now },
      });
    const p =
      kind === 'plan'
        ? {
            label: planOf(key).label,
            tokens: planOf(key).monthly,
            priceUsd: priceOf(planOf(key), every!) ?? planOf(key).priceUsd,
          }
        : {
            label: topupOf(key)!.label,
            tokens: topupOf(key)!.tokens,
            priceUsd: topupOf(key)!.priceUsd,
          };
    const row = await this.prisma.planRequest.create({
      data: {
        user_id: userId,
        kind,
        key,
        every,
        label: p.label,
        tokens: p.tokens,
        price_usd: p.priceUsd,
      },
    });
    this.logger.log(`${kind} request from user ${userId}: ${key}`);
    await this.notify(userId, view(row)).catch((e: Error) =>
      this.logger.warn(`request email not sent: ${e.message}`),
    );
    return { request: view(row), duplicate: false };
  }

  /** The seeker's Undo. Only their own open request. */
  async cancel(userId: string, id: string, now = new Date()) {
    if (!/^[0-9a-f]{24}$/.test(id))
      throw new NotFoundException('No such request');
    const { count } = await this.prisma.planRequest.updateMany({
      where: { id, user_id: userId, status: 'open' },
      data: { status: 'cancelled', closed_at: now },
    });
    if (!count) throw new NotFoundException('No such request');
    return { ok: true };
  }

  /** The team set it up (admin set plan / recorded a top-up): the matching open request is done. */
  async fulfil(userId: string, item: RequestItem, now = new Date()) {
    const { kind, key } = kindKey(item);
    await this.prisma.planRequest.updateMany({
      where: { user_id: userId, status: 'open', kind, key },
      data: { status: 'done', closed_at: now },
    });
  }

  // One email to every super admin (SUPER_ADMIN_EMAIL, a comma list), like the admin alerts.
  // Mail off (no SendGrid in dev) only logs.
  private async notify(userId: string, r: PlanRequestView) {
    const to = (process.env.SUPER_ADMIN_EMAIL ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (!to.length) return;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    const what =
      r.kind === 'plan'
        ? `the ${r.label} plan ($${r.priceUsd} ${EVERY[everyOf(r.every)].per}, ${r.tokens.toLocaleString('en-US')} tokens a month)`
        : `${r.tokens.toLocaleString('en-US')} tokens ($${r.priceUsd}, one time)`;
    const base = (process.env.ADMIN_URL ?? '').replace(/\/+$/, '');
    const email = user?.email ?? userId;
    await Promise.all(
      to.map((addr) =>
        this.mail.send({
          to: addr,
          ...actionEmail({
            subject: `Plato: ${email} asked for ${r.kind === 'plan' ? r.label : 'a top-up'}`,
            name: '',
            lines: [
              `${email} asked for ${what}.`,
              'Online payment is not open yet: email them to set it up, then set the plan or record the top-up on the Credits page.',
            ],
            button: 'Open Credits',
            url: base ? `${base}/credits` : 'https://platohiring.com',
            footer: 'Sent by Plato once per request.',
          }),
          category: 'plan-requests',
        }),
      ),
    );
  }
}
