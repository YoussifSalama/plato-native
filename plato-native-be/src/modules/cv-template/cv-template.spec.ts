jest.mock('@openai/agents', () => ({ Agent: class {}, run: jest.fn() }));
jest.mock('../usage/usage', () => ({
  metered: (_f: string, _m: string, r: unknown) => r,
}));
import { run } from '@openai/agents';
import {
  buildCv,
  checks,
  cleanTitle,
  CvBody,
  dropUnbacked,
  experienceYears,
  fileName,
  fit,
  gapHits,
  groundIssue,
  monthKnown,
  normDate,
  Post,
  sectionsOf,
  Seeker,
  tidy,
  toMarkdown,
} from './cv-template';

const NOW = new Date('2026-12-27T00:00:00Z');
const runMock = run as unknown as jest.Mock;
// Each mocked model answer, in call order.
const answers = (...outs: unknown[]) => {
  runMock.mockReset();
  for (const o of outs)
    runMock.mockResolvedValueOnce({
      finalOutput: o,
      rawResponses: [{ usage: { inputTokens: 100, outputTokens: 50 } }],
    });
};
const measureMd = (cv: Parameters<typeof toMarkdown>[0]) =>
  Promise.resolve({ pages: 1, text: toMarkdown(cv) });

const post = (p: Partial<Post>): Post => ({
  job_title: 'Role',
  years: null,
  must_have: [],
  nice_to_have: [],
  soft_skills: [],
  duties: [],
  languages: [],
  location: null,
  work_type: null,
  certificates: [],
  asks_gpa: false,
  ...p,
});
const seeker = (
  name: string,
  source: string,
  more: Partial<Seeker> = {},
): Seeker => ({
  name,
  email: 'me@example.com',
  phone: '+20 100 123 4567',
  city: 'Cairo',
  country: 'Egypt',
  linkedin: null,
  skills: [],
  jobs: [],
  source,
  ...more,
});
const body = (b: Partial<CvBody>): CvBody => ({
  stage: 'experienced',
  summary: '',
  skills: [],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
  languages: [],
  duties: [],
  ...b,
});
// A bullet and the quotes from the seeker's data it restates.
const b = (text: string, ...facts: string[]) => ({ text, facts });
const job = (title: string) => ({
  title,
  company: 'Acme',
  description: 'the post',
  location: 'Cairo, Egypt',
  work_type: 'Hybrid',
});
type Exp = CvBody['experience'][number];
const exp = (e: Partial<Exp>): Exp => ({
  title: 'Role',
  company: 'Co',
  city: null,
  country: null,
  start: '2020',
  end: 'Present',
  bullets: [],
  ...e,
});

describe('cv-template: dates, title and file name', () => {
  it('writes every date the same way, such as March 2024', () => {
    expect(normDate('Mar 2024')).toBe('March 2024');
    expect(normDate('Sept. 2021')).toBe('September 2021');
    expect(normDate('03/2024')).toBe('March 2024');
    expect(normDate('2024-03')).toBe('March 2024');
    expect(normDate('present')).toBe('Present');
    expect(normDate('Expected Jun 2027')).toBe('Expected June 2027');
    expect(normDate('2019')).toBe('2019');
  });

  it('names the file FirstName LastName Resume, with no title around the name', () => {
    expect(fileName({ name: 'Eng. Mona Adel, CPA' })).toBe(
      'Mona Adel Resume.pdf',
    );
    expect(fileName({ name: 'Abdel-Rahman Saad' })).toBe(
      'Abdel-Rahman Saad Resume.pdf',
    );
  });

  it('(9) keeps the post title word for word, without a trailing team or code', () => {
    expect(cleanTitle('Senior Full Stack Developer, GISACC')).toBe(
      'Senior Full Stack Developer',
    );
    expect(cleanTitle('Accountant - ETIC')).toBe('Accountant');
    expect(cleanTitle('Sales Executive (Remote)')).toBe('Sales Executive');
    expect(cleanTitle('Recruiter - Talent Acquisition Team')).toBe('Recruiter');
    expect(cleanTitle('Finance Manager, Cairo')).toBe('Finance Manager, Cairo');
    expect(cleanTitle('Full Stack Developer')).toBe('Full Stack Developer');
  });
});

