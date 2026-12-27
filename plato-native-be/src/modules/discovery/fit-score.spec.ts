import {
  canonSkill,
  skillCanon,
  languageNeeds,
  degreeRank,
  fitScore,
  jobBand,
  monthlyUsd,
  seekerSkillSet,
  titleWords,
  type JobFacts,
  type SeekerFacts,
} from './fit-score';
import { yearsFromHistory } from './fit-facts';

const seeker = (o: Partial<SeekerFacts> = {}): SeekerFacts => ({
  skills: [
    'TypeScript',
    'Node.js',
    'NestJS',
    'React.js',
    'Next.js',
    'PostgreSQL',
    'MongoDB',
    'Redis',
    'Docker',
    'AWS',
    'GraphQL',
    'REST APIs',
    'GitHub Actions',
  ],
  pastRoles: ['Full Stack Developer', 'Backend Developer Intern'],
  searchedTitles: ['Full Stack Developer', 'Backend Developer'],
  years: 4,
  yearsLabel: '3-5',
  residence: 'EG',
  workCountries: ['EG', 'SA', 'AE'],
  needsVisa: true,
  willingToRelocate: true,
  salary: { amount: 45000, currency: 'EGP', period: 'MONTHLY' },
  degree: 3,
  languages: ['Arabic', 'English'],
  ...o,
});

const job = (o: Partial<JobFacts> = {}): JobFacts => ({
  title: 'Full Stack Developer',
  keySkills: [
    'Node.js',
    'React',
    'TypeScript',
    'PostgreSQL',
    'Docker',
    'AWS',
    'Git',
    'REST APIs',
  ],
  experienceLevel: '2-5',
  seniority: null,
  remoteType: 'ONSITE',
  countryCodes: ['EG'],
  remoteLocations: [],
  visaSponsorship: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryUnit: null,
  education: ['bachelor degree'],
  language: 'English',
  ...o,
});

describe('canonSkill: one spelling per skill', () => {
  it.each([
    ['Node.js', 'nodejs'],
    ['NodeJS', 'nodejs'],
    ['node', 'nodejs'],
    ['JS', 'javascript'],
    ['k8s', 'kubernetes'],
    ['MS Excel', 'excel'],
    ['React.js', 'react'],
    ['ReactJS', 'react'],
    ['REST APIs', 'rest api'],
    ['RESTful API', 'rest api'],
    ['CI/CD', 'cicd'],
    ['.NET', 'dotnet'],
    ['C#', 'csharp'],
    ['C++', 'cpp'],
    ['Postgres', 'postgresql'],
    ['Full-Stack', 'fullstack'],
    ['Agile/Scrum', 'agile'],
    ['  Tailwind CSS ', 'tailwind'],
  ])('%s → %s', (raw, out) => expect(canonSkill(raw)).toBe(out));

  it('a CV skill brings what it implies', () => {
    const s = seekerSkillSet(['NestJS', 'GitHub Actions', 'MongoDB']);
    for (const k of [
      'nodejs',
      'typescript',
      'javascript',
      'cicd',
      'git',
      'nosql',
    ])
      expect(s.has(k)).toBe(true);
  });
  it('a role title brings its field', () => {
    expect(seekerSkillSet([], ['Full Stack Developer']).has('fullstack')).toBe(
      true,
    );
  });
});

describe('skills written another way score the same', () => {
  const part = (skills: string[], keySkills: string[]) =>
    fitScore(seeker({ skills }), job({ keySkills })).parts.skills!;
  // Several professions: the rule is the grammar, not a list of skills.
  it.each([
    [['Data Governance', 'Data Quality'], ['Data Governance & Data Quality']],
    [['Payroll', 'Employee Relations'], ['Payroll and Employee Relations']],
    [['Menu Planning', 'Food Safety'], ['Menu Planning, Food Safety']],
    [
      ['Patient Care', 'Medication Administration'],
      ['Patient care & medication administration skills'],
    ],
    [
      ['Site Supervision', 'AutoCAD'],
      ['AutoCAD tools', 'Site Supervising'],
    ],
  ])('%j = %j', (apart, written) => {
    expect(part(apart, apart)).toBe(100);
    expect(part(written, apart)).toBe(100);
  });
  it('one of the two skills a posting joins is half', () => {
    expect(part(['Welding'], ['Welding & Pipe Fitting'])).toBeLessThan(100);
    expect(part(['Welding', 'Pipe Fitting'], ['Welding & Pipe Fitting'])).toBe(
      100,
    );
  });
});

