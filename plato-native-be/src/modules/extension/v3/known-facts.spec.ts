import type { Candidate } from '../../apply/apply.types';
import { knownFacts, levelOf, phoneParts } from './known-facts';

// The seeker's facts in the shapes forms ask for (owner 27 Dec, the Raya form: Country, Date of Birth Day, Degree).
// Any profession: a nurse, an accountant, a driver; only what the profile or the CV states, nothing made up.

const base = (over: Partial<Candidate> = {}): Candidate => ({
  fullName: 'Karim Nabil',
  firstName: 'Karim',
  lastName: 'Nabil',
  email: 'k@example.com',
  phone: '',
  location: '',
  headline: 'Accountant',
  currentCompany: '',
  summary: '',
  skills: [],
  links: {},
  preferences: {} as Candidate['preferences'],
  languages: [],
  certifications: [],
  hasResume: false,
  country: '',
  totalYears: null,
  facts: {},
  experiences: [],
  educations: [],
  answerBank: {},
  ...over,
});
const map = (c: Candidate, cv?: object) =>
  Object.fromEntries(
    knownFacts(c, cv as never, new Date('2026-12-27T12:00:00Z')).map((f) => [
      f.key,
      f.value,
    ]),
  );

describe('knownFacts', () => {
  it('date of birth: the stored day, its parts and both orders', () => {
    const f = map(base({ birthDate: '1999-03-14' }));
    expect(f['Date of birth']).toBe(
      '1999-03-14 (14/03/1999 day first, 03/14/1999 month first, 14 March 1999; age 27)',
    );
    expect([
      f['Date of birth day'],
      f['Date of birth month'],
      f['Date of birth year'],
    ]).toEqual(['14', 'March (03)', '1999']);
  });

  it('date of birth from the onboarding answer when the column is empty; the age before the birthday', () => {
    const f = map(base({ facts: { date_of_birth: '2000-12-30' } }));
    expect(f['Date of birth']).toContain('age 25');
  });

  it('residence, city, nationality as country and demonym, phone code and the number without it', () => {
    const f = map(
      base({
        location: 'Riyadh, Saudi Arabia',
        country: 'Saudi Arabia',
        phone: '+966 55 123 4567',
        facts: { nationality: 'Egypt, Saudi Arabia' },
      }),
    );
    expect(f).toMatchObject({
      'Country of residence': 'Saudi Arabia',
      City: 'Riyadh',
      Nationality: 'Egypt (Egyptian), Saudi Arabia (Saudi)',
      'Phone country code': '+966 (Saudi Arabia)',
      'Phone without country code': '551234567',
    });
  });

  it('an older "Egyptian" nationality and a local phone number take the country of residence', () => {
    const f = map(
      base({
        location: 'Giza, Egypt',
        country: 'Egypt',
        phone: '01001234567',
        facts: { nationality: 'Egyptian' },
      }),
    );
    expect(f).toMatchObject({
      Nationality: 'Egypt (Egyptian)',
      'Phone country code': '+20 (Egypt)',
      'Phone without country code': '1001234567',
    });
  });

  it('the country and city from the CV when the profile has none', () => {
    const f = map(base(), {
      contact: { country: 'United Arab Emirates', city: 'Dubai' },
    });
    expect(f).toMatchObject({ 'Country of residence': 'UAE', City: 'Dubai' });
  });

  it("the degree level: the seeker's own pick, with the same education's field, school and year", () => {
    const f = map(
      base({
        facts: { highest_degree: "Bachelor's", graduation: '2019 · GPA 3.4' },
        educations: [
          {
            institution: 'Ain Shams University',
            degree: 'Bachelor of Commerce',
            field: 'Accounting',
            end: '2019-06-01',
          },
        ],
      }),
    );
    expect(f['Highest degree']).toMatch(
      /^Bachelor's \(the same level as: Bachelor, Bachelor's degree, .*BSc.*University degree/,
    );
    expect(f).toMatchObject({
      'Degree title': 'Bachelor of Commerce',
      'Field of study': 'Accounting',
      University: 'Ain Shams University',
      'Graduation year': '2019',
    });
  });

  it('the degree level from the CV when nothing was picked: the highest one', () => {
    const f = map(base(), {
      education: [
        {
          degree: 'B.Sc. Nursing',
          field: 'Nursing',
          institution: 'Cairo University',
          end: '2015',
        },
        {
          degree: 'Master of Science',
          field: 'Public Health',
          institution: 'AUC',
          end: '2019',
        },
      ],
    });
    expect(f['Highest degree']).toMatch(/^Master's/);
    expect(f).toMatchObject({
      'Field of study': 'Public Health',
      University: 'AUC',
      'Graduation year': '2019',
    });
  });

  it('nothing stated, nothing made up', () => {
    expect(knownFacts(base())).toEqual([]);
  });

  it('levelOf and phoneParts', () => {
    expect(
      [
        'University graduate',
        'BSc',
        "Bachelor's Degree",
        'Licence en droit',
      ].map(levelOf),
    ).toEqual(["Bachelor's", "Bachelor's", "Bachelor's", "Bachelor's"]);
    expect(levelOf('PhD in Physics')).toBe('PhD');
    expect(phoneParts('00971 50 111 2222')).toEqual({
      code: 'AE',
      dial: '971',
      national: '501112222',
    });
    expect(phoneParts('123')).toBeNull();
  });
});