describe('cv-template: tidy (an accountant)', () => {
  const src =
    'Ahmed Hassan. Accountant, Juhayna, Mar 2020 - now. Junior Accountant, PwC, Jul 2018 - Feb 2020. General ledger, IFRS, Accounts payable, Accounts receivable, Budgeting, Forecasting, Audit, SAP, Excel, VAT returns, Payroll, Power BI, Cost accounting, Teamwork, Communication, Leadership, Time management, Problem solving. Bachelor of Commerce, Accounting, Cairo University, June 2017, GPA 2.4/4.0. CMA, IMA, May 2022.';
  const p = post({
    job_title: 'Senior Accountant',
    must_have: ['SAP', 'IFRS', 'VAT returns', 'Excel'],
    nice_to_have: ['Power BI'],
    certificates: ['Certified Management Accountant (CMA)'],
  });
  const cv = tidy(
    body({
      projects: [
        {
          name: 'Close tool',
          context: 'Personal project',
          date: null,
          bullets: [b('Built it')],
        },
      ],
      skills: [
        {
          group: 'Soft',
          items: [
            'Teamwork',
            'Communication',
            'Leadership',
            'Time management',
            'Problem solving',
          ],
        },
        {
          group: 'Accounting',
          items: [
            'General ledger',
            'ifrs',
            'Accounts payable',
            'Accounts receivable',
            'Budgeting',
            'Forecasting',
            'Audit',
            'SAP',
            'Excel (Expert)',
            'VAT Returns',
            'Payroll',
            'Power BI 90%',
            'Cost accounting',
          ],
        },
      ],
      experience: [
        exp({
          title: 'Junior Accountant',
          company: 'PwC',
          start: '2018-07',
          end: 'Feb 2020',
          bullets: ['a', 'b', 'c', 'd', 'e'].map((x) => b(x)),
        }),
        exp({
          title: 'Accountant',
          company: 'Juhayna',
          city: 'Cairo',
          country: 'Egypt',
          start: 'Mar 2020',
          end: 'present',
          bullets: ['1', '2', '3', '4', '5', '6', '7'].map((x) => b(x)),
        }),
      ],
      education: [
        {
          degree: 'High School Diploma',
          major: null,
          university: 'Cairo Secondary School',
          city: null,
          country: null,
          date: '2013',
          gpa: null,
        },
        {
          degree: 'Bachelor of Commerce',
          major: 'Accounting',
          university: 'Cairo University',
          city: 'Cairo',
          country: 'Egypt',
          date: 'Jun 2017',
          gpa: '2.4 out of 4.0',
        },
      ],
      certifications: [{ name: 'CMA', issuer: 'IMA', date: '2022-05' }],
    }),
    p,
    seeker('Eng. Ahmed Hassan, CPA', src),
    NOW,
  );

  it('keeps 15 skills at most, the post spelling and the post skills first, with no ratings', () => {
    const all = cv.skills.flatMap((g) => g.items);
    expect(all).toHaveLength(15);
    expect(cv.skills[0].group).toBe('Accounting');
    expect(all.slice(0, 6)).toEqual([
      'IFRS',
      'SAP',
      'Excel',
      'VAT returns',
      'Power BI',
      'General ledger',
    ]);
    expect(all).not.toContain('Leadership');
  });

  it('puts the newest job first and trims bullets: 5 for recent, 3 for older', () => {
    expect(cv.experience.map((e) => e.company)).toEqual(['Juhayna', 'PwC']);
    expect(cv.experience[0]).toMatchObject({
      start: 'March 2020',
      end: 'Present',
    });
    expect(cv.experience[0].bullets).toHaveLength(5);
    expect(cv.experience[1]).toMatchObject({
      start: 'July 2018',
      end: 'February 2020',
    });
    expect(cv.experience[1].bullets).toHaveLength(3);
  });

  it('drops PROJECTS for an experienced CV, high school next to a degree, a weak GPA', () => {
    expect(cv.projects).toEqual([]);
    expect(cv.education).toHaveLength(1);
    expect(cv.education[0]).toMatchObject({
      university: 'Cairo University',
      gpa: null,
      date: 'June 2017',
    });
  });

  it("copies the post's full certificate name, writes the header from the seeker's data", () => {
    expect(cv.certifications[0]).toMatchObject({
      name: 'Certified Management Accountant (CMA)',
      date: 'May 2022',
    });
    expect(cv.name).toBe('Ahmed Hassan');
    expect(cv.job_title).toBe('Senior Accountant');
    expect(cv.contact).toBe('Cairo, Egypt | +20 100 123 4567 | me@example.com');
    expect(sectionsOf(cv)).toEqual([
      'SUMMARY',
      'SKILLS',
      'EXPERIENCE',
      'EDUCATION',
      'CERTIFICATIONS',
    ]);
  });
});

describe('cv-template: a student with no experience', () => {
  const src =
    'Sara Mahmoud. Statistics student, Cairo University, Expected June 2027, GPA 3.7/4.0. El Orman School 2022. Sales dashboard, Cairo University, Jan 2026: built a sales dashboard using SQL, Python and Power BI. Survey, Mar 2025: analyzed a survey with Python. Blog 2025: wrote a blog in WordPress. Arabic.';
  const p = post({
    job_title: 'Junior Data Analyst',
    must_have: ['SQL', 'Power BI', 'Python'],
  });
  const cv = tidy(
    body({
      stage: 'student',
      summary:
        'Final-year Statistics student at Cairo University with hands-on experience in SQL and Power BI from a graduation project.',
      projects: [
        {
          name: 'Blog',
          context: 'Personal project',
          date: '2025',
          bullets: [
            b('Wrote a blog in WordPress.', 'wrote a blog in WordPress'),
          ],
        },
        {
          name: 'Sales dashboard',
          context: 'Cairo University',
          date: 'Jan 2026',
          bullets: [
            b(
              'Built a sales dashboard using SQL, Python and Power BI.',
              'built a sales dashboard using SQL, Python and Power BI',
            ),
          ],
        },
        {
          name: 'Survey',
          context: 'Cairo University',
          date: 'Mar 2025',
          bullets: [
            b(
              'Analyzed a survey with Python.',
              'analyzed a survey with Python',
            ),
          ],
        },
      ],
      education: [
        {
          degree: 'Thanaweya Amma',
          major: null,
          university: 'El Orman School',
          city: null,
          country: null,
          date: '2022',
          gpa: null,
        },
        {
          degree: 'Bachelor of Science',
          major: 'Statistics',
          university: 'Cairo University',
          city: 'Cairo',
          country: 'Egypt',
          date: 'Expected Jun 2027',
          gpa: '3.7 out of 4.0',
        },
      ],
      languages: [{ language: 'Arabic', level: 'Native' }],
    }),
    p,
    seeker('Sara Mahmoud', src),
    NOW,
  );

  it('moves EDUCATION above, keeps the project with most post skills first, drops CERTIFICATIONS when none', () => {
    expect(sectionsOf(cv)).toEqual([
      'SUMMARY',
      'SKILLS',
      'EDUCATION',
      'PROJECTS',
      'LANGUAGES',
    ]);
    expect(cv.projects.map((x) => x.name)).toEqual([
      'Sales dashboard',
      'Survey',
    ]);
    expect(cv.education).toEqual([
      expect.objectContaining({
        gpa: '3.7 out of 4.0',
        date: 'Expected June 2027',
      }),
    ]);
  });

  it('does not ask a no-experience summary for the job title', () => {
    const c = checks(cv, p, seeker('Sara Mahmoud', src), null, NOW);
    expect(c.find((x) => x.id === 'summary_2_3_lines')?.ok).toBe(true);
    expect(c.find((x) => x.id === 'projects_only_early')?.ok).toBe(true);
  });
});