describe('titleWords', () => {
  it('drops level words, places and filler; developer = engineer', () => {
    expect(titleWords('Senior Full-Stack Developer, Cairo')).toEqual([
      'fullstack',
      'engineer',
    ]);
    expect(titleWords('Sr. Backend Engineer II')).toEqual([
      'backend',
      'engineer',
    ]);
  });
});

describe('fitScore', () => {
  it('a job that fits on every count scores high, with specific reasons', () => {
    const r = fitScore(seeker(), job());
    expect(r.score).toBeGreaterThanOrEqual(85);
    expect(r.lowConfidence).toBe(false);
    expect(r.reasons[0]).toMatch(/^\d+ of 8 skills$/);
    expect(r.reasons).toContain('Your level');
    expect(r.reasons.length).toBeLessThanOrEqual(3);
  });

  it('another profession scores low, however well place and level fit', () => {
    const r = fitScore(
      seeker(),
      job({
        title: 'Territory Manager',
        keySkills: [
          'Sales',
          'Account Management',
          'Negotiation',
          'CRM',
          'Excel',
        ],
      }),
    );
    expect(r.score).toBeLessThan(20);
    expect(r.reasons).toContain('Different role');
  });

  it('the right title on another stack is a plain match, not a strong one', () => {
    const r = fitScore(
      seeker(),
      job({
        title: 'Senior Backend Developer (Python Django)',
        keySkills: [
          'Python',
          'Django',
          'PostgreSQL',
          'Celery',
          'REST APIs',
          'Docker',
          'Git',
        ],
      }),
    );
    expect(r.score).toBeLessThan(70);
    expect(r.score).toBeGreaterThan(30);
    expect(r.reasons).toContain('Needs Python, Django');
  });

  it('a specialty in the title (QA) is another role', () => {
    const r = fitScore(
      seeker(),
      job({ title: 'Senior Full-Stack QA Engineer' }),
    );
    expect(r.parts.title).toBeLessThan(60);
  });

  it('managing people is another job than doing the work', () => {
    const plain = fitScore(seeker(), job({ title: 'Full Stack Developer' }));
    const manager = fitScore(
      seeker(),
      job({ title: 'Full Stack Development Manager' }),
    );
    expect(manager.parts.title!).toBeLessThan(plain.parts.title!);
  });

  describe('experience', () => {
    it('exact band = full, one band off = partial, far = low', () => {
      const s = seeker();
      expect(
        fitScore(s, job({ experienceLevel: '2-5' })).parts.experience,
      ).toBe(100);
      expect(
        fitScore(s, job({ experienceLevel: '5-10' })).parts.experience,
      ).toBe(70);
      expect(
        fitScore(
          seeker({ years: 1, yearsLabel: '0-2' }),
          job({ experienceLevel: '10+' }),
        ).parts.experience,
      ).toBeLessThanOrEqual(10);
    });
    it('more years than asked is full, whatever the posting asks', () => {
      for (const experienceLevel of ['0-2', '2-5', '5-10', '10+']) {
        const r = fitScore(
          seeker({ years: 12, yearsLabel: '10+' }),
          job({ experienceLevel }),
        );
        expect([experienceLevel, r.parts.experience]).toEqual([
          experienceLevel,
          100,
        ]);
        expect(r.reasons).not.toContain('Below your level');
      }
    });
    it('says how far off', () => {
      const r = fitScore(
        seeker({ years: 1, yearsLabel: '0-2' }),
        job({ experienceLevel: '5-10' }),
      );
      expect(r.reasons).toContain('Needs 5+ years, you have 0-2');
    });
    it('reads LinkedIn level text in other languages, then title words', () => {
      expect(
        jobBand(job({ experienceLevel: null, seniority: 'مستوى المبتدئين' })),
      ).toEqual([0, 2]);
      expect(
        jobBand(job({ experienceLevel: null, seniority: 'Mid-Senior level' })),
      ).toEqual([3, 10]);
      expect(
        jobBand(
          job({
            experienceLevel: null,
            seniority: null,
            title: 'Senior Engineer',
          }),
        ),
      ).toEqual([5, 10]);
      expect(
        jobBand(
          job({
            experienceLevel: null,
            seniority: 'Not Applicable',
            title: 'Engineer',
          }),
        ),
      ).toBeNull();
    });
  });

  describe('place and work rights', () => {
    it('remote open to where they live', () => {
      const r = fitScore(
        seeker(),
        job({
          remoteType: 'REMOTE',
          countryCodes: [],
          eligibility: 'open',
          remoteLocations: ['Egypt'],
        }),
      );
      expect(r.parts.place).toBe(100);
      expect(r.reasons).toContain('Remote from Egypt');
    });
    it('remote only elsewhere is close to zero', () => {
      const r = fitScore(
        seeker(),
        job({
          remoteType: 'REMOTE',
          countryCodes: [],
          eligibility: 'restricted',
          remoteLocations: ['United States'],
        }),
      );
      expect(r.parts.place).toBe(5);
      expect(r.reasons).toContain('Hires only in United States');
    });
    it('on-site in a country they may work in', () => {
      expect(
        fitScore(seeker(), job({ countryCodes: ['AE'] })).parts.place,
      ).toBe(85);
    });
    it('a country they chose is full, living elsewhere and not set to relocate', () => {
      const at = (o: Partial<SeekerFacts>, code = 'EG', visa = false) =>
        fitScore(
          seeker({
            residence: 'AE',
            workCountries: ['AE'],
            willingToRelocate: false,
            needsVisa: false,
            chosenCountries: ['AE', 'EG', 'SA'],
            ...o,
          }),
          job({ countryCodes: [code], visaSponsorship: visa }),
        ).parts.place;
      expect([at({}), at({}, 'SA')]).toEqual([100, 100]);
      // Not chosen: as before.
      expect(at({ chosenCountries: ['AE'] })).toBe(30);
      // They said they need a visa, and the posting offers none.
      expect(at({ needsVisa: true })).toBe(10);
      expect(at({ needsVisa: true }, 'EG', true)).toBe(100);
    });
    it('on-site abroad without rights or sponsorship', () => {
      const r = fitScore(
        seeker(),
        job({ countryCodes: ['DE'], visaSponsorship: false }),
      );
      expect(r.parts.place).toBe(20);
      expect(r.reasons).toContain('Needs work rights in Germany');
    });
    it('a sponsor makes it possible', () => {
      expect(
        fitScore(seeker(), job({ countryCodes: ['DE'], visaSponsorship: true }))
          .parts.place,
      ).toBe(60);
    });
  });

  describe('salary', () => {
    it('compares after currency and period', () => {
      // 45,000 EGP a month ≈ $900; $14,400 a year = $1,200 a month.
      const r = fitScore(
        seeker(),
        job({ salaryMax: 14400, salaryCurrency: 'USD', salaryUnit: 'YEAR' }),
      );
      expect(r.parts.salary).toBe(100);
      expect(r.reasons.join(' ')).toMatch(/Pays 33% above your ask/);
    });
    it('below the ask', () => {
      const r = fitScore(
        seeker(),
        job({ salaryMax: 30000, salaryCurrency: 'EGP', salaryUnit: 'MONTH' }),
      );
      expect(r.parts.salary).toBe(25);
      expect(r.reasons).toContain('Pays 33% below your ask');
    });
    it('an unknown currency drops the part', () => {
      expect(
        fitScore(
          seeker(),
          job({ salaryMax: 100, salaryCurrency: 'XYZ', salaryUnit: 'MONTH' }),
        ).parts.salary,
      ).toBeUndefined();
    });
    it('monthlyUsd', () => {
      expect(monthlyUsd(120000, 'USD', 'YEAR')).toBe(10000);
      expect(monthlyUsd(50, 'USD', 'HOUR')).toBe(8400);
      expect(monthlyUsd(5000, 'USD', null)).toBe(5000);
      expect(monthlyUsd(90000, 'USD', null)).toBe(7500);
    });
  });

  describe('education and language', () => {
    it('a language they do not speak', () => {
      const r = fitScore(seeker(), job({ language: 'German' }));
      expect(r.reasons).toContain('Needs German');
    });
    it('degree ranks', () => {
      expect(degreeRank('B.Sc. in Computer Science')).toBe(3);
      expect(degreeRank("Master's")).toBe(4);
      expect(degreeRank('PhD')).toBe(5);
      expect(degreeRank('Backend Engineering Diploma')).toBe(2);
      expect(degreeRank('bachelor degree')).toBe(3);
      expect(degreeRank('postgraduate degree')).toBe(4);
    });
    it('the lowest degree a job lists is what it asks', () => {
      const r = fitScore(
        seeker({ degree: 3 }),
        job({ education: ['bachelor degree', 'postgraduate degree'] }),
      );
      expect(r.parts.education).toBe(100);
    });
  });

  describe('missing data is never punished', () => {
    it('a part with no data is dropped and the rest renormalised', () => {
      const full = fitScore(seeker(), job());
      const noEdu = fitScore(seeker({ degree: null, languages: [] }), job());
      expect(noEdu.parts.education).toBeUndefined();
      expect(noEdu.score).toBeGreaterThanOrEqual(full.score - 1);
    });
    it('fewer than 2 parts: low confidence, capped', () => {
      const r = fitScore(
        seeker({
          years: null,
          residence: null,
          workCountries: [],
          salary: null,
          degree: null,
          languages: [],
          pastRoles: [],
          searchedTitles: [],
        }),
        job(),
      );
      expect(r.lowConfidence).toBe(true);
      expect(r.score).toBeLessThanOrEqual(60);
    });
    it('a posting with no skills: low confidence, capped at 75, says why', () => {
      // Title, level and place all fit (the Workora case): 92 before the cap.
      const r = fitScore(
        seeker(),
        job({ title: 'Senior Full-Stack Developer', keySkills: [] }),
      );
      expect(r.parts.skills).toBeUndefined();
      expect(r.lowConfidence).toBe(true);
      expect(r.score).toBeLessThanOrEqual(75);
      expect(r.reasons[0]).toBe('Posting lists no skills');
      // It never ranks above the same job scored on skills.
      expect(r.score).toBeLessThan(fitScore(seeker(), job()).score);
    });
    it('a seeker with no skills: the same cap, another reason', () => {
      const r = fitScore(seeker({ skills: [] }), job());
      expect(r.lowConfidence).toBe(true);
      expect(r.score).toBeLessThanOrEqual(75);
      expect(r.reasons[0]).toBe('No CV skills to compare');
    });
    it('a posting with skills is unchanged: no cap, no flag', () => {
      const r = fitScore(seeker(), job());
      expect(r.parts.skills).toBeDefined();
      expect(r.lowConfidence).toBe(false);
      expect(r.score).toBeGreaterThan(75);
      expect(r.reasons).not.toContain('Posting lists no skills');
    });
    it('nothing at all scores 0', () => {
      const r = fitScore(
        seeker({
          skills: [],
          years: null,
          residence: null,
          workCountries: [],
          salary: null,
          degree: null,
          languages: [],
          pastRoles: [],
          searchedTitles: [],
        }),
        job({ keySkills: [] }),
      );
      expect(r.score).toBe(0);
    });
  });

  it('meaning counts only when given', () => {
    expect(fitScore(seeker(), job()).parts.meaning).toBeUndefined();
    expect(fitScore(seeker(), job(), 0.6).parts.meaning).toBe(100);
  });

  it('scores are whole numbers from 0 to 100', () => {
    for (const j of [
      job(),
      job({ title: 'Nurse', keySkills: ['Patient care'] }),
    ]) {
      const { score } = fitScore(seeker(), j);
      expect(Number.isInteger(score)).toBe(true);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(100);
    }
  });
});

