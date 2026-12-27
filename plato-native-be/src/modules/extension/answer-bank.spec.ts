import {
  bankAnswer,
  bankByWords,
  bankKey,
  mergeHits,
  noticeValue,
  profileWrite,
} from './answer-bank';

// An answer to a missing question also fills the profile field it is about (owner 27 Dec), only when it fits that field;
// and the question bank is searched by words when the vectors are off.

describe('profileWrite: the profile field a question is about', () => {
  it.each([
    [
      'What is your current salary?',
      '25000 EGP a month',
      { facts: { current_salary: '25000 EGP a month' } },
    ],
    ['Nationality', 'Egyptian', { facts: { nationality: 'Egypt' } }],
    [
      'Citizenship',
      'Egypt and Saudi Arabia',
      { facts: { nationality: 'Egypt, Saudi Arabia' } },
    ],
    [
      'Highest level of education',
      'BSc in Nursing',
      { facts: { highest_degree: "Bachelor's" } },
    ],
    ['Your gender', 'female', { facts: { gender: 'Female' } }],
    ['Military status', 'Exempted', { facts: { military_status: 'Exempted' } }],
    [
      'Do you have a driving license?',
      'Yes',
      { facts: { driving_license: 'Yes' } },
    ],
  ])('%s = %s', (q, v, want) => expect(profileWrite(q, v)).toEqual(want));

  it('a date of birth writes the onboarding answer and the date column', () => {
    expect(profileWrite('Date of birth', '14 March 1999')).toEqual({
      facts: { date_of_birth: '1999-03-14' },
      birth_date: new Date('1999-03-14T00:00:00Z'),
    });
  });

  it('the notice period goes to the preferences', () => {
    expect(profileWrite('What is your notice period?', '2 weeks')).toEqual({
      availability: 'two_weeks',
    });
    expect(
      ['Immediately', '1 month', '3 months', 'it depends'].map(noticeValue),
    ).toEqual(['immediately', 'one_month', 'three_plus_months', undefined]);
  });

  it('nothing when the answer does not fit the field, or the question is about no profile field', () => {
    expect(profileWrite('Date of Birth Day', '14')).toBeNull();
    expect(profileWrite('Nationality', 'Planet Mars')).toBeNull();
    expect(profileWrite('Why do you want to work here?', 'Because')).toBeNull();
    expect(profileWrite('Current salary', '   ')).toBeNull();
  });
});

describe('the question bank searched by words', () => {
  const rows = [
    {
      key: bankKey('Expected monthly salary (EGP)'),
      question: 'Expected monthly salary (EGP)',
      value: '30000',
      job_title: 'Accountant',
      company: 'Raya',
    },
    {
      key: bankKey('Do you have a valid driving licence?'),
      question: 'Do you have a valid driving licence?',
      value: 'Yes',
    },
    {
      key: bankKey('How did you hear about us?'),
      question: 'How did you hear about us?',
      value: 'LinkedIn',
    },
    {
      key: bankKey('ما هو راتبك المتوقع؟'),
      question: 'ما هو راتبك المتوقع؟',
      value: '30000',
    },
  ];

  it('the same question first, then the ones sharing its words; none sharing nothing', () => {
    expect(bankByWords(rows, 'Expected monthly salary (EGP)')[0]).toMatchObject(
      { value: '30000', sim: 1 },
    );
    expect(bankByWords(rows, 'What is your expected salary?')[0]).toMatchObject(
      { question: 'Expected monthly salary (EGP)' },
    );
    expect(bankByWords(rows, 'Years of SAP experience')).toEqual([]);
    expect(bankByWords(rows, 'ما هو راتبك المتوقع؟')[0]).toMatchObject({
      sim: 1,
    });
  });

  it('the answer for the model: matches with the job they were asked for, or plainly none', () => {
    const text = bankAnswer('Expected salary', [
      { ...rows[0], sim: 0.82 },
      { ...rows[2], sim: 0.2 },
    ]);
    expect(text).toContain(
      '1. "Expected monthly salary (EGP)": 30000 (similarity 0.82; asked for Accountant at Raya)',
    );
    expect(text).not.toContain('LinkedIn'); // too far to offer
    expect(bankAnswer('Years of SAP', [])).toMatch(
      /^No saved answer matches "Years of SAP"/,
    );
  });

  it('merged hits keep the higher score of each entry', () => {
    const m = mergeHits(
      [{ ...rows[0], sim: 0.6 }],
      [
        { ...rows[0], sim: 0.9 },
        { ...rows[1], sim: 0.5 },
      ],
    );
    expect(m.map((h) => [h.value, h.sim])).toEqual([
      ['30000', 0.9],
      ['Yes', 0.5],
    ]);
  });
});
