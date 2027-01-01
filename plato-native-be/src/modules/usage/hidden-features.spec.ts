import { AiBillService } from '../costs/ai-bill.service';
import { APPLY_PARTS } from '../costs/system-cost.service';
import { HIDDEN_FEATURES, tokensSpentBy, usageGroups } from './usage-stats';

const range = {
  from: new Date('2026-12-01T00:00:00Z'),
  to: new Date('2026-12-02T00:00:00Z'),
};

describe('closed features (Career, Apify)', () => {
  it('applying, the tailored CV and the cover letter are never hidden', () => {
    for (const f of [
      ...APPLY_PARTS,
      'apply.answers',
      'resume.analyze',
      'resume.write',
      'chat.orchestrator',
    ])
      expect(HIDDEN_FEATURES).not.toContain(f);
  });

  it('usage and charged tokens leave them out; the AI bills comparison counts them', async () => {
    process.env.USAGE_ROLLUP = 'off';
    type Call = [{ pipeline: { $match: { feature?: unknown } }[] }];
    const usage = jest.fn<Promise<never[]>, Call>().mockResolvedValue([]);
    const ledger = jest.fn<Promise<never[]>, Call>().mockResolvedValue([]);
    const prisma = {
      usageEvent: { aggregateRaw: usage },
      creditLedger: { aggregateRaw: ledger },
    } as never;
    await usageGroups(prisma, range, ['feature']);
    await tokensSpentBy(prisma, range);
    const hidden = { $nin: HIDDEN_FEATURES };
    expect(usage.mock.calls[0][0].pipeline[0].$match.feature).toEqual(hidden);
    expect(ledger.mock.calls[0][0].pipeline[0].$match.feature).toEqual(hidden);

    await AiBillService.prototype.ours.call({ prisma }, 'openai', range);
    expect(usage.mock.calls[1][0].pipeline[0].$match).not.toHaveProperty(
      'feature',
    );
    delete process.env.USAGE_ROLLUP;
  });
});
