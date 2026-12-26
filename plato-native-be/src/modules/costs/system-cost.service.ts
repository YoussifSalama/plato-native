import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { searchItems, summarize } from '../usage/search-stats';
import {
  fantasticSplit,
  type Range,
  unpricedModels,
  usageGroups,
} from '../usage/usage-stats';
import {
  costSettings,
  costSettingsSchema,
  isFantasticService,
  saveCostSettings,
} from './cost-settings';
import {
  byApplication,
  byFeatureSums,
  type CostRow,
  fullApplication,
  measure,
  sumOfSteps,
} from './system-cost';

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

export const monthlyServiceSchema = z.object({
  name: z.string().trim().min(2).max(60),
  usdPerMonth: z.number().finite().min(0).max(100_000),
  note: z.string().trim().max(200).optional().nullable(),
});

// The steps of each journey, by today's features (26 Dec 2026).
const SIGNUP = ['onboarding.extract', 'onboarding.preferences'];
// a tailored CV (resume-v2): the posting's terms and review (kept per posting) and the bullet rewrites
const RESUME = [
  'resume_v2.posting_terms',
  'resume_v2.jd_review',
  'resume_v2.cv_rephrase',
];
const COVER_LETTER = 'resume_v2.cover_letter';
// what one application uses besides its Claude form steps
export const APPLY_PARTS = [
  'extension.v3.turn',
  'extension.v3.cv',
  'extension.answer-check',
  ...RESUME,
  COVER_LETTER,
];
// engines before v3; the server apply worker (apply.*) still runs when APPLY_WORKER_ENABLED is on
const OLD_APPLY = [
  'extension.orchestrator',
  'extension.page_decide',
  'apply.answers',
  'apply.doctor',
];
const OLDER_RESUME = ['resume.analyze', 'resume.write'];
// Everything else a seeker (or a guest, or the background) uses, by family. A feature is listed
// under the first family whose test it passes; anything new and unmatched lands in "other".
const FAMILIES: { key: string; label: string; test: (f: string) => boolean }[] =
  [
    {
      key: 'voice',
      label: 'Voice interviews',
      test: (f) => f.startsWith('career.voice'),
    },
    {
      key: 'career',
      label: 'Career chat and research',
      test: (f) => f.startsWith('career.'),
    },
    {
      key: 'interview',
      label: 'Written mock interviews',
      test: (f) => f.startsWith('interview.'),
    },
    {
      key: 'quiz',
      label: 'Practice quizzes and reports',
      test: (f) => f.startsWith('quiz.') || f.startsWith('assessments.'),
    },
    { key: 'chat', label: 'Chat', test: (f) => f.startsWith('chat.') },
    {
      key: 'guest',
      label: 'Guests (no account)',
      test: (f) => f.startsWith('guest.'),
    },
    {
      key: 'semantic',
      label: 'Embeddings and occupations',
      test: (f) => f.startsWith('semantic.') || f.startsWith('occupation.'),
    },
  ];
// AI steps only: per-source counts and the Fantastic feed / ingest are not AI (Apify rows are hidden)
const NOT_AI = new Set([
  'discovery.source',
  'discovery.fantastic',
  'discovery.ingest',
]);
const SENT = new Set(['SUBMITTED_CONFIRMED', 'SUBMITTED_ATTESTED']);
const select = {
  feature: true,
  model: true,
  cost_usd: true,
  meta: true,
} as const;

export type FeatureSums = Map<string, { costUsd: number; events: number }>;

/** Usage summed per feature (from usageGroups with the 'feature' key). */
export function featureSums(
  groups: { feature?: string; costUsd: number; events: number }[],
): FeatureSums {
  const sums: FeatureSums = new Map();
  for (const g of groups) {
    const k = g.feature ?? '';
    const x = sums.get(k) ?? { costUsd: 0, events: 0 };
    x.costUsd += g.costUsd;
    x.events += g.events;
    sums.set(k, x);
  }
  return sums;
}

/** The v3 form steps in a range (each carries its application in meta.item). */
export const v3Rows = (prisma: PrismaService, range: Range) =>
  prisma.usageEvent.findMany({
    where: {
      feature: 'extension.v3.turn',
      created_at: { gte: range.from, lt: range.to },
    },
    select,
  }) as Promise<CostRow[]>;

/**
 * What a sent application costs: the form steps per application (Claude steps apart from
 * scripted ones) and the full application (every part, over the applications sent). Shared by
 * the System cost page and the Plans calculator so both show the same number.
 */
