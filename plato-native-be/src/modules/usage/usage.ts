import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Observable } from 'rxjs';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreditsService } from '../credits/credits.service';
import { llmCost } from './pricing';

// Request-scoped user id, so the LLM call sites don't each need a userId
// threaded through.
// Background work has no request: it names its seeker with asUser() (the apply worker does), or logs user_id null.
const als = new AsyncLocalStorage<string>();
const logger = new Logger('Usage');
/** The seeker this request (or the background work it started) is metered to. */
export const meteredUser = () => als.getStore();
/**
 * Meters (and charges) everything `fn` does to this seeker, whoever's request started it.
 * null = nobody: recorded, not charged.
 */
export const asUser = <T>(userId: string | null, fn: () => T): T =>
  als.run(userId as string, fn);

// The job search a cost belongs to. Set around a DiscoveryRun's background work, so every
// LLM call and board fetch it makes (however deep) is tagged with the run: the admin panel
// prices each search from these, exactly.
const runScope = new AsyncLocalStorage<string>();
export const withDiscoveryRun = <T>(runId: string, fn: () => T): T =>
  runScope.run(runId, fn);

export function recordUsage(row: {
  feature: string;
  model?: string;
  input_tokens?: number;
  output_tokens?: number;
  // of input_tokens, how many OpenAI read from its prompt cache (billed cheaper); kept in meta
  cached_input_tokens?: number;
  cost_usd?: number | null;
  meta?: Prisma.InputJsonValue;
}) {
  const db = PrismaService.instance;
  if (!db) return;
  const { cached_input_tokens: cached, ...rest } = row;
  const data = {
    ...rest,
    ...(cached && {
      meta: {
        ...((row.meta ?? {}) as Prisma.InputJsonObject),
        cached_input_tokens: cached,
      },
    }),
    cost_usd:
      row.cost_usd ??
      llmCost(row.model, row.input_tokens, row.output_tokens, cached),
    user_id: als.getStore() ?? null,
    discovery_run_id: runScope.getStore() ?? null,
  };
  // Metering must never break the feature it measures.
  db.usageEvent
    .create({ data })
    .then((ev) =>
      // the seeker pays for what was metered, in Plato tokens. CreditsService is
      // reached through its instance: this plain function is outside Nest's DI.
      data.user_id
        ? CreditsService.instance?.charge(data.user_id, data, ev.id)
        : undefined,
    )
    .catch((e: Error) => logger.warn(`usage not recorded: ${e.message}`));
}

// The Agents SDK reports cached input as { cached_tokens } per request, or a list of them.
const cachedOf = (d: unknown): number =>
  Array.isArray(d)
    ? d.reduce((n: number, x) => n + cachedOf(x), 0)
    : d && typeof d === 'object'
      ? Number((d as { cached_tokens?: unknown }).cached_tokens) || 0
      : 0;

// Wrap a finished Agents SDK run: `metered('onboarding.extract', model, await run(...))`.
export function metered<
  R extends {
    rawResponses: {
      usage: {
        inputTokens: number;
        outputTokens: number;
        inputTokensDetails?: unknown;
      };
    }[];
  },
>(feature: string, model: string, result: R, meta?: Prisma.InputJsonObject): R {
  let input_tokens = 0;
  let output_tokens = 0;
  let cached_input_tokens = 0;
  for (const r of result.rawResponses) {
    input_tokens += r.usage.inputTokens;
    output_tokens += r.usage.outputTokens;
    cached_input_tokens += cachedOf(r.usage.inputTokensDetails);
  }
  recordUsage({
    feature,
    model,
    input_tokens,
    output_tokens,
    cached_input_tokens,
    meta,
  });
  return result;
}

@Injectable()
export class UsageContextInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx
      .switchToHttp()
      .getRequest<{ userId?: string; meteredUserId?: string }>();
    // web: the session's user; extension (device token): the seeker's user, set by the extension's auth guard
    const userId = req.userId ?? req.meteredUserId;
    if (!userId) return next.handle();
    return new Observable((sub) =>
      als.run(userId, () => next.handle().subscribe(sub)),
    );
  }
}
