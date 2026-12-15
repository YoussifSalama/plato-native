import {
  birthDateRange,
  countryOf,
  dobFromFact,
  highestDegree,
  languageOf,
  languageLevel,
  parseMoney,
  profileAnswersSchema,
  readAnswers,
  writeAnswers,
  yearsFromExperience,
} from './profile-answers';

const prefs = {
  source: 'AI_SUGGESTED',
  roles: ['ERP Consultant'],
  seniority: 'manager',
  seniority_levels: [],
  preferred_job_types: ['full_time', 'temporary'],
  work_setup: ['any'],
  preferred_locations: ['Cairo'],
  preferred_industries: ['software', 'healthcare'],
  start_timeline: null,
  salary_text: null,
  salary_max: 4500,
  salary_currency: 'USD',
  salary_period: 'MONTHLY',
  company_size: null,
  work_language: null,
  avoid_words: [],
  years_experience: '5-10',
  linkedin_url: null,
  portfolio_url: null,
  work_authorization: [],
  visa_sponsorship_required: false,
  sponsorship_note: null,
  availability: 'three_plus_months',
  willing_to_relocate: true,
  relocation_note: 'Gulf countries only',
};
const ctx = {
  languages: [
    { language: 'English', proficiency: 'Full professional proficiency' },
    { language: 'Arabic', proficiency: 'Native or bilingual' },
  ],
  degrees: ['B.Sc. in Computer Engineering'],
  hasPhoto: false,
  wish: ['Vodafone'],
};