export async function applicationCost(
  prisma: PrismaService,
  v3: CostRow[],
  sums: FeatureSums,
) {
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
          await prisma.applyBatchItem.findMany({
            where: { id: { in: items } },
            select: { id: true, state: true },
          })
        )
          .filter((i) => SENT.has(i.state))
          .map((i) => i.id)
      : [],
  );
  const formSteps = byApplication(v3, sent);
  const full = fullApplication(
    APPLY_PARTS.map((f) => ({
      feature: f,
      totalUsd: sums.get(f)?.costUsd ?? 0,
      n: sums.get(f)?.events ?? 0,
    })),
    formSteps.sent,
  );
  return { formSteps, full };
}

// Admin panel, System cost page: what each step of a seeker's journey costs us, from real usage.
@Injectable()
export class SystemCostService {
  constructor(private readonly prisma: PrismaService) {}

  async report(range: Range) {
    const [v3, groups, searches, monthly, settings, unpriced, resumesMade] =
      await Promise.all([
        v3Rows(this.prisma, range),
        usageGroups(this.prisma, range, ['feature']),
        searchItems(this.prisma, range),
        this.monthly(),
        costSettings(this.prisma),
        unpricedModels(this.prisma, range).catch(() => []),
        this.prisma.careerResume
          .count({
            where: {
              created_at: { gte: range.from, lt: range.to },
              edited: false,
            },
          })
          .catch(() => 0),
      ]);
    const sums = featureSums(groups);
    const total = (fs: string[]) =>
      fs.reduce((s, f) => s + (sums.get(f)?.costUsd ?? 0), 0);

    const signupFeatures = byFeatureSums(sums, SIGNUP);
    const signup = sumOfSteps(signupFeatures);

    const aiFeatures = [...sums.keys()]
      .filter(
        (f) =>
          (f.startsWith('discovery.') && !NOT_AI.has(f)) ||
          f === 'semantic.query',
      )
      .sort();
    const done = searches.filter((s) => s.status !== 'RUNNING');

    const { formSteps, full } = await applicationCost(this.prisma, v3, sums);

    const resumeFeatures = byFeatureSums(sums, RESUME);
    const resumeTotal = total(RESUME);

    const listed = new Set([
      ...SIGNUP,
      ...APPLY_PARTS,
      ...OLD_APPLY,
      ...OLDER_RESUME,
      ...aiFeatures,
      ...NOT_AI,
    ]);
    const families = FAMILIES.map((f) => ({
      key: f.key,
      label: f.label,
      features: [] as string[],
    }));
    const other: string[] = [];
    for (const f of [...sums.keys()].sort()) {
      if (!f || listed.has(f)) continue;
      const i = FAMILIES.findIndex((x) => x.test(f));
      if (i >= 0) families[i].features.push(f);
      else other.push(f);
    }
    const servicesUsd = monthly.items
      .filter((i) => !isFantasticService(i.name))
      .reduce((s, i) => s + i.usdPerMonth, 0);

    return {
      range: { from: range.from, to: range.to },
      signup: {
        features: signupFeatures,
        // the steps that have data; `missing` names any step with no rows in the range
        perAccountUsd: signup.usd,
        missing: signup.missing,
      },
      search: {
        perSearch: measure(done.map((s) => s.costUsd)),
        summary: summarize(searches),
        ai: byFeatureSums(sums, aiFeatures),
      },
      apply: {
        // the Claude form steps alone (as before), Claude steps counted without scripted ones
        ...formSteps,
        // everything one sent application uses
        full,
        olderEngine: byFeatureSums(sums, OLD_APPLY),
      },
      resume: {
        features: resumeFeatures,
        // tailored CVs built in the range (career_resumes rows not edited by hand)
        made: resumesMade,
        perResumeUsd: resumesMade ? r6(resumeTotal / resumesMade) : null,
        coverLetter: byFeatureSums(sums, [COVER_LETTER])[0],
        older: byFeatureSums(sums, OLDER_RESUME),
      },
      features: [...families, { key: 'other', label: 'Other', features: other }]
        .filter((f) => f.features.length)
        .map((f) => ({
          key: f.key,
          label: f.label,
          totalUsd: r6(total(f.features)),
          features: byFeatureSums(sums, f.features),
        })),
      fantastic: fantasticSplit(groups, range, settings).fantastic,
      settings,
      unpricedModels: unpriced,
      monthly: {
        ...monthly,
        // fixed monthly cost: the services (one named Fantastic is replaced by the setting) + Fantastic
        fixedMonthlyUsd:
          Math.round((servicesUsd + settings.fantasticSubscriptionUsd) * 100) /
          100,
        fantasticListedAsService: monthly.items.some((i) =>
          isFantasticService(i.name),
        ),
      },
    };
  }

  /** The cost settings (Fantastic subscription, payment fee). */
  settings() {
    return costSettings(this.prisma);
  }

  async saveSettings(body: unknown) {
    const d = costSettingsSchema.safeParse(body);
    if (!d.success) throw new BadRequestException(d.error.issues);
    return saveCostSettings(this.prisma, d.data);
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