describe('cv-template: checks (a sales CV with mistakes)', () => {
  const src =
    'Omar Nabil. Sales Executive at Etisalat 2019 - 2021. B2B sales with Salesforce. Negotiation.';
  const p = post({
    job_title: 'Sales Executive',
    must_have: ['Salesforce', 'B2B sales'],
  });
  const s = seeker('Omar Nabil', src);
  const tidied = tidy(
    body({
      summary: 'Sales person.',
      experience: [
        exp({
          title: 'Sales Executive',
          company: 'Etisalat',
          start: 'Q1 2019',
          end: 'Present',
          bullets: [
            b('Managed [Company name] accounts.'),
            b('Responsible for 50 clients.', 'B2B sales with Salesforce'),
          ],
        }),
        exp({
          title: 'Sales Executive',
          company: 'Etisalat',
          start: '2019',
          end: '2021',
          bullets: [b('Leads the team. Date of birth: 1990')],
        }),
      ],
    }),
    p,
    s,
    NOW,
  );
  // skills set by hand: tidy would have fixed them
  const cv = {
    ...tidied,
    skills: [
      {
        group: 'Main skills',
        items: ['Negotiation', 'MERN Stack', 'track KPIs'],
      },
    ],
  };
  const failed = Object.fromEntries(
    checks(cv, p, s, { pages: 3, text: '' }, NOW)
      .filter((x) => !x.ok)
      .map((x) => [x.id, x.detail]),
  );

  it('fails each rule the CV breaks', () => {
    expect(Object.keys(failed).sort()).toEqual(
      [
        'action_verb_first',
        'dates_one_format',
        'every_skill_in_a_bullet',
        'facts_from_your_data',
        'must_haves_in_skills',
        'no_personal_details',
        'no_template_text',
        'page_count',
        'reads_in_order',
        'skills_8_to_15',
        'skills_are_short_names',
        'stacks_broken_into_parts',
        'summary_2_3_lines',
        'tense',
      ].sort(),
    );
    expect(failed.dates_one_format).toContain('"Q1 2019"');
    expect(failed.must_haves_in_skills).toContain('"Salesforce"');
    expect(failed.skills_are_short_names).toContain('"track KPIs"');
    expect(failed.tense).toContain('"Managed"');
    expect(failed.tense).toContain('"Leads"');
    expect(failed.facts_from_your_data).toContain('number 50');
    expect(failed.page_count).toBe('3 pages (at most 2)');
  });
});

describe('cv-template: never invent a fact (an HR specialist)', () => {
  const src =
    'Mona Adel. HR Specialist, Raya Holding, May 2022 - Present: hired 120 people a year, screened candidates, ran payroll for 800 staff. Arabic, English.';
  const s = seeker('Mona Adel', src);

  it('removes a bullet with a made-up number, a made-up employer and a summary claiming more years', () => {
    const cv = tidy(
      body({
        summary:
          'HR Specialist with 9 years of experience in recruitment. Hired 120 people a year.',
        experience: [
          exp({
            title: 'HR Specialist',
            company: 'Raya Holding',
            start: 'May 2022',
            end: 'Present',
            bullets: [
              b('Hire 120 people a year.', 'hired 120 people a year'),
              b('Cut time to hire by 30%.', 'hired 120 people a year'),
              b('Run payroll for 800 staff.', 'payroll for 800 staff'),
            ],
          }),
          exp({
            title: 'Recruiter',
            company: 'Google',
            start: 'Jan 2020',
            end: 'Apr 2022',
            bullets: [b('Hired engineers.')],
          }),
        ],
        languages: [
          { language: 'Arabic', level: 'Native' },
          { language: 'French', level: 'Basic' },
        ],
      }),
      post({ job_title: 'HR Specialist' }),
      s,
      NOW,
    );
    const { cv: out, removed } = dropUnbacked(cv, s, NOW);
    expect(out.experience.map((e) => e.company)).toEqual(['Raya Holding']);
    expect(out.experience[0].bullets).toEqual([
      'Hire 120 people a year.',
      'Run payroll for 800 staff.',
    ]);
    expect(out.summary).toBe('Hired 120 people a year.');
    expect(out.languages.map((l) => l.language)).toEqual(['Arabic']);
    expect(removed).toHaveLength(4); // Google, the 30% bullet, the years sentence, French
  });
});

