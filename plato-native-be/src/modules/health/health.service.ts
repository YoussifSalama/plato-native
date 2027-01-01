import { Injectable } from '@nestjs/common';
import { statfs } from 'node:fs/promises';
import { memo } from '../admin-users/memo';
import { KEYS as GOOGLE_KEYS } from '../auth/google-token';
import { StorageService } from '../documents/storage.service';
import { ingestMode } from '../ingest/ingest.service';
import { PrismaService } from '../prisma/prisma.service';
import { SemanticService } from '../semantic/semantic.service';
import { jobsStatus } from './jobs';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const TIMEOUT_MS = 6_000;
// A nightly that has not finished for this long while the engine is on: the job index is going stale.
const NIGHTLY_LATE_MS = 36 * 60 * MIN;

export type IntegrationState = 'ok' | 'warning' | 'down' | 'off';
export type Integration = {
  key: string;
  label: string;
  what: string;
  state: IntegrationState;
  note: string;
  ms?: number | null;
  lastAt?: Date | null;
};
type Result = Pick<Integration, 'state' | 'note' | 'ms' | 'lastAt'>;

const env = (k: string) => process.env[k]?.trim() ?? '';

/** What an HTTP answer to a free, read-only call says about a key. The body is never shown. */
export function readAnswer(status: number): Pick<Result, 'state' | 'note'> {
  if (status >= 200 && status < 300)
    return { state: 'ok', note: 'Answers, key accepted' };
  if (status === 401) return { state: 'down', note: 'Key refused (401)' };
  // a key limited to what we use (SendGrid "Mail Send" only) may not read this, but it is a valid key
  if (status === 403)
    return { state: 'ok', note: 'Answers, limited key (403)' };
  if (status === 429)
    return { state: 'warning', note: 'Rate limited now (429)' };
  return { state: 'down', note: `Answered ${status}` };
}

/** Fantastic Jobs from our own run history: this never calls them (every call counts on the plan). */
export function readFantastic(
  mode: string,
  lastDone: Date | null,
  last: { status: string; error: string | null } | null,
  now: number,
): Pick<Result, 'state' | 'note'> {
  if (mode === 'off')
    return { state: 'off', note: 'FANTASTIC_INGEST is off: no new jobs' };
  if (last?.status === 'FAILED')
    return {
      state: 'down',
      note: `Last pull failed: ${last.error ?? 'no reason saved'}`,
    };
  if (
    mode === 'on' &&
    (!lastDone || now - lastDone.getTime() > NIGHTLY_LATE_MS)
  )
    return { state: 'warning', note: 'No finished nightly pull in 36 hours' };
  if (last?.status === 'CAPPED')
    return { state: 'warning', note: 'Last pull stopped at the job budget' };
  return {
    state: 'ok',
    note:
      mode === 'manual' ? 'Manual: runs only when started' : 'Runs every night',
  };
}

