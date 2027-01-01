import { batchNews, ledgerNews, tokensNews } from './reminder-rules';

const label = (k: string) => k.toUpperCase();
const row = (kind: string, amount: number, meta: object) =>
  ledgerNews({ kind, amount, meta }, label);

describe('what is worth telling about tokens and plans', () => {
  it('a plan that ended, and one the team set, are told', () => {
    expect(
      row('grant', 0, { reason: 'plan_lapsed', from_plan: 'pro' })?.title,
    ).toBe('Your PRO plan has ended');
    expect(
      row('grant', 5, { reason: 'plan_change', plan: 'max', admin: 'a' })
        ?.title,
    ).toBe('You are on the MAX plan now');
  });

  it("the team's tokens are told, without the reason they wrote", () => {
    const n = row('adjust', 500, { admin: 'a', reason: 'angry customer' });
    expect(n?.title).toBe('500 tokens were added');
    expect(JSON.stringify(n)).not.toContain('angry');
    expect(row('adjust', -20, { admin: 'a' })?.status).toBe('TOKENS_REMOVED');
  });

  it('a monthly refill, a paid plan and a refund stay quiet here (payments tells of those)', () => {
    expect(row('grant', 9, { reason: 'monthly_reset' })).toBeNull();
    expect(row('grant', 9, { reason: 'plan_change', plan: 'pro' })).toBeNull();
    expect(row('topup', 9, { pack: 'x', ref: 'y' })).toBeNull();
    expect(row('adjust', -9, { reason: 'refund' })).toBeNull();
  });

  it('low is under 15% of the month, out is under one token', () => {
    expect(tokensNews(150, 1000)).toBeNull();
    expect(tokensNews(149.9, 1000)?.title).toBe('149 tokens left');
    expect(tokensNews(0.4, 1000)?.status).toBe('TOKENS_OUT');
    expect(tokensNews(-3, 1000)?.status).toBe('TOKENS_OUT');
  });
});

describe('a finished round', () => {
  it('counts what was sent and what was not', () => {
    const n = batchNews([
      'SUBMITTED_CONFIRMED',
      'SUBMITTED_ATTESTED',
      'FAILED',
    ]);
    expect(n?.title).toBe('Plato sent 2 applications');
    expect(n?.body).toContain("1 didn't go through");
  });
  it('one job, or a round that was only skipped, is not news', () => {
    expect(batchNews(['FAILED'])).toBeNull();
    expect(batchNews(['SKIPPED', 'CANCELLED'])).toBeNull();
  });
});