describe('profile answers (onboarding 1b)', () => {
  it('reads stored fields as the design labels', () => {
    const { answers, other } = readAnswers(
      prefs,
      { travel: 'No travel', military_status: 'Not applicable' },
      ctx,
    );
    expect(answers.level).toEqual(['Lead / Manager']);
    expect(answers.type).toEqual(['Full-time']);
    expect(answers.style).toEqual(['Remote', 'Hybrid', 'On-site']);
    expect(answers.inds).toEqual(['Software & SaaS']);
    expect(answers.pay).toBe('4500 USD a month');
    expect(answers.years).toBe('3–5');
    expect(answers.notice).toBe('Other');
    expect(other.notice).toBe('13 weeks');
    expect(answers.relocate).toBe('Gulf only');
    expect(answers.visa).toBe(''); // not confirmed yet: unanswered, not "No"
    expect(answers.degree).toBe("Bachelor's");
    expect(answers.langs2).toEqual([
      { name: 'English', level: 'Fluent' },
      { name: 'Arabic', level: 'Native' },
    ]);
    expect(answers.travel).toBe('None');
    expect(answers.military).toBe("Doesn't apply");
    expect(answers.wish).toEqual(['Vodafone']);
  });

  it('round-trips a full save', () => {
    const body = profileAnswersSchema.parse({
      answers: {
        titles: ['Business Development Associate'],
        level: ['Mid', 'Senior'],
        type: ['Full-time'],
        style: ['Hybrid'],
        places: ['Cairo'],
        when: 'Within a month',
        pay: '4,500 USD a month',
        neg: 'Negotiable',
        size: 'Startup',
        lang: 'English',
        inds: ['Banking'],
        avoid: ['Sales'],
        dob: '1999-03-14',
        gender: 'Male',
        marital: 'Single',
        nationality: ['Egyptian', 'Saudi'],
        address: '12 Street 9, Maadi',
        degree: "Master's",
        grad: '2024 · GPA 3.4',
        langs2: [{ name: 'French', level: 'Basic' }],
        years: '6–10',
        cur: '30,000 EGP a month',
        linkedin: 'https://linkedin.com/in/raef',
        site: '',
        refs: 'Add people',
        work: 'Egypt + Gulf',
        visa: 'Outside Egypt',
        military: 'Completed',
        license: 'Yes',
        car: 'No',
        check: 'Yes',
        notice: 'Other',
        relocate: 'Specific places',
        travel: 'Up to 25%',
        shifts: 'Sometimes',
      },
      other: {
        refs: 'Sara Adel, former manager',
        work: '',
        notice: '6 weeks',
        relocate: 'UAE, Saudi Arabia',
      },
    });
    const out = writeAnswers(body, { salary_currency: null });
    expect(out.prefs).toMatchObject({
      seniority_levels: ['mid', 'senior'],
      seniority: 'mid',
      salary_max: 4500,
      salary_currency: 'USD',
      salary_period: 'MONTHLY',
      preferred_industries: ['finance'],
      years_experience: '6-10',
      linkedin_url: 'https://linkedin.com/in/raef',
      portfolio_url: null,
      visa_sponsorship_required: true,
      willing_to_relocate: true,
      relocation_note: 'UAE, Saudi Arabia',
      availability: '6 weeks',
    });
    expect(out.prefs.work_authorization[0]).toBe('Egypt');
    expect(out.facts).toMatchObject({
      date_of_birth: '1999-03-14',
      nationality: 'Egypt, Saudi Arabia',
      current_salary: '30000 EGP a month',
      references: 'Sara Adel, former manager',
      own_car: 'No',
      salary_negotiable: 'Yes',
    });

    const back = readAnswers(
      { ...prefs, ...out.prefs, source: 'USER_CONFIRMED' },
      out.facts,
      {
        ...ctx,
        languages: [{ language: 'French', proficiency: 'Basic' }],
        degrees: [],
      },
    );
    for (const k of Object.keys(body.answers) as (keyof typeof body.answers)[])
      expect([k, back.answers[k]]).toEqual([k, body.answers[k]]);
    expect(back.other).toEqual({ ...body.other, work: '' });
    // Written the way the screen's controls send them.
    expect(body.answers.pay).toBe('4500 USD a month');
    expect(body.answers.nationality).toEqual(['Egypt', 'Saudi Arabia']);
  });

  const base = () =>
    readAnswers({ ...prefs, availability: null }, {}, ctx).answers;
  const none = { refs: '', work: '', notice: '', relocate: '' };
  const errorOf = (answers: object, other: object = none) => {
    const r = profileAnswersSchema.safeParse({
      answers: { ...base(), ...answers },
      other,
    });
    return r.success ? null : r.error.issues.map((i) => i.message).join(' | ');
  };

  it('rejects what is not an accurate answer, with a readable message', () => {
    const { min, max } = birthDateRange();
    expect(errorOf({ linkedin: 'not a link' })).toMatch(/LinkedIn profile/);
    expect(errorOf({ linkedin: 'https://example.com/me' })).toMatch(
      /linkedin\.com/,
    );
    expect(errorOf({ site: 'nope' })).toMatch(/Portfolio or website/);
    expect(errorOf({ dob: '2099-01-01' })).toMatch(/Date of birth/);
    expect(errorOf({ dob: '14 March 1999' })).toMatch(/Date of birth/);
    expect(errorOf({ dob: '1999-02-30' })).toMatch(/Date of birth/);
    expect(errorOf({ dob: max })).toBeNull(); // exactly 16
    expect(errorOf({ dob: min })).toBeNull(); // exactly 80
    expect(
      errorOf({ dob: `${Number(max.slice(0, 4)) + 1}${max.slice(4)}` }),
    ).toMatch(/16 to 80/);
    expect(errorOf({ nationality: ['Martian'] })).toMatch(/Nationality/);
    expect(errorOf({ pay: 'lots of money' })).toMatch(/Expected salary/);
    expect(errorOf({ pay: '-5 USD a month' })).toMatch(/Expected salary/);
    expect(errorOf({ pay: '4500' })).toMatch(/currency/); // no currency
    expect(errorOf({ cur: '0 EGP a month' })).toMatch(/Current salary/);
    expect(errorOf({ grad: 'sometime' })).toMatch(/Graduation/);
    expect(errorOf({ grad: '1890' })).toMatch(/Graduation/);
    expect(errorOf({ grad: '2024 · GPA 0' })).toMatch(/Graduation/);
    expect(errorOf({ grad: '2024' })).toBeNull();
    expect(errorOf({ address: 'x' })).toMatch(/Full address/);
    expect(errorOf({ gender: 'Robot' })).not.toBeNull();
    expect(errorOf({ refs: 'Add people' })).toMatch(/References/);
    expect(errorOf({ work: 'Other' }, { ...none, work: 'Atlantis' })).toMatch(
      /Allowed to work in/,
    );
    expect(errorOf({ notice: 'Other' }, { ...none, notice: 'soon' })).toMatch(
      /Notice period/,
    );
    expect(
      errorOf({ notice: 'Other' }, { ...none, notice: '60 weeks' }),
    ).toMatch(/Notice period/);
    expect(
      errorOf({ relocate: 'Specific places' }, { ...none, relocate: '' }),
    ).toMatch(/Willing to relocate/);
    expect(
      errorOf(
        { work: 'Other', notice: 'Other', relocate: 'Specific places' },
        { ...none, work: 'Egypt, UAE', notice: '6 weeks', relocate: 'Qatar' },
      ),
    ).toBeNull();
  });

  it('reads older free-text saves in the formats the screen now writes', () => {
    const { answers, other } = readAnswers(
      {
        ...prefs,
        salary_text: '$60k a year',
        relocation_note: 'Dubai, Riyadh',
        availability: '45 days',
      },
      {
        date_of_birth: '14 March 1999',
        nationality: 'Egyptian, Martian, Saudi',
        graduation: 'Class of 2019, GPA 3.2',
        current_salary: 'a lot',
      },
      {
        ...ctx,
        languages: [{ language: 'Arabic (Native)', proficiency: null }],
      },
    );
    expect(answers.dob).toBe('1999-03-14');
    expect(answers.pay).toBe('60000 USD a year');
    expect(answers.nationality).toEqual(['Egypt', 'Saudi Arabia']);
    expect(answers.grad).toBe('2019 · GPA 3.2');
    expect(answers.cur).toBe('');
    expect(answers.langs2[0].name).toBe('Arabic');
    expect(answers.relocate).toBe('Specific places');
    expect(other.relocate).toBe('UAE, Saudi Arabia');
    expect(other.notice).toBe('7 weeks');
    // No graduation saved: the CV's year shows.
    expect(
      readAnswers(prefs, {}, { ...ctx, gradYear: 2019 }).answers.grad,
    ).toBe('2019');
    expect(
      readAnswers(prefs, {}, { ...ctx, birthDate: new Date('1990-05-02') })
        .answers.dob,
    ).toBe('1990-05-02');
  });

  it('counts years of experience from the CV dates', () => {
    const now = new Date('2026-12-15');
    expect(
      yearsFromExperience(
        [
          { start_date: '2022-01-01', end_date: null },
          { start_date: '2019-06-01', end_date: '2021-12-01' },
        ],
        now,
      ),
    ).toBe('6-10');
    // Overlapping jobs count once.
    expect(
      yearsFromExperience(
        [
          { start_date: '2020-01-01', end_date: '2023-01-01' },
          { start_date: '2021-01-01', end_date: '2022-01-01' },
        ],
        now,
      ),
    ).toBe('3-5');
    expect(yearsFromExperience([{ start_date: null, end_date: null }])).toBe(
      null,
    );
  });

  it('knows countries and languages from the lists', () => {
    expect(countryOf('Egyptian')).toBe('Egypt');
    expect(countryOf('eg')).toBe('Egypt');
    expect(countryOf('United Arab Emirates')).toBe('UAE');
    expect(countryOf('Cairo')).toBeNull();
    expect(languageOf('arabic')).toBe('Arabic');
    expect(languageOf('English - fluent')).toBe('English');
    expect(languageOf('Klingon')).toBeNull();
  });

  it('parses money, dates, degrees and language levels', () => {
    expect(parseMoney('$60k a year')).toEqual({
      amount: 60000,
      currency: 'USD',
      period: 'YEARLY',
    });
    expect(parseMoney('30,000 EGP')).toEqual({
      amount: 30000,
      currency: 'EGP',
      period: 'MONTHLY',
    });
    expect(parseMoney('')).toEqual({
      amount: null,
      currency: null,
      period: 'MONTHLY',
    });
    expect(dobFromFact('14 March 1999')).toBe('1999-03-14');
    expect(dobFromFact('1999-03-14')).toBe('1999-03-14');
    expect(dobFromFact('sometime')).toBe('');
    expect(highestDegree(['High school', 'MBA'])).toBe("Master's");
    expect(languageLevel('Elementary')).toBe('Basic');
  });
});
