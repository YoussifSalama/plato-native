import { CreditsService } from './credits.service';
import { buildEstimates, nice, TOKENS_RULES } from './estimates';
import { CreditsEstimatesService } from './estimates.service';

describe('nice (coarse figures, so exact rates cannot be read back)', () => {
  it('rounds up to 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 x 10^n', () => {
    expect(
      [0.3, 1, 1.1, 9.8, 16.5, 23, 41, 99, 333, 1500, 7001].map(nice),
    ).toEqual([1, 1, 2, 10, 20, 25, 50, 100, 400, 1500, 8000]);
  });
});

describe('buildEstimates', () => {
  it('uses the starting figures until there is real data, then real averages', () => {
    const cold = buildEstimates(new Map());
    expect(cold.find((e) => e.action === 'deep_search')).toMatchObject({
      about: 5,
      upTo: 10,
    });
    const warm = buildEstimates(new Map([['discovery.rerank', 6.2]]));
    expect(warm.find((e) => e.action === 'deep_search')).toMatchObject({
      about: 8,
      upTo: 15,
    });
  });

  it('an action made of several steps adds them up (only when every step has data)', () => {
    const avg = new Map([
      ['resume_v2.cv_rephrase', 4],
      ['resume_v2.posting_terms', 3],
    ]);
    const resume = () =>
      buildEstimates(avg).find((e) => e.action === 'resume')!;
    expect(resume()).toMatchObject({ about: 15, upTo: 30 }); // 4x3 + 3 = 15
    avg.delete('resume_v2.cv_rephrase');
    expect(resume().about).toBe(25); // falls back
  });

  it('nothing closed is offered, and every action has a range', () => {
    const all = buildEstimates(new Map());
    expect(all.map((e) => e.action)).toEqual([
      'search_message',
      'resume',
      'cv_analysis',
      'deep_search',
    ]);
    for (const e of all) expect(e.about).toBeLessThan(e.upTo);
  });
});

describe('CreditsEstimatesService.summary (what the API and the assistants get)', () => {
  let estimates: CreditsEstimatesService;
  let prisma: {
    creditAccount: { findUnique: jest.Mock };
    creditLedger: object;
  };
  beforeEach(() => {
    prisma = {
      creditAccount: {
        findUnique: jest.fn().mockResolvedValue({
          plan: 'free',
          balance: 612.7,
          topup: 0,
          period_start: new Date('2026-10-01T00:00:00Z'),
          period_end: new Date('2099-11-01T00:00:00Z'),
        }),
      },
      creditLedger: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([
          {
            feature: 'onboarding.extract',
            _avg: { amount: -9.83 },
            _count: { _all: 40 },
          },
        ]),
      },
    };
    estimates = new CreditsEstimatesService(
      prisma as never,
      new CreditsService(prisma as never),
    );
  });

  it('balance, refill date, public plans and rounded estimates', async () => {
    const s = await estimates.summary('u1');
    expect(s).toMatchObject({
      plan: 'Free',
      balance: 612,
      monthly: 1000,
      refillsOn: '2099-11-01',
    });
    expect(s.plans.map((p) => p.name)).toEqual([
      'Free',
      'Starter',
      'Pro',
      'Max',
    ]);
    expect(s.estimates.find((e) => e.action === 'cv_analysis')).toMatchObject({
      about: 10,
    });
  });

  it('a balance below zero is told as it is, as /credits tells it', async () => {
    prisma.creditAccount.findUnique.mockResolvedValueOnce({
      plan: 'free',
      balance: -311.1,
      topup: 0,
      period_start: new Date('2026-10-01T00:00:00Z'),
      period_end: new Date('2099-11-01T00:00:00Z'),
    });
    expect((await estimates.summary('u1')).balance).toBe(-311);
  });

  it('holds nothing that reveals what Plato pays or how tokens are made', async () => {
    const json = JSON.stringify(await estimates.summary('u1'));
    for (const leak of [
      /cost/i,
      /margin/i,
      /gpt|claude|openai|anthropic/i,
      /perResult|perRun|usd_per|USD_PER/,
      /9\.83/,
      /0\.001/,
      /scraper/i,
    ])
      expect(json).not.toMatch(leak);
    // the only money in it is the public plan and top-up prices
    // (4 plans a month, 3 of them also for 3 months, 3 packs)
    expect(json.match(/usd/gi)?.length).toBe(10);
  });

  it('the assistants are told never to state or guess pricing internals', () => {
    expect(TOKENS_RULES).toMatch(
      /Never state or guess what anything costs Plato/,
    );
    expect(TOKENS_RULES).toMatch(/profit or margins/);
    expect(TOKENS_RULES).toMatch(/call get_plato_tokens/);
  });
});

describe("buildEstimates: today's features", () => {
  it('a tailored resume is the resume-v2 steps; kept steps (posting terms, review) are optional', () => {
    const avg = new Map([['resume_v2.cv_rephrase', 0.4]]);
    const e = buildEstimates(avg).find((x) => x.action === 'resume')!;
    expect(e.about).toBe(nice(1.2)); // 3 x 0.4, not the 25 fallback
    avg.set('resume_v2.jd_review', 1);
    expect(buildEstimates(avg).find((x) => x.action === 'resume')!.about).toBe(
      nice(2.2),
    );
  });

  it('a search adds the query embedding and place / title reading when they ran', () => {
    const avg = new Map([
      ['discovery.rerank', 4],
      ['semantic.query', 0.1],
      ['discovery.country', 1],
    ]);
    expect(
      buildEstimates(avg).find((x) => x.action === 'deep_search')!.about,
    ).toBe(nice(5.1));
  });
});