// Each case below is a mistake the real 3-job comparison (27 Dec) found; the mocked model makes it again.
describe('cv-template: the real comparison mistakes are caught in code', () => {
  const dev = `Youssif Salama. Full Stack Developer, Trendlix, Aug 2025 - now: built about 70% of the NestJS backend across 10 modules.
Set up Docker-based CI/CD with GitHub Actions and AWS, cutting deployment time from about 2 hours to under 10 minutes. Raised Lighthouse 58 → 89.
Backend Instructor, MBD Academy, Aug 2024 - Aug 2025: designed a 6-month backend curriculum in Node.js and NestJS; mentored cohorts of 30-36 students.
Backend Developer Intern, Route IT Training Centre, Nov 2023 - Mar 2024. Front End Developer Intern, Minplan International, Apr 2023 - Jul 2023.
Skills: Node.js, NestJS, TypeScript, Docker, Git, AWS, PostgreSQL. B.Sc. Computer Science, Damanhour University — GPA 3.2/4.0. Arabic, English.
PROFILE {"experiences":[{"title":"Full Stack Developer","start":"2025-08-01","end":null},{"title":"Backend Instructor","start":"2024-08-01","end":"2025-08-01"}]}`;
  const devJobs: Seeker['jobs'] = [
    {
      title: 'Full Stack Developer',
      company: 'Trendlix',
      start: '2025-08-01',
      end: null,
    },
    {
      title: 'AI Integration Engineer',
      company: 'Plato',
      start: '2025-12-01',
      end: null,
    },
    {
      title: 'Backend Instructor',
      company: 'MBD Academy',
      start: '2024-08-01',
      end: '2025-08-01',
    },
    {
      title: 'Backend Developer Intern',
      company: 'Route IT Training Centre',
      start: '2023-11-01',
      end: '2024-03-01',
    },
    {
      title: 'Front End Developer Intern',
      company: 'Minplan International',
      start: '2023-04-01',
      end: '2023-07-01',
    },
  ];
  const devSeeker = seeker('Youssif Salama', dev, {
    jobs: devJobs,
    skills: [
      'Node.js',
      'NestJS',
      'TypeScript',
      'Docker',
      'Git',
      'AWS',
      'PostgreSQL',
    ],
  });
  const cat = `Nour Testa. Category Manager, Example Foods, 2022 - now: snacks portfolio, pricing and promotions, supplier negotiations.
Brand Manager, Sample Beverages, 2019 - 2022: brand plans and product launches. Key Account Executive, Demo Retail, Jan 2018 - 2019: modern trade accounts.
Skills: Power BI, Brand strategy, Negotiation, Excel, Nielsen. Bachelor of Commerce, Cairo University, 2017. Arabic, English.
PROFILE {"experiences":[{"start":"2022-01-01","end":null},{"start":"2019-01-01","end":"2022-01-01"},{"start":"2018-01-01","end":"2019-01-01"}]}`;
  const catSeeker = seeker('Nour Testa', cat, {
    skills: ['Power BI', 'Brand strategy', 'Negotiation', 'Excel', 'Nielsen'],
    jobs: [
      {
        title: 'Category Manager',
        company: 'Example Foods',
        start: '2022-01-01',
        end: null,
      },
      {
        title: 'Brand Manager',
        company: 'Sample Beverages',
        start: '2019-01-01',
        end: '2022-01-01',
      },
      {
        title: 'Key Account Executive',
        company: 'Demo Retail',
        start: '2018-01-01',
        end: '2019-01-01',
      },
    ],
  });
  const catPost = post({
    job_title: 'Junior Category Manager',
    years: '2 years',
    must_have: ['Category management', 'Excel', 'Pricing'],
    nice_to_have: ['Power BI'],
    soft_skills: ['negotiation', 'crisp communication'],
    duties: ['Support marketing campaigns', 'Monitor category revenue'],
  });

  it('(1) drops skills the seeker does not have, keeps Step 2 skills of their stack; must-haves they lack are gaps only', () => {
    const p = post({
      job_title: 'Senior Backend Engineer',
      must_have: ['PHP', 'Laravel', 'MySQL', 'Node.js'],
    });
    const removed: string[] = [];
    const cv = tidy(
      body({
        skills: [
          {
            group: 'Main skills',
            items: [
              'PHP',
              'Laravel',
              'MySQL',
              'Kubernetes',
              'NestJS',
              'Docker',
              'SQL',
              'REST APIs',
            ],
          },
        ],
      }),
      p,
      devSeeker,
      NOW,
      removed,
    );
    const all = cv.skills.flatMap((g) => g.items);
    expect(all).not.toEqual(expect.arrayContaining(['PHP']));
    for (const s of ['PHP', 'Laravel', 'MySQL', 'Kubernetes'])
      expect(all).not.toContain(s);
    expect(all).toEqual(
      expect.arrayContaining([
        'Node.js',
        'NestJS',
        'Docker',
        'SQL',
        'REST APIs',
      ]),
    ); // SQL, REST APIs: Step 2 for a full stack developer
    expect(removed).toEqual(
      expect.arrayContaining([
        'skill "Kubernetes" (not in your data)',
        'skill "PHP" (not in your data)',
      ]),
    );
    expect(cv.gaps).toEqual(['PHP', 'Laravel', 'MySQL']);
  });

  it('(2) a gap written in the summary is caught, survives no fix pass, and its sentence goes', async () => {
    const p = post({
      job_title: 'Full Stack Developer',
      must_have: ['GCP', 'Node.js'],
      soft_skills: ['client management'],
    });
    const out = body({
      summary:
        'Full Stack Developer with 2 years of experience in Node.js and NestJS for logistics companies. Built about 70% of the NestJS backend across 10 modules. Strong client management skills with experience in GCP.',
      skills: [
        {
          group: 'Main skills',
          items: [
            'Node.js',
            'NestJS',
            'TypeScript',
            'Docker',
            'Git',
            'AWS',
            'PostgreSQL',
            'GitHub Actions',
          ],
        },
      ],
    });
    answers(p, out, out);
    const r = await buildCv(
      job('Full Stack Developer'),
      devSeeker,
      measureMd,
      NOW,
    );
    expect(runMock).toHaveBeenCalledTimes(3);
    expect(r.gaps).toEqual(['GCP', 'client management']);
    expect(r.cv.summary).not.toMatch(/GCP|client management/);
    expect(r.removed).toEqual([
      expect.stringContaining('summary sentence "Strong client management'),
    ]);
    expect(r.checks.find((x) => x.id === 'no_gap_in_cv')?.ok).toBe(true);
  });

  it('(3) a bullet that is not a restated fact goes; a job with few facts keeps fewer bullets', () => {
    const cv = tidy(
      body({
        experience: [
          exp({
            title: 'Key Account Executive',
            company: 'Demo Retail',
            start: 'January 2018',
            end: '2019',
            bullets: [
              b('Managed modern trade accounts.', 'modern trade accounts'),
              b(
                'Supported sales activities to enhance product placement in key retail accounts.',
                'modern trade accounts',
              ),
              b(
                'Collaborated with sales teams to ensure customer satisfaction.',
              ),
            ],
          }),
          exp({
            title: 'Brand Manager',
            company: 'Sample Beverages',
            start: '2019',
            end: '2022',
            bullets: [
              b(
                'Gained practical brand experience.',
                'Brand Manager, Sample Beverages',
              ),
            ],
          }),
        ],
        duties: [
          { duty: 'Support marketing campaigns', facts: [] },
          {
            duty: 'Monitor category revenue',
            facts: ['pricing and promotions'],
          },
        ],
      }),
      catPost,
      catSeeker,
      NOW,
    );
    const { cv: out, removed } = dropUnbacked(cv, catSeeker, NOW);
    expect(out.experience.map((e) => e.bullets)).toEqual([
      [],
      ['Managed modern trade accounts.'],
    ]);
    for (const why of [
      'says more than its facts',
      'no fact from your data',
      'only the job title',
    ])
      expect(removed.join('\n')).toContain(why);
    expect(cv.gaps).toContain('Support marketing campaigns');
    expect(cv.gaps).not.toContain('Monitor category revenue');
    const c = checks(out, catPost, catSeeker, null, NOW).find(
      (x) => x.id === 'bullets_per_job',
    )!;
    expect(c.ok).toBe(true);
    expect(c.detail).toContain('fewer bullets, only what your data holds');
  });

  it("(4) counts the summary's years in code from full-time job dates, never the post's", () => {
    expect(experienceYears(catSeeker, { experience: [] }, NOW)).toBe(8);
    expect(experienceYears(devSeeker, { experience: [] }, NOW)).toBe(2); // Aug 2024 - now; internships not counted
    const cv = tidy(
      body({
        summary:
          'Junior Category Manager with 2 years of experience in pricing.',
      }),
      catPost,
      catSeeker,
      NOW,
    );
    expect(cv.summary).toBe(
      'Junior Category Manager with 8 years of experience in pricing.',
    );
    const dv = tidy(
      body({
        summary:
          'Full Stack Developer with over 3 years of experience in NestJS.',
      }),
      post({}),
      devSeeker,
      NOW,
    );
    expect(dv.summary).toBe(
      'Full Stack Developer with 2 years of experience in NestJS.',
    );
  });

  it('(5) refuses a month the data does not write: a year stays a year', () => {
    expect(monthKnown(cat, 0, '2022')).toBe(false); // only "2022 - now" and the profile's 2022-01-01
    expect(monthKnown(cat, 0, '2018')).toBe(true); // "Jan 2018"
    expect(monthKnown(dev, 7, '2024')).toBe(true); // "Aug 2024"
    const cv = tidy(
      body({
        experience: [
          exp({
            title: 'Category Manager',
            company: 'Example Foods',
            start: 'January 2022',
            end: 'Present',
          }),
          exp({
            title: 'Brand Manager',
            company: 'Sample Beverages',
            start: 'January 2019',
            end: 'January 2022',
          }),
          exp({
            title: 'Key Account Executive',
            company: 'Demo Retail',
            start: 'January 2018',
            end: 'January 2019',
          }),
        ],
        education: [
          {
            degree: 'Bachelor of Commerce',
            major: null,
            university: 'Cairo University',
            city: null,
            country: null,
            date: 'June 2017',
            gpa: null,
          },
        ],
      }),
      catPost,
      catSeeker,
      NOW,
    );
    expect(cv.experience.map((e) => `${e.start} - ${e.end}`)).toEqual([
      '2022 - Present',
      '2019 - 2022',
      'January 2018 - 2019',
    ]);
    expect(cv.education[0].date).toBe('2017');
    expect(
      checks(cv, catPost, catSeeker, null, NOW).find(
        (x) => x.id === 'dates_one_format',
      )?.ok,
    ).toBe(true);
  });

  it('(6) an ended job in present tense fails the tense check (and asks for the fix pass)', () => {
    const cv = tidy(
      body({
        experience: [
          exp({
            title: 'Backend Instructor',
            company: 'MBD Academy',
            start: 'August 2024',
            end: 'August 2025',
            bullets: [
              b(
                'Design a 6-month backend curriculum in Node.js and NestJS.',
                'designed a 6-month backend curriculum in Node.js and NestJS',
              ),
              b(
                'Mentor cohorts of 30-36 students.',
                'mentored cohorts of 30-36 students',
              ),
            ],
          }),
          exp({
            title: 'Full Stack Developer',
            company: 'Trendlix',
            start: 'August 2025',
            end: 'Present',
            bullets: [
              b(
                'Built about 70% of the NestJS backend across 10 modules.',
                'built about 70% of the NestJS backend across 10 modules',
              ),
            ],
          }),
        ],
      }),
      post({}),
      devSeeker,
      NOW,
    );
    const t = checks(cv, post({}), devSeeker, null, NOW).find(
      (x) => x.id === 'tense',
    )!;
    expect(t.ok).toBe(false);
    expect(t.detail).toContain('"Design" (ended job: past tense)');
    expect(t.detail).toContain('"Mentor" (ended job: past tense)');
    expect(t.detail).toContain('"Built" (current job: present tense)');
  });

  it('(7) reads the whole data before calling something a gap; puts held must-haves in SKILLS; keeps before/after numbers', () => {
    const p = post({
      job_title: 'Senior Full Stack Developer',
      must_have: ['CI/CD', 'Git', 'GCP / AWS / Azure', 'Docker'],
    });
    expect(fit(p, dev)).toEqual({
      held: ['CI/CD', 'Git', 'AWS', 'Docker'],
      lacking: [],
    }); // of the alternatives, the one held
    const cv = tidy(
      body({
        skills: [{ group: 'Main skills', items: ['NestJS', 'Node.js'] }],
        experience: [
          exp({
            title: 'Full Stack Developer',
            company: 'Trendlix',
            start: 'August 2025',
            end: 'Present',
            bullets: [
              b(
                'Cut deployment time from about 2 hours to under 10 minutes with Docker-based CI/CD on GitHub Actions and AWS.',
                'Docker-based CI/CD with GitHub Actions and AWS, cutting deployment time from about 2 hours to under 10 minutes',
              ),
              b(
                'Raise the Lighthouse score from 58 to 89.',
                'Raised Lighthouse 58 → 89',
              ),
            ],
          }),
        ],
      }),
      p,
      devSeeker,
      NOW,
    );
    expect(cv.skills[0].items.slice(0, 4)).toEqual([
      'CI/CD',
      'Git',
      'AWS',
      'Docker',
    ]);
    expect(cv.gaps).toEqual([]);
    const { cv: out, removed } = dropUnbacked(cv, devSeeker, NOW);
    expect(removed).toEqual([]);
    expect(out.experience[0].bullets).toHaveLength(2);
  });

  it("(8) skills are short names, not duties; the seeker's own skills come back", () => {
    const removed: string[] = [];
    const cv = tidy(
      body({
        skills: [
          {
            group: 'Category Management',
            items: [
              'pricing',
              'track KPIs',
              'prepare performance reports',
              'support in ad hoc projects',
              'analysis of sales trends',
            ],
          },
        ],
      }),
      catPost,
      catSeeker,
      NOW,
      removed,
    );
    const all = cv.skills.flatMap((g) => g.items);
    expect(all).toEqual(
      expect.arrayContaining([
        'Power BI',
        'Brand strategy',
        'Negotiation',
        'Excel',
        'Pricing',
      ]),
    ); // the post's spelling
    for (const s of [
      'track KPIs',
      'prepare performance reports',
      'support in ad hoc projects',
      'analysis of sales trends',
    ])
      expect(all).not.toContain(s);
    expect(removed).toEqual(
      expect.arrayContaining(['skill "track KPIs" (a duty, not a skill name)']),
    );
  });

  it('(9) the header carries the post title without its team code, and so does the summary', async () => {
    const p = post({
      job_title: 'Senior Full Stack Developer, GISACC',
      must_have: ['Node.js'],
    });
    answers(
      p,
      body({
        summary:
          'Senior Full Stack Developer with 2 years of experience in Node.js and NestJS for logistics companies. Built about 70% of the NestJS backend across 10 modules.',
      }),
    );
    const r = await buildCv(
      job('Senior Full Stack Developer, GISACC'),
      devSeeker,
      measureMd,
      NOW,
    );
    expect(r.cv.job_title).toBe('Senior Full Stack Developer');
    expect(r.post.job_title).toBe('Senior Full Stack Developer');
    expect(r.markdown).toContain(
      '# Youssif Salama\n\nSenior Full Stack Developer\n\n',
    );
  });

  it('(10) a GPA of 3.2/4.0 in the data shows (80% of the scale is strong), even when the model leaves it out', () => {
    const cv = tidy(
      body({
        education: [
          {
            degree: 'Bachelor of Science',
            major: 'Computer Science',
            university: 'Damanhour University',
            city: null,
            country: null,
            date: null,
            gpa: null,
          },
        ],
      }),
      post({}),
      devSeeker,
      NOW,
    );
    expect(cv.education[0].gpa).toBe('3.2 out of 4.0');
    expect(gapHits(cv)).toEqual([]);
  });
});

