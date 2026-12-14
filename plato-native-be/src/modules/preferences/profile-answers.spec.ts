import {
  dobFromFact,
  dobToFact,
  highestDegree,
  languageLevel,
  parseMoney,
  profileAnswersSchema,
  readAnswers,
  writeAnswers,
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
    expect(answers.pay).toBe('4,500 USD a month');
    expect(answers.years).toBe('3–5');
    expect(answers.notice).toBe('Other');
    expect(other.notice).toBe('3+ months');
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
        dob: '14 March 1999',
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
        relocate: 'Dubai, Riyadh',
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
      relocation_note: 'Dubai, Riyadh',
      availability: '6 weeks',
    });
    expect(out.prefs.work_authorization[0]).toBe('Egypt');
    expect(out.facts).toMatchObject({
      date_of_birth: '1999-03-14',
      nationality: 'Egyptian, Saudi',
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
  });

  it('rejects a bad link with a readable message', () => {
    const body = profileAnswersSchema.parse({
      answers: {
        ...readAnswers(prefs, {}, ctx).answers,
        linkedin: 'not a link',
      },
      other: { refs: '', work: '', notice: '', relocate: '' },
    });
    expect(() => writeAnswers(body, { salary_currency: null })).toThrow(
      /LinkedIn profile/,
    );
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
    expect(dobToFact('14 March 1999')).toBe('1999-03-14');
    expect(dobFromFact('1999-03-14')).toBe('14 March 1999');
    expect(dobToFact('sometime')).toBe('sometime');
    expect(highestDegree(['High school', 'MBA'])).toBe("Master's");
    expect(languageLevel('Elementary')).toBe('Basic');
  });
});
