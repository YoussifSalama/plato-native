// 2026-12-04 audit, batch 4: twins merged wrongly, visa/company/technician rules, pay and title matching.
import { dedupeKey } from './dedupe';
import { sameRole } from './dedupe-semantic';
import { NO_SPONSOR } from './discovery-run.helpers';
import { isBlueCollar } from './classify';
import { jobMonthlyUsd } from './salary-sanity';
import { titleHas } from './match-text';

describe('twins', () => {
  const key = (location: string) =>
    dedupeKey({
      company: 'Acme',
      title: 'Accountant',
      location,
      remote_type: 'ONSITE',
    });
  it('two cities in one country are two jobs', () => {
    expect(key('Cairo, Egypt')).not.toBe(key('Alexandria, Egypt'));
    expect(key('Cairo, Egypt')).toBe(key('Cairo Governorate, EG'));
  });
  it('semantic twins need the same role', () => {
    expect(sameRole('Senior Accountant', 'Accountant')).toBe(true);
    expect(sameRole('Accountant', 'Tax Advisor')).toBe(false);
  });
});

describe('visa', () => {
  it.each([
    'We do not offer visa sponsorship.',
    'Unable to sponsor visas for this role.',
  ])('no sponsor: %s', (t) => expect(NO_SPONSOR.test(t)).toBe(true));
  it.each([
    'No problem, visa sponsorship is available.',
    'Not sure? Visa sponsorship is provided.',
  ])('sponsor offered: %s', (t) => expect(NO_SPONSOR.test(t)).toBe(false));
});

describe('technician', () => {
  it('professional technician titles are not blue collar', () => {
    expect(isBlueCollar('IT Support Technician')).toBe(false);
    expect(isBlueCollar('Lab Technician')).toBe(false);
  });
});

describe('pay', () => {
  it('a big monthly figure in a weak currency stays monthly', () => {
    expect(jobMonthlyUsd({ salary_max: 30_000, salary_currency: 'EGP' })).toBe(
      600,
    );
    expect(jobMonthlyUsd({ salary_max: 120_000, salary_currency: 'USD' })).toBe(
      10_000,
    );
    expect(jobMonthlyUsd({ salary_max: 2_000, salary_currency: 'OMR' })).toBe(
      5_200,
    );
  });
});

describe('titleHas', () => {
  it('any order, joined words', () => {
    expect(titleHas('Frontend Engineer', 'Front End Developer')).toBe(true);
    expect(
      titleHas('Customer Service Representative', 'Service Customer Agent'),
    ).toBe(true);
    expect(titleHas('Frontend Engineer', 'Backend Engineer')).toBe(false);
  });
});
