import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RateLimitStore, useRateLimitStore } from './extension-token';

const COLL = 'rate_limits';

// Mongo's extended JSON from $runCommandRaw: numbers and dates may come wrapped
const num = (v: unknown) =>
  typeof v === 'number'
    ? v
    : Number(
        (v as Record<string, string>)?.$numberInt ??
          (v as Record<string, string>)?.$numberLong ??
          (v as Record<string, string>)?.$numberDouble ??
          0,
      );
const date = (v: unknown) =>
  v instanceof Date
    ? v
    : new Date(
        typeof (v as { $date: unknown })?.$date === 'object'
          ? num((v as { $date: unknown }).$date)
          : ((v as { $date: string | number })?.$date ?? (v as string)),
      );

type Doc = {
  _id: string;
  limiter: string;
  key: string;
  n: unknown;
  reset: unknown;
};

/**
 * Rate-limit counters in Mongo, shared by every API process: one document per limiter and
 * key, counted with one atomic update (the window starts over once it has passed, judged by
 * the database's clock so instances never disagree). A TTL index deletes finished windows.
 */
@Injectable()
export class RateLimitStoreService
  implements RateLimitStore, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger('RateLimits');
  private warnedAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    if (process.env.RATE_LIMIT_STORE === 'memory') return;
    try {
      await this.prisma.$runCommandRaw({
        createIndexes: COLL,
        indexes: [
          { key: { reset: 1 }, name: 'rate_limits_ttl', expireAfterSeconds: 0 },
        ],
      });
    } catch (e) {
      this.logger.warn(`rate limit TTL index not set: ${(e as Error).message}`);
    }
    useRateLimitStore(this, (e) => {
      // at most one line a minute while the database is unreachable
      if (Date.now() - this.warnedAt < 60_000) return;
      this.warnedAt = Date.now();
      this.logger.warn(
        `rate limits counting in memory: ${(e as Error).message}`,
      );
    });
  }

  onModuleDestroy() {
    useRateLimitStore(null);
  }

  async hit(limiter: string, key: string, windowMs: number) {
    const live = { $gt: ['$reset', '$$NOW'] };
    const r = (await this.prisma.$runCommandRaw({
      findAndModify: COLL,
      query: { _id: `${limiter}|${key}` },
      update: [
        {
          $set: {
            limiter,
            key,
            n: { $cond: [live, { $add: ['$n', 1] }, 1] },
            reset: { $cond: [live, '$reset', { $add: ['$$NOW', windowMs] }] },
          },
        },
      ],
      upsert: true,
      new: true,
    })) as { value?: Doc };
    return num(r.value?.n);
  }

  async count(limiter: string, key: string) {
    const [d] = await this.find({ _id: `${limiter}|${key}` }, 1);
    return d ? num(d.n) : 0;
  }

  async resetAt(limiter: string, key: string) {
    const [d] = await this.find({ _id: `${limiter}|${key}` }, 1);
    return d ? date(d.reset) : null;
  }

  async reset(limiter: string, keys: string[]) {
    if (!keys.length) return;
    await this.prisma.$runCommandRaw({
      delete: COLL,
      deletes: [
        { q: { _id: { $in: keys.map((k) => `${limiter}|${k}`) } }, limit: 0 },
      ],
    });
  }

  async entries(limiter?: string) {
    const docs = await this.find(limiter ? { limiter } : {}, 5000);
    return docs.map((d) => ({
      limiter: d.limiter,
      key: d.key,
      hits: num(d.n),
      resetAt: date(d.reset),
    }));
  }

  private async find(filter: Record<string, unknown>, limit: number) {
    const r = (await this.prisma.$runCommandRaw({
      find: COLL,
      filter: { ...filter, $expr: { $gt: ['$reset', '$$NOW'] } },
      sort: { reset: -1 },
      limit,
    })) as { cursor?: { firstBatch?: Doc[] } };
    return r.cursor?.firstBatch ?? [];
  }
}