describe('cv-template: the whole run with the model mocked', () => {
  const devSrc = `Ahmed Ali. Full Stack Developer at Swvl, Cairo, Egypt, Mar 2021 - Present. Built web apps with React.js, Node.js, Express.js and MongoDB through REST APIs, used by 3,000 riders a day.
Cut page load from 6 seconds to 2 with TypeScript. Agile team of 6, new features every 2 weeks, Docker, Git.
Junior Developer at Vezeeta, Jan 2019 - Feb 2021: booking pages in JavaScript for 40 clinics, fixed performance problems in the booking flow.
B.Sc. Computer Science, Cairo University, 2018. Arabic (native), English (fluent).`;
  const devPost = post({
    job_title: 'Full Stack Developer',
    years: '3+ years',
    must_have: ['React.js', 'Node.js', 'MongoDB', 'REST APIs'],
    nice_to_have: ['Docker', 'AWS'],
    duties: [
      'Build new features',
      'fix performance problems',
      'work in an Agile team',
    ],
    languages: ['Good English'],
  });
  const swvl = [
    b(
      'Build web apps with React.js, Node.js, Express.js and MongoDB, connected through REST APIs, used by 3,000 riders a day.',
      'Built web apps with React.js, Node.js, Express.js and MongoDB through REST APIs, used by 3,000 riders a day',
    ),
    b(
      'Cut page load time in a React.js app from 6 seconds to 2 with TypeScript.',
      'Cut page load from 6 seconds to 2 with TypeScript',
    ),
    b(
      'Ship new features every 2 weeks in an Agile team of 6, with Docker and Git.',
      'Agile team of 6, new features every 2 weeks, Docker, Git',
    ),
  ];
  const devCv = body({
    summary:
      'Full Stack Developer with 5 years of experience in React.js, Node.js and MongoDB for transport and health tech companies. Cut page load time from 6 seconds to 2. Works in Agile teams.',
    skills: [
      { group: 'Languages', items: ['JavaScript', 'TypeScript'] },
      { group: 'Frameworks', items: ['ReactJS', 'Node.js', 'Express.js'] },
      { group: 'Tools', items: ['MongoDB', 'REST APIs', 'Docker', 'Git'] },
    ],
    experience: [
      exp({
        title: 'Full Stack Developer',
        company: 'Swvl',
        city: 'Cairo',
        country: 'Egypt',
        start: 'March 2021',
        end: 'Present',
        bullets: swvl,
      }),
      exp({
        title: 'Junior Developer',
        company: 'Vezeeta',
        start: 'January 2019',
        end: 'February 2021',
        bullets: [
          b(
            'Built booking pages in JavaScript for 40 clinics.',
            'booking pages in JavaScript for 40 clinics',
          ),
          b(
            'Fixed performance problems in the booking flow.',
            'fixed performance problems in the booking flow',
          ),
        ],
      }),
    ],
    education: [
      {
        degree: 'Bachelor of Science',
        major: 'Computer Science',
        university: 'Cairo University',
        city: 'Cairo',
        country: 'Egypt',
        date: 'June 2018',
        gpa: null,
      },
    ],
    languages: [
      { language: 'Arabic', level: 'Native' },
      { language: 'English', level: 'Fluent' },
    ],
    duties: [
      { duty: 'Build new features', facts: ['new features every 2 weeks'] },
      {
        duty: 'fix performance problems',
        facts: ['fixed performance problems in the booking flow'],
      },
      { duty: 'work in an Agile team', facts: ['Agile team of 6'] },
    ],
  });

  it('developer: a failed check gets one fix pass, then every check passes', async () => {
    const pastTense = {
      ...devCv,
      experience: [
        {
          ...devCv.experience[0],
          bullets: [
            b(`Built${swvl[0].text.slice(5)}`, ...swvl[0].facts),
            ...swvl.slice(1),
          ],
        },
        devCv.experience[1],
      ],
    };
    answers(devPost, pastTense, devCv);
    const out = await buildCv(
      job('Full Stack Developer'),
      seeker('Ahmed Ali', devSrc),
      measureMd,
      NOW,
    );
    expect(runMock).toHaveBeenCalledTimes(3);
    expect(out.failed).toEqual([]);
    expect(out.usage).toMatchObject({
      calls: 3,
      input_tokens: 300,
      output_tokens: 150,
    });
    expect(out.cv.skills.flatMap((g) => g.items)).toContain('React.js'); // the post's spelling
    expect(out.gaps).toEqual(['AWS']); // a nice-to-have the data does not show: never written
    expect(out.cv.summary).toContain('7 years'); // Jan 2019 - now, from the job dates
    expect(out.file_name).toBe('Ahmed Ali Resume.pdf');
    expect(
      out.markdown.startsWith(
        '# Ahmed Ali\n\nFull Stack Developer\n\nCairo, Egypt | +20 100 123 4567 | me@example.com\n\n## SUMMARY',
      ),
    ).toBe(true);
    expect(out.markdown).toContain('Swvl, Cairo, Egypt | March 2021 - Present');
    expect(out.markdown).toContain('Cairo University, Cairo, Egypt | 2018'); // "June" is not in the data
    expect(out.markdown).toContain('Arabic (Native), English (Fluent)');
  });

  it('customer service: all checks pass on the first answer, so there is no fix pass', async () => {
    const src = `Nour Samir. Customer Service Agent at Vodafone Egypt, Feb 2023 - Present. Handle phone support and live chat in Zendesk for 70 customers a day,
complaint handling and escalation handling with a 95% satisfaction score, trained 4 new agents on call scripts. Call Center Agent at Teleperformance, Jan 2021 - Jan 2023:
answered customers by phone support, logged every call in the CRM. Bachelor of Arts, English, Helwan University, June 2020. Arabic, English.`;
    const p = post({
      job_title: 'Customer Service Representative',
      must_have: ['Customer service', 'Zendesk', 'Live chat'],
      nice_to_have: ['CRM'],
    });
    const cv = body({
      summary:
        'Customer Service Representative with 3 years of experience in customer service, Zendesk and live chat for telecom companies. Keeps a 95% satisfaction score. Trains new agents.',
      skills: [
        {
          group: 'Main skills',
          items: [
            'Customer service',
            'Live chat',
            'Phone support',
            'Complaint handling',
          ],
        },
        {
          group: 'Tools or software',
          items: ['Zendesk', 'Customer Relationship Management (CRM)'],
        },
        { group: 'Methods', items: ['Call scripts', 'Escalation handling'] },
      ],
      experience: [
        exp({
          title: 'Customer Service Agent',
          company: 'Vodafone Egypt',
          start: 'February 2023',
          end: 'Present',
          bullets: [
            b(
              'Handle customer service by phone support and live chat in Zendesk for 70 customers a day.',
              'Handle phone support and live chat in Zendesk for 70 customers a day',
            ),
            b(
              'Lead complaint handling and escalation handling with a 95% satisfaction score.',
              'complaint handling and escalation handling with a 95% satisfaction score',
            ),
            b(
              'Train 4 new agents on call scripts.',
              'trained 4 new agents on call scripts',
            ),
          ],
        }),
        exp({
          title: 'Call Center Agent',
          company: 'Teleperformance',
          start: 'January 2021',
          end: 'January 2023',
          bullets: [
            b(
              'Answered customers by phone support.',
              'answered customers by phone support',
            ),
            b('Logged every call in the CRM.', 'logged every call in the CRM'),
          ],
        }),
      ],
      education: [
        {
          degree: 'Bachelor of Arts',
          major: 'English',
          university: 'Helwan University',
          city: null,
          country: null,
          date: 'June 2020',
          gpa: null,
        },
      ],
      languages: [
        { language: 'Arabic', level: 'Native' },
        { language: 'English', level: 'Fluent' },
      ],
    });
    answers(p, cv);
    const out = await buildCv(
      job('Customer Service Representative'),
      seeker('Nour Samir', src),
      measureMd,
      NOW,
    );
    expect(runMock).toHaveBeenCalledTimes(2);
    expect(out.failed).toEqual([]);
    expect(out.markdown).toContain(
      'Zendesk, Customer Relationship Management (CRM)',
    );
  });

  it('HR: a number still made up after the fix pass is removed, and reported', async () => {
    const src =
      'Mona Adel. HR Specialist, Raya Holding, May 2022 - Present: hired 120 people a year through recruitment, candidate screening, interviewing and offer letters; payroll and HR records for 800 staff; job descriptions and onboarding for new hires. Arabic, English. Bachelor of Commerce, Ain Shams University, June 2021.';
    const p = post({
      job_title: 'HR Specialist',
      must_have: ['Recruitment', 'Candidate screening', 'Payroll'],
      nice_to_have: ['Onboarding'],
    });
    const cv = body({
      summary:
        'HR Specialist with 4 years of experience in recruitment, candidate screening and payroll for holding companies. Hired 120 people a year.',
      skills: [
        {
          group: 'Main skills',
          items: [
            'Recruitment',
            'Candidate screening',
            'Payroll',
            'Onboarding',
          ],
        },
        {
          group: 'Methods',
          items: [
            'Interviewing',
            'Job descriptions',
            'HR records',
            'Offer letters',
          ],
        },
      ],
      experience: [
        exp({
          title: 'HR Specialist',
          company: 'Raya Holding',
          start: 'May 2022',
          end: 'Present',
          bullets: [
            b(
              'Lead recruitment, candidate screening, interviewing and offer letters for 120 hires a year.',
              'hired 120 people a year through recruitment, candidate screening, interviewing and offer letters',
            ),
            b(
              'Run payroll and HR records for 800 staff.',
              'payroll and HR records for 800 staff',
            ),
            b(
              'Write job descriptions and run onboarding for new hires.',
              'job descriptions and onboarding for new hires',
            ),
            b(
              'Cut time to hire by 30% with structured interviewing.',
              'hired 120 people a year through recruitment',
            ),
          ],
        }),
      ],
      education: [
        {
          degree: 'Bachelor of Commerce',
          major: null,
          university: 'Ain Shams University',
          city: null,
          country: null,
          date: 'June 2021',
          gpa: null,
        },
      ],
      languages: [
        { language: 'Arabic', level: 'Native' },
        { language: 'English', level: 'Professional' },
      ],
    });
    answers(p, cv, cv); // the fix pass answers with the same made-up 30%
    const out = await buildCv(
      job('HR Specialist'),
      seeker('Mona Adel', src),
      measureMd,
      NOW,
    );
    expect(runMock).toHaveBeenCalledTimes(3);
    expect(out.removed).toEqual([expect.stringContaining('30%')]);
    expect(out.cv.experience[0].bullets).toHaveLength(3);
    expect(out.cv.summary).toContain('4 years'); // May 2022 - now
    expect(out.failed).toEqual([]);
  });
});

describe('groundIssue: a short quote of a longer CV line', () => {
  const src =
    'Trendlix\nBuilt about 70% of the NestJS backend across 10 modules (trips, payments, notifications, back office).\nLed the mobile team.';
  it('keeps a bullet that restates the rest of the quoted line', () => {
    expect(
      groundIssue(
        'Build about 70% of the NestJS backend across 10 modules including trips, payments, notifications and back office.',
        ['about 70% of the NestJS backend'],
        'Full Stack Developer Trendlix',
        src,
      ),
    ).toBe('');
  });
  it('still refuses words from another line', () => {
    expect(
      groundIssue(
        'Build about 70% of the NestJS backend and led the mobile team of engineers across products.',
        ['about 70% of the NestJS backend'],
        'Full Stack Developer Trendlix',
        'Built about 70% of the NestJS backend.\nLed the mobile team.\nSomething else entirely here with words.',
      ),
    ).toBe('it says more than its facts');
  });
});
