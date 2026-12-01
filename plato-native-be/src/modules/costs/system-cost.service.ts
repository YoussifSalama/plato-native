import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { platformByActor } from '../platforms/catalog';
import { searchItems, summarize } from '../usage/search-stats';
import type { Range } from '../usage/usage-stats';
import {
  apifySources,
  byActor,
  byApplication,
  byFeature,
  type CostRow,
  measure,
} from './system-cost';

export const monthlyServiceSchema = z.object({
  name: z.string().trim().min(2).max(60),
  usdPerMonth: z.number().finite().min(0).max(100_000),
  note: z.string().trim().max(200).optional().nullable(),
});

const SIGNUP = ['onboarding.extract', 'onboarding.preferences'];
const RESUME = ['resume.analyze', 'resume.write'];
const OLD_APPLY = [
  'extension.orchestrator',
  'extension.page_decide',
  'apply.answers',
];
const SENT = new Set(['SUBMITTED_CONFIRMED', 'SUBMITTED_ATTESTED']);
const select = {
  feature: true,
  model: true,
  cost_usd: true,
  apify_usd: true,
  meta: true,
} as const;

// Admin panel, System cost page: what each step of a seeker's journey costs us, from real usage.
@Injectable()
export class SystemCostService {
  constructor(private readonly prisma: PrismaService) {}

  private rows(
    range: Range,
    feature: string | { in: string[] } | { startsWith: string },
  ) {
    return this.prisma.usageEvent.findMany({
      where: { feature, created_at: { gte: range.from, lt: range.to } },
      select,
    }) as Promise<CostRow[]>;
  }

  async report(range: Range) {
    const [
      signup,
      discoveryAi,
      apify,
      v3,
      oldApply,
      resume,
      searches,
      monthly,
    ] = await Promise.all([
      this.rows(range, { in: SIGNUP }),
      this.rows(range, { startsWith: 'discovery.' }),
      this.rows(range, 'discovery.apify'),
      this.rows(range, 'extension.v3.turn'),
      this.rows(range, { in: OLD_APPLY }),
      this.rows(range, { in: RESUME }),
      searchItems(this.prisma, range),
      this.monthly(),
    ]);

    const signupFeatures = byFeature(signup, SIGNUP);
    const perAccount = signupFeatures.every((f) => f.avgUsd !== null)
      ? signupFeatures.reduce((s, f) => s + (f.avgUsd ?? 0), 0)
      : null;

    // AI steps only: Apify runs, per-source counts and the Fantastic.jobs feed are not AI
    const notAi = new Set([
      'discovery.apify',
      'discovery.source',
      'discovery.fantastic',
    ]);
    const ai = discoveryAi.filter((r) => !notAi.has(r.feature));
    const done = searches.filter((s) => s.status !== 'RUNNING');
    const follows = apify.filter(
      (r) => (r.meta as { tag?: unknown } | null)?.tag === 'company-follow',
    );
    const searchApify = apify.filter((r) => !follows.includes(r));

    const items = [
      ...new Set(
        v3
          .map((r) => (r.meta as { item?: unknown } | null)?.item)
          .filter(
            (v): v is string =>
              typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v),
          ),
      ),
    ];
    const sent = new Set(
      items.length
        ? (
            await this.prisma.applyBatchItem.findMany({
              where: { id: { in: items } },
              select: { id: true, state: true },
            })
          )
            .filter((i) => SENT.has(i.state))
            .map((i) => i.id)
        : [],
    );

    const resumeFeatures = byFeature(resume, RESUME);
    return {
      range: { from: range.from, to: range.to },
      signup: { features: signupFeatures, perAccountUsd: perAccount },
      search: {
        perSearch: measure(done.map((s) => s.costUsd)),
        summary: summarize(searches),
        ai: byFeature(ai, [...new Set(ai.map((r) => r.feature))].sort()),
        apifySources: apifySources(searchApify),
        platforms: byActor(searchApify).map((a) => ({
          ...a,
          label: platformByActor.get(a.actor)?.label ?? a.actor,
        })),
      },
      apply: {
        ...byApplication(v3, sent),
        olderEngine: byFeature(oldApply, OLD_APPLY),
      },
      resume: {
        features: resumeFeatures,
        perResumeUsd: resumeFeatures.every((f) => f.avgUsd !== null)
          ? resumeFeatures.reduce((s, f) => s + (f.avgUsd ?? 0), 0)
          : null,
      },
      following: {
        linkedin: measure(follows.map((r) => r.apify_usd ?? 0)),
        apifySources: apifySources(follows),
      },
      monthly,
    };
  }

  async monthly() {
    const items = await this.prisma.monthlyService.findMany({
      orderBy: { created_at: 'asc' },
    });
    return {
      items: items.map((i) => ({
        id: i.id,
        name: i.name,
        usdPerMonth: i.usd_per_month,
        note: i.note,
        updatedAt: i.updated_at,
      })),
      totalUsd:
        Math.round(items.reduce((s, i) => s + i.usd_per_month, 0) * 100) / 100,
    };
  }

  async addMonthly(body: unknown) {
    const d = monthlyServiceSchema.safeParse(body);
    if (!d.success) throw new BadRequestException(d.error.issues);
    await this.prisma.monthlyService.create({
      data: {
        name: d.data.name,
        usd_per_month: d.data.usdPerMonth,
        note: d.data.note ?? null,
      },
    });
    return this.monthly();
  }

  async updateMonthly(id: string, body: unknown) {
    const d = monthlyServiceSchema.partial().safeParse(body);
    if (!d.success) throw new BadRequestException(d.error.issues);
    await this.exists(id);
    await this.prisma.monthlyService.update({
      where: { id },
      data: {
        ...(d.data.name !== undefined && { name: d.data.name }),
        ...(d.data.usdPerMonth !== undefined && {
          usd_per_month: d.data.usdPerMonth,
        }),
        ...(d.data.note !== undefined && { note: d.data.note }),
      },
    });
    return this.monthly();
  }

  async removeMonthly(id: string) {
    await this.exists(id);
    await this.prisma.monthlyService.delete({ where: { id } });
    return this.monthly();
  }

  private async exists(id: string) {
    if (!/^[a-f0-9]{24}$/i.test(id))
      throw new NotFoundException('No such service');
    const row = await this.prisma.monthlyService.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No such service');
  }
}
