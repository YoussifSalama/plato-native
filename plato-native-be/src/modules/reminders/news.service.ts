import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { AccountService } from '../auth/account.service';
import { planOf } from '../credits/credit-prices';
import { job, jobFailed } from '../health/jobs';
import { type Notice, NoticesService } from '../notifications/notices.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  batchNews,
  DAY,
  dayWords,
  ledgerNews,
  type News,
  tokensNews,
} from './reminder-rules';

const EVERY_MS = 5 * 60_000;
// How far back a sweep looks. Each thing has its own key, so looking twice never tells twice; this only bounds what a
// server that was down catches up on.
const BACK_MS = 6 * 3_600_000;
// A round still moving is not over: the extension may be about to add to it.
const QUIET_MS = 10 * 60_000;
const MAX = 2000;
const OVER = [
  'SUBMITTED_CONFIRMED',
  'SUBMITTED_ATTESTED',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
];

// Tells a seeker what happened while they were away, read from the rows themselves: tokens and plans (the ledger has
// every movement, whoever made it), a plan about to end, tokens running out, a round of applications that finished,
// and an email address never confirmed.
@Injectable()
export class NewsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('News');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notices: NoticesService,
    private readonly account: AccountService,
  ) {}

  onModuleInit() {
    // Like the reminders: never from a developer's machine by accident.
    if (process.env.NODE_ENV !== 'production' && process.env.REMINDERS !== 'on')
      return;
    this.timer = setInterval(
      job('news', EVERY_MS, () => this.run()),
      EVERY_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async run(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      // One that fails must not silence the others.
      for (const part of [
        () => this.money(now),
        () => this.ending(now),
        () => this.tokens(now),
        () => this.rounds(now),
        () => this.unconfirmed(now),
      ])
        await part().catch((e: Error) => {
          jobFailed(e);
          this.logger.warn(`failed: ${e.message}`);
        });
    } finally {
      this.running = false;
    }
  }

  private async seekers(userIds: string[]) {
    const rows = await this.prisma.jobSeeker.findMany({
      where: { user_id: { in: [...new Set(userIds)] } },
      select: { id: true, user_id: true },
    });
    return new Map(rows.map((r) => [r.user_id, r.id]));
  }

  private tell(seekerId: string, key: string, n: News, always: boolean) {
    const notice: Notice = {
      key,
      kind: 'account',
      status: n.status,
      tone: n.tone,
      title: n.title,
      body: n.lines.join(' '),
      href: '/plans',
      mail: {
        subject: n.title,
        lines: n.lines,
        button: n.button,
        href: '/plans',
        category: 'tokens',
        always,
      },
    };
    return this.notices.tell(seekerId, notice);
  }

  /** Plans and tokens moved by the team, and a plan that ran out. */
  async money(now: Date) {
    const rows = await this.prisma.creditLedger.findMany({
      where: {
        created_at: { gt: new Date(now.getTime() - BACK_MS) },
        kind: { in: ['grant', 'topup', 'adjust'] },
      },
      take: MAX,
      orderBy: { created_at: 'desc' },
    });
    const news = rows.flatMap((r) => {
      const n = ledgerNews(r, (k) => planOf(k).label);
      return n ? [{ r, n }] : [];
    });
    if (!news.length) return;
    const of = await this.seekers(news.map((x) => x.r.user_id));
    for (const { r, n } of news.reverse()) {
      const id = of.get(r.user_id);
      if (id) await this.tell(id, `ledger:${r.id}`, n, true);
    }
  }

  /** A cancelled plan: until when it still works. */
  async ending(now: Date) {
    const rows = await this.prisma.creditAccount.findMany({
      where: {
        stripe_cancel_at: { gt: now },
        updated_at: { gt: new Date(now.getTime() - BACK_MS) },
      },
      take: MAX,
    });
    const of = await this.seekers(rows.map((a) => a.user_id));
    for (const a of rows) {
      const id = of.get(a.user_id);
      const day = dayWords(a.stripe_cancel_at!);
      if (id)
        await this.tell(
          id,
          `ending:${a.stripe_subscription_id}:${a.stripe_cancel_at!.getTime()}`,
          {
            status: 'PLAN_ENDING',
            tone: 'info',
            title: `Your ${planOf(a.plan).label} plan ends on ${day}`,
            lines: [
              `You cancelled it, so your card won't be charged again. Everything works until ${day}.`,
              'Changed your mind? You can keep the plan from the Plans page.',
            ],
            button: 'See my plan',
          },
          true,
        );
    }
  }

  /** Once a period each: running low, and out. */
  async tokens(now: Date) {
    const rows = await this.prisma.creditAccount.findMany({
      where: {
        updated_at: { gt: new Date(now.getTime() - BACK_MS) },
        period_end: { gt: now },
      },
      take: MAX,
      orderBy: { updated_at: 'desc' },
    });
    const due = rows.flatMap((a) => {
      const n = tokensNews(a.balance, planOf(a.plan).monthly);
      return n && !a.unverified ? [{ a, n }] : [];
    });
    if (!due.length) return;
    const users = due.map((x) => x.a.user_id);
    const [of, holds] = await Promise.all([
      this.seekers(users),
      // tokens put aside for a running search or call may come back: not out yet
      this.prisma.creditLedger.findMany({
        where: {
          user_id: { in: users },
          kind: 'hold',
          settled_at: null,
          created_at: { gt: new Date(now.getTime() - DAY) },
        },
        select: { user_id: true },
      }),
    ]);
    const held = new Set(holds.map((h) => h.user_id));
    for (const { a, n } of due) {
      const id = of.get(a.user_id);
      if (id && !held.has(a.user_id))
        await this.tell(
          id,
          `${n.status}:${a.plan}:${a.period_start.getTime()}`,
          n,
          false,
        );
    }
  }

  /** A round of two applications or more that ended with nothing left for the seeker to do. */
  async rounds(now: Date) {
    const moved = await this.prisma.applyBatchItem.findMany({
      where: { updated_at: { gt: new Date(now.getTime() - BACK_MS) } },
      select: { batch_id: true },
      take: MAX,
      orderBy: { updated_at: 'desc' },
    });
    const ids = [...new Set(moved.map((i) => i.batch_id))];
    if (!ids.length) return;
    const items = await this.prisma.applyBatchItem.findMany({
      where: { batch_id: { in: ids } },
      select: {
        batch_id: true,
        job_seeker_id: true,
        state: true,
        updated_at: true,
      },
    });
    for (const id of ids) {
      const mine = items.filter((i) => i.batch_id === id);
      if (
        mine.some(
          (i) =>
            !OVER.includes(i.state) ||
            now.getTime() - i.updated_at.getTime() < QUIET_MS,
        )
      )
        continue;
      const n = batchNews(mine.map((i) => i.state));
      if (!n) continue;
      const href = n.tab ? `/applications?tab=${n.tab}` : '/applications';
      await this.notices.tell(mine[0].job_seeker_id, {
        key: `round:${id}`,
        kind: 'application',
        status: 'ROUND_DONE',
        tone: n.sent ? 'success' : 'warning',
        title: n.title,
        body: n.body,
        href,
        mail: {
          subject: n.title,
          lines: [n.body],
          button: 'See my applications',
          href,
          category: 'updates',
        },
      });
    }
  }

  /** The confirmation link once more, a day after sign-up: without it no other email reaches them. */
  async unconfirmed(now: Date) {
    const users = await this.prisma.user.findMany({
      where: {
        created_at: {
          lt: new Date(now.getTime() - DAY),
          gt: new Date(now.getTime() - 3 * DAY),
        },
        AND: [
          {
            OR: [
              { email_verified_at: null },
              { email_verified_at: { isSet: false } },
            ],
          },
          { OR: [{ blocked_at: null }, { blocked_at: { isSet: false } }] },
        ],
      },
      select: { id: true, email: true },
      take: MAX,
    });
    const of = await this.seekers(users.map((u) => u.id));
    for (const u of users) {
      const id = of.get(u.id);
      if (
        id &&
        (await this.notices.tell(id, {
          key: 'confirm-email',
          kind: 'account',
          status: 'CONFIRM_EMAIL',
          tone: 'warning',
          title: 'Confirm your email',
          body: `We sent the link to ${u.email} again. Until you open it, Plato can't email you about your applications.`,
          href: '/profile/settings',
        }))
      )
        await this.account.sendVerification(u.id);
    }
  }
}