// Admin panel, System health: the background jobs, the services Plato depends on, and the queues.
// Checks are free and read-only: no AI tokens, no Fantastic request, no email sent.
@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly semantic: SemanticService,
    private readonly storage: StorageService,
  ) {}

  async report() {
    const [jobs, integrations, queues, server] = await Promise.all([
      jobsStatus(this.prisma),
      // the outside calls at most once a minute, however many admins have the page open
      memo('health:integrations', () => this.integrations()),
      this.queues(),
      this.server(),
    ]);
    return { at: new Date(), jobs, integrations, queues, server };
  }

  /** What the Dashboard and the alert emails say about the outside services: only what is down. */
  async down() {
    const all = await memo('health:integrations', () => this.integrations());
    return all.filter((i) => i.state === 'down');
  }

  private async integrations(): Promise<Integration[]> {
    const checks: [string, string, string, () => Promise<Result>][] = [
      [
        'mongo',
        'MongoDB',
        'The main database',
        () => this.timed(() => this.prisma.$runCommandRaw({ ping: 1 })),
      ],
      [
        'vectors',
        'Vector database',
        'Meaning-based job search',
        () => this.vectors(),
      ],
      [
        'storage',
        'File storage (R2)',
        'CVs, letters and screenshots',
        () => this.timed(() => this.storage.ping()),
      ],
      ['openai', 'OpenAI', 'Search, CVs, chat', () => this.openai()],
      [
        'anthropic',
        'Anthropic (Claude)',
        'Fills the application forms',
        () => this.anthropic(),
      ],
      [
        'fantastic',
        'Fantastic Jobs',
        'Where the jobs come from',
        () => this.fantastic(),
      ],
      ['sendgrid', 'SendGrid', 'All of Plato’s email', () => this.sendgrid()],
      ['stripe', 'Stripe', 'Plans and top-ups', () => this.stripe()],
      [
        'google-sign-in',
        'Google sign-in',
        '“Continue with Google”',
        () => this.googleSignIn(),
      ],
      [
        'gmail',
        'Gmail connect',
        'Seekers’ own mailboxes',
        () => this.mailboxes('gmail', 'GOOGLE_OAUTH_CLIENT_ID'),
      ],
      [
        'outlook',
        'Outlook connect',
        'Seekers’ own mailboxes',
        () => this.mailboxes('outlook', 'MICROSOFT_OAUTH_CLIENT_ID'),
      ],
      [
        'sentry',
        'Sentry',
        'Error reports',
        () =>
          Promise.resolve<Result>(
            env('SENTRY_DSN')
              ? { state: 'ok', note: 'Set up (not checked from here)' }
              : { state: 'off', note: 'SENTRY_DSN not set' },
          ),
      ],
    ];
    return Promise.all(
      checks.map(async ([key, label, what, check]) => ({
        key,
        label,
        what,
        // our own check failing must not take the page down
        ...(await check().catch((e: Error): Result => ({
          state: 'down',
          note: `Check failed (${e.name})`,
        }))),
      })),
    );
  }

  /** A call that only has to work. The error's name, never its message: it can hold a host or a user. */
  private async timed(work: () => Promise<unknown>): Promise<Result> {
    const t = Date.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        work(),
        new Promise((_, no) => {
          timer = setTimeout(
            () => no(Object.assign(new Error(), { name: 'timeout' })),
            TIMEOUT_MS,
          );
        }),
      ]);
      return { state: 'ok', note: 'Answers', ms: Date.now() - t };
    } catch (e) {
      return {
        state: 'down',
        note: `No answer (${(e as Error).name})`,
        ms: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async http(
    url: string,
    headers: Record<string, string>,
  ): Promise<Result> {
    const t = Date.now();
    try {
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await res.body?.cancel();
      return { ...readAnswer(res.status), ms: Date.now() - t };
    } catch (e) {
      return {
        state: 'down',
        note: `No answer (${(e as Error).name})`,
        ms: null,
      };
    }
  }

  private async vectors(): Promise<Result> {
    if (!env('VECTOR_DB_URL'))
      return {
        state: 'off',
        note: 'VECTOR_DB_URL not set: keyword search only',
      };
    if (!this.semantic.enabled)
      return {
        state: 'down',
        note: 'Could not connect when the API started: keyword search only',
      };
    return this.timed(() => this.semantic.ping());
  }

  private async openai(): Promise<Result> {
    const last = await this.lastUse(
      'discovery.titles',
      'semantic.query',
      'onboarding.extract',
      'chat.orchestrator',
    );
    // listing models is free
    return {
      ...(await this.http('https://api.openai.com/v1/models', {
        authorization: `Bearer ${env('OPENAI_API_KEY')}`,
      })),
      lastAt: last,
    };
  }

  private async anthropic(): Promise<Result> {
    if (!env('ANTHROPIC_API_KEY'))
      return {
        state: 'down',
        note: 'ANTHROPIC_API_KEY not set: applying cannot work',
      };
    const last = await this.lastUse('extension.v3.turn', 'extension.v3.cv');
    return {
      ...(await this.http('https://api.anthropic.com/v1/models?limit=1', {
        'x-api-key': env('ANTHROPIC_API_KEY'),
        'anthropic-version': '2023-06-01',
      })),
      lastAt: last,
    };
  }

  /** The newest metered call of any of these features. */
  private async lastUse(...features: string[]) {
    const rows = await Promise.all(
      features.map((feature) =>
        this.prisma.usageEvent.findFirst({
          where: { feature },
          orderBy: { created_at: 'desc' },
          select: { created_at: true },
        }),
      ),
    );
    const at = Math.max(...rows.map((r) => r?.created_at.getTime() ?? 0));
    return at ? new Date(at) : null;
  }

  async fantastic(now = Date.now()): Promise<Result> {
    const [last, done] = await Promise.all([
      this.prisma.ingestRun.findFirst({
        where: { status: { not: 'RUNNING' } },
        orderBy: { started_at: 'desc' },
        select: { status: true, error: true },
      }),
      this.prisma.ingestRun.findFirst({
        where: { kind: 'NIGHTLY', status: { in: ['DONE', 'CAPPED'] } },
        orderBy: { started_at: 'desc' },
        select: { finished_at: true, started_at: true },
      }),
    ]);
    const at = done?.finished_at ?? done?.started_at ?? null;
    return { ...readFantastic(ingestMode(), at, last, now), lastAt: at };
  }

  private async googleSignIn(): Promise<Result> {
    if (!env('FIREBASE_PROJECT_ID'))
      return { state: 'off', note: 'FIREBASE_PROJECT_ID not set' };
    // Google's public keys: what every sign-in is checked against
    const r = await this.http(GOOGLE_KEYS, {});
    return r.state === 'ok' ? { ...r, note: 'Answers' } : r;
  }

  private async sendgrid(): Promise<Result> {
    if (!env('SENDGRID_API_KEY') || !env('MAIL_FROM'))
      return {
        state: 'down',
        note: 'Not set up: no password resets, no confirmations',
      };
    return this.http('https://api.sendgrid.com/v3/scopes', {
      authorization: `Bearer ${env('SENDGRID_API_KEY')}`,
    });
  }

  private async stripe(): Promise<Result> {
    if (!env('STRIPE_SECRET_KEY'))
      return {
        state: 'off',
        note: 'Not set up: Upgrade sends a request to the team',
      };
    const [answer, last] = await Promise.all([
      this.http('https://api.stripe.com/v1/balance', {
        authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`,
      }),
      this.prisma.payment.findFirst({
        orderBy: { created_at: 'desc' },
        select: { created_at: true },
      }),
    ]);
    const test = env('STRIPE_SECRET_KEY').includes('_test_');
    const selling = env('PAYMENTS_PROVIDER').toLowerCase() === 'stripe';
    return {
      ...answer,
      lastAt: last?.created_at ?? null,
      ...(answer.state === 'ok' &&
        (!selling || test) && {
          state: 'warning' as const,
          note: !selling
            ? 'Key works, but PAYMENTS_PROVIDER is empty: nothing is sold'
            : 'Test key: no real money',
        }),
    };
  }

  private async mailboxes(provider: string, key: string): Promise<Result> {
    if (!env(key)) return { state: 'off', note: `${key} not set` };
    const [active, reconnect, last] = await Promise.all([
      this.prisma.emailConnection.count({
        where: { provider, status: 'active' },
      }),
      this.prisma.emailConnection.count({
        where: { provider, status: 'reconnect' },
      }),
      this.prisma.emailConnection.findFirst({
        where: { provider, last_sync_at: { not: null } },
        orderBy: { last_sync_at: 'desc' },
        select: { last_sync_at: true },
      }),
    ]);
    return {
      state: reconnect > active ? 'warning' : 'ok',
      note: `${active} connected${reconnect ? `, ${reconnect} must reconnect` : ''}`,
      lastAt: last?.last_sync_at ?? null,
    };
  }

  /** Work waiting or stuck right now. */
  private async queues(now = Date.now()) {
    const ago = (ms: number) => new Date(now - ms);
    const [waiting, oldest, sending, searching, stuck, extension] =
      await Promise.all([
        this.prisma.jobApplication.count({ where: { status: 'QUEUED' } }),
        this.prisma.jobApplication.findFirst({
          where: { status: 'QUEUED' },
          orderBy: { created_at: 'asc' },
          select: { created_at: true },
        }),
        this.prisma.jobApplication.count({ where: { status: 'IN_PROGRESS' } }),
        this.prisma.discoveryRun.count({ where: { status: 'RUNNING' } }),
        this.prisma.discoveryRun.count({
          where: { status: 'RUNNING', started_at: { lt: ago(15 * MIN) } },
        }),
        this.prisma.applyBatchItem.count({
          where: {
            state: {
              in: ['CLAIMED', 'PREPARING', 'FILLING', 'AWAITING_SUBMIT'],
            },
            updated_at: { gte: ago(DAY) },
          },
        }),
      ]);
    return {
      applications: { waiting, oldestAt: oldest?.created_at ?? null, sending },
      searches: { running: searching, stuck },
      extension: { working: extension },
    };
  }

  private async server() {
    const disk = await statfs(process.cwd()).catch(() => null);
    return {
      upSec: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      // the container's disk is the server's disk
      diskFreeGb: disk
        ? Math.round((disk.bavail * disk.bsize) / 1e8) / 10
        : null,
      diskUsed: disk
        ? Math.round((1 - disk.bavail / disk.blocks) * 1000) / 1000
        : null,
    };
  }
}