describe('yearsFromHistory', () => {
  const now = new Date('2026-12-15');
  it('counts overlaps once and skips internships when there is real work', () => {
    expect(
      yearsFromHistory(
        [
          {
            title: 'Backend Developer',
            start: '2022-01-01',
            end: '2024-01-01',
          },
          { title: 'Freelance', start: '2023-01-01', end: '2025-01-01' },
          { title: 'Intern', start: '2020-01-01', end: '2021-01-01' },
        ],
        now,
      ),
    ).toBeCloseTo(3, 0);
  });
  it('internships only: they count', () => {
    expect(
      yearsFromHistory(
        [{ title: 'Intern', start: '2026-06-15', end: null }],
        now,
      ),
    ).toBeCloseTo(0.5, 1);
  });
  it('no dates: unknown', () => {
    expect(
      yearsFromHistory([{ title: 'Dev', start: null, end: null }], now),
    ).toBeNull();
  });
});

// Module 2 (2026-12-21): the role by occupation code, skills by the dictionary, typical and common skills.
describe('fitScore by occupation, for any profession', () => {
  const accountant = seeker({
    skills: [
      'Bookkeeping',
      'Accounts Payable',
      'Bank Reconciliation',
      'VAT',
      'Excel',
    ],
    pastRoles: ['محاسب'],
    searchedTitles: ['محاسب'],
    occupations: { searched: ['2411.1'], past: ['2411.1'] }, // accountant
    typicalSkills: new Set(
      ['financial reporting', 'general ledger'].map(skillCanon),
    ),
    commonSkills: new Set(['communication'].map(skillCanon)),
  });
  const posting = (title: string, occupation: string, keySkills: string[]) =>
    job({ title, occupation, keySkills });
  const skills = [
    'Accounts payable',
    'Financial reporting',
    'Bank reconciliations',
    'General ledger',
    'Communication',
  ];

  it('scores the same work under another title and language high, near work in the middle, other work low', () => {
    const same = fitScore(
      accountant,
      posting('Senior Accountant - New Cairo', '2411.1', skills),
    );
    const near = fitScore(accountant, posting('Bookkeeper', '3313.2', skills)); // a neighbour of accountant
    const far = fitScore(
      accountant,
      posting('Staff Nurse', '2221.3', ['Patient care', 'BLS']),
    );
    expect(same.score).toBeGreaterThanOrEqual(75);
    expect(same.reasons).toContain('Role you searched for');
    expect(far.score).toBeLessThan(15);
    expect(far.reasons).toContain('Different role');
    expect(near.score).toBeLessThan(same.score);
    expect(near.score).toBeGreaterThan(far.score);
  });

  it('counts a typical skill of their work at half, only in their work', () => {
    const without = { ...accountant, typicalSkills: new Set<string>() };
    const j = posting('Accountant', '2411.1', [
      'Financial reporting',
      'General ledger',
      'VAT',
    ]);
    expect(fitScore(accountant, j).parts.skills!).toBeGreaterThan(
      fitScore(without, j).parts.skills!,
    );
    const other = posting('Data Analyst', '2511.3', [
      'Financial reporting',
      'General ledger',
      'VAT',
    ]);
    expect(fitScore(accountant, other).parts.skills).toBe(
      fitScore(without, other).parts.skills,
    );
  });

  it('reads skill names through the dictionary', () => {
    expect(skillCanon('Communication skills')).toBe(
      skillCanon('communication'),
    );
  });

  it('caps a posting with no skills at 85 for their own work, 75 otherwise', () => {
    expect(
      fitScore(accountant, posting('Accountant', '2411.1', [])).score,
    ).toBeLessThanOrEqual(85);
    expect(
      fitScore(accountant, posting('Accountant', '2411.1', [])).score,
    ).toBeGreaterThan(75);
    expect(
      fitScore(accountant, posting('Accountant', '', [])).score,
    ).toBeLessThanOrEqual(75);
  });

  it('keeps the title words when an occupation is not known', () => {
    const j = job();
    expect(fitScore(seeker(), j).score).toBe(
      fitScore(seeker(), { ...j, occupation: null }).score,
    );
  });
});

