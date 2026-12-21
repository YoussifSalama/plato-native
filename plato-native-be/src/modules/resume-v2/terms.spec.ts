import { ownTerms } from './own-terms';
import { proven, skillsIn, withTerms } from './terms';

// Skills outside the dictionary: known for one run, from the posting and the CV.
const known = (names: string[], line: string, text = '') =>
  withTerms(names, text, () => skillsIn(line));

it('a phrase matches its other forms, turned round too; a single word only itself', () => {
  expect(known(['financial reporting'], 'Prepared financial reports')).toEqual([
    'Financial reporting',
  ]);
  expect(known(['lesson planning'], 'Planned lessons for 6 classes')).toEqual([
    'Lesson planning',
  ]);
  expect(known(['Accounting'], 'Managed 12 accounts')).toEqual([]);
  expect(known(['Marketing'], 'Studied the market')).toEqual([]);
  expect(known(['sales reporting'], 'Sales, reporting and stock')).toEqual([]);
});

it('a longer skill proves the shorter one inside it, never the other way', () => {
  withTerms(['reconciliation', 'bank reconciliation'], '', () => {
    expect(proven(['Bank reconciliation']).has('Reconciliation')).toBe(true);
    expect(proven(['Reconciliation']).has('Bank reconciliation')).toBe(false);
  });
});

it('everyday words are tools only in a technical text', () => {
  const line = 'Sold cards at American Express with a Go-to-market plan';
  expect(known([], line, line)).toEqual([]);
  expect(known([], 'APIs in Express', 'JavaScript, Docker, MongoDB')).toEqual([
    'Express.js',
  ]);
});

it("reads the CV's own skills list, soft skills left out", () => {
  expect(
    ownTerms(
      'Sara\nCore Skills\nClinical: Wound care, IV therapy; Teamwork\nEducation\nCairo, Egypt',
    ),
  ).toEqual(['Wound care', 'IV therapy']);
});