describe('languages a posting asks for', () => {
  const cs = seeker({
    skills: ['Customer service', 'Communication'],
    pastRoles: ['Customer Service Representative'],
    searchedTitles: ['Customer Service Representative'],
    languages: ['Arabic', 'English'],
    residence: 'EG',
  });
  const j = (o: Partial<JobFacts>) =>
    job({
      title: 'Customer Service Representative',
      keySkills: ['Customer service', 'Communication'],
      ...o,
    });

  it('tells a required language from a preferred one', () => {
    expect(
      languageNeeds(j({ title: 'Customer Service - Portuguese Speaker' })),
    ).toEqual([{ lang: 'portuguese', required: true }]);
    expect(
      languageNeeds(
        j({
          keySkills: ['French'],
          description: 'Strong English. French is a plus.',
        }),
      ),
    ).toEqual([{ lang: 'french', required: false }]);
    expect(
      languageNeeds(
        j({
          keySkills: ['German'],
          description: 'You must speak German fluently; Italian is a plus.',
        }),
      ),
    ).toEqual([{ lang: 'german', required: true }]);
  });

  it('caps a missing required language at 55, takes 5 off for a preferred one, nothing for one they speak', () => {
    const base = fitScore(cs, j({})).score;
    const required = fitScore(
      cs,
      j({ title: 'Customer Service - Portuguese Speaker' }),
    );
    expect(required.score).toBeLessThanOrEqual(55);
    expect(required.reasons).toContain('Needs Portuguese');
    const preferred = fitScore(
      cs,
      j({
        keySkills: ['Customer service', 'French'],
        description: 'French is a plus.',
      }),
    );
    expect(preferred.reasons).toContain('French is a plus');
    // A language skill of a language they speak counts as theirs.
    expect(
      fitScore(cs, j({ keySkills: ['Customer service', 'Arabic fluency'] }))
        .reasons,
    ).toContain('2 of 2 skills');
    // Arabic: spoken where they live, even when the CV leaves it out.
    expect(
      fitScore({ ...cs, languages: [] }, j({ title: 'Arabic Speaking Agent' }))
        .reasons,
    ).not.toContain('Needs Arabic');
    expect(base).toBeGreaterThan(55);
  });
});

// "Why this match": each part carries its proof, on a profession far from the fixtures' developer.
describe('fitScore details', () => {
  it('splits the skills, states the years and the degree', () => {
    const fit = fitScore(
      seeker({
        skills: ['IFRS', 'Excel', 'Month-end closing'],
        pastRoles: ['Accountant'],
        searchedTitles: ['Senior Accountant'],
        years: 3,
        yearsLabel: '3',
        degree: 3,
      }),
      job({
        title: 'Senior Accountant',
        keySkills: ['IFRS', 'SAP FI', 'Excel'],
        experienceLevel: '5-10',
        education: ["Master's degree"],
      }),
    );
    expect(fit.details.skills?.have).toEqual(['IFRS', 'Excel']);
    expect(fit.details.skills?.missing).toEqual(['SAP FI']);
    expect(fit.details.skills?.lines[0]).toBe(
      'The job lists 3 skills; your CV shows 2.',
    );
    expect(fit.details.experience?.lines).toEqual(
      expect.arrayContaining([
        'The job asks for 5–10 years (from its experience level).',
        'Your CV shows 3 years.',
      ]),
    );
    expect(fit.details.education?.lines[0]).toMatch(
      /master's degree; yours is a bachelor's degree/,
    );
  });
});
