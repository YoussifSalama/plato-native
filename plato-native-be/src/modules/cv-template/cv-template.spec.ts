jest.mock('@openai/agents', () => ({ Agent: class {}, run: jest.fn() }));
jest.mock('../usage/usage', () => ({
  metered: (_f: string, _m: string, r: unknown) => r,
}));
import { run } from '@openai/agents';
import {
  buildCv,
  checks,
  cleanTitle,
  Cv,
  CvBody,
  dropUnbacked,
  experienceYears,
  fileName,
  fit,
  gapHits,
  groundIssue,
  monthKnown,
  normDate,
  originalNumbers,
  Post,
  sectionsOf,
  Seeker,
  stageOf,
  tidy,
  titleAtTheirLevel,
  toMarkdown,
  yearsFor,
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
const measureMd = (cv: Cv) =>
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
  links: [],
  skills: [],
  jobs: [],
  projects: [],
  educations: [],
  certifications: [],
  languages: [],
  original: source,
  source,
  ...more,
});
const body = (b: Partial<CvBody>): CvBody => ({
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
const edu = (
  e: Partial<CvBody['education'][number]>,
): CvBody['education'][number] => ({
  degree: 'Bachelor of Science',
  major: null,
  university: 'Cairo University',
  city: null,
  country: null,
  date: null,
  gpa: null,
  details: [],
  ...e,
});

// The developer of the real comparison (27 Dec), as fixtures.
const DEV = `Youssif Salama
https://github.com/youssif
Full Stack Developer, Trendlix | Aug 2025 - now
• Built about 70% of the NestJS backend across 10 modules.
• Set up Docker-based CI/CD with GitHub Actions and AWS, cutting deployment time from about 2 hours to under 10 minutes.
• Raised Lighthouse 58 → 89.
AI Integration Engineer (Part-time), Plato | Dec 2025 - now
• Built a resume analyzer ranking about 500 CVs per batch with NestJS and Redis.
Backend Instructor, MBD Academy | Aug 2024 - Aug 2025
• Designed a 6-month backend curriculum in Node.js and NestJS.
• Mentored cohorts of 30-36 students.
Backend Developer Intern, Route IT Training Centre | Nov 2023 - Mar 2024
Front End Developer Intern, Minplan International | Apr 2023 - Jul 2023
Skills: Node.js, NestJS, TypeScript, Docker, AWS, Redis, PostgreSQL, Teamwork
Projects: Plato Job Seeker, https://plato.example.com, Next.js and NestJS, 1,200 users.
B.Sc. Computer Science, Damanhour University, 2023, GPA 2.9/4.0, graduation project: hiring assistant (Distinction)
Arabic (Native), English (Very good)`;
const DEV_PROJECTS: Seeker['projects'] = [
  {
    name: 'Plato Job Seeker',
    role: null,
    description: 'A job seeker platform with 1,200 users.',
    technologies: ['Next.js', 'NestJS'],
    url: 'https://plato.example.com',
    result: null,
  },
];
const devSeeker = seeker('Youssif Salama', DEV, {
  // the source holds the profile too, as the service builds it
  source: `${DEV}\nPROFILE ${JSON.stringify({ projects: DEV_PROJECTS })}`,
  links: ['https://github.com/youssif'],
  skills: [
    'Node.js',
    'NestJS',
    'TypeScript',
    'Docker',
    'AWS',
    'Redis',
    'PostgreSQL',
    'Teamwork',
  ],
  jobs: [
    {
      title: 'Full Stack Developer',
      company: 'Trendlix',
      start: '2025-08-01',
      end: null,
      description: null,
    },
    {
      title: 'AI Integration Engineer',
      company: 'Plato',
      start: '2025-12-01',
      end: null,
      description: null,
    },
    {
      title: 'Backend Instructor',
      company: 'MBD Academy',
      start: '2024-08-01',
      end: '2025-08-01',
      description: null,
    },
    {
      title: 'Backend Developer Intern',
      company: 'Route IT Training Centre',
      start: '2023-11-01',
      end: '2024-03-01',
      description: null,
    },
    {
      title: 'Front End Developer Intern',
      company: 'Minplan International',
      start: '2023-04-01',
      end: '2023-07-01',
      description: null,
    },
  ],
  projects: DEV_PROJECTS,
  educations: [
    {
      institution: 'Damanhour University',
      degree: 'B.Sc.',
      field: 'Computer Science',
      end: '2023-07-01',
    },
  ],
  languages: [
    { language: 'Arabic', proficiency: 'Native' },
    { language: 'English', proficiency: 'Very good' },
  ],
});
const trendlix = exp({
  title: 'Full Stack Developer',
  company: 'Trendlix',
  start: 'August 2025',
  end: 'Present',
  bullets: [
    b(
      'Built about 70% of the NestJS backend across 10 modules.',
      'Built about 70% of the NestJS backend across 10 modules',
    ),
    b(
      'Cut deployment time from about 2 hours to under 10 minutes with Docker-based CI/CD on GitHub Actions and AWS.',
      'Docker-based CI/CD with GitHub Actions and AWS, cutting deployment time from about 2 hours to under 10 minutes',
    ),
    b(
      'Raised the Lighthouse score from 58 to 89.',
      'Raised Lighthouse 58 → 89',
    ),
  ],
});

describe('cv-template: dates, title, stage and file name', () => {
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

  it("keeps the post's title without a team code, and Senior/Lead only at the seeker's level", () => {
    expect(cleanTitle('Senior Full Stack Developer, GISACC')).toBe(
      'Senior Full Stack Developer',
    );
    expect(cleanTitle('Sales Executive (Remote)')).toBe('Sales Executive');
    expect(
      titleAtTheirLevel('Senior Full Stack Developer', [
        'Full Stack Developer',
        'Backend Instructor',
      ]),
    ).toBe('Full Stack Developer');
    expect(
      titleAtTheirLevel('Senior Full Stack Developer', [
        'Senior Software Engineer',
      ]),
    ).toBe('Senior Full Stack Developer');
    expect(titleAtTheirLevel('Lead Data Analyst', ['Data Analyst'])).toBe(
      'Data Analyst',
    );
    expect(titleAtTheirLevel('Sales Manager', ['Sales Executive'])).toBe(
      'Sales Manager',
    ); // the role itself stays
  });

  it('decides the stage in code: student, recent graduate, experienced', () => {
    const s = (more: Partial<Seeker>) => seeker('A', '', more);
    expect(
      stageOf(
        s({
          educations: [
            {
              institution: 'Cairo University',
              degree: 'BSc',
              field: null,
              end: '2027-06-01',
            },
          ],
        }),
        NOW,
      ),
    ).toBe('student');
    expect(
      stageOf(seeker('A', 'Cairo University, Expected June 2027'), NOW),
    ).toBe('student');
    expect(
      stageOf(
        s({
          educations: [
            {
              institution: 'Cairo University',
              degree: 'BSc',
              field: null,
              end: '2025-07-01',
            },
          ],
          jobs: [
            {
              title: 'Intern',
              company: 'X',
              start: '2025-08-01',
              end: null,
              description: null,
            },
          ],
        }),
        NOW,
      ),
    ).toBe('recent_graduate');
    expect(stageOf(devSeeker, NOW)).toBe('experienced'); // graduated 2023, more than 2 years of work
  });

  it('counts jobs, internships and teaching together; below what the post asks, the start year', () => {
    expect(experienceYears(devSeeker, { experience: [] }, NOW)).toEqual({
      years: 2,
      since: 2023,
    });
    expect(
      yearsFor(post({ years: '2+ years' }), devSeeker, { experience: [] }, NOW),
    ).toMatchObject({ use: 'years', years: 2 });
    expect(
      yearsFor(
        post({ years: '3 to 6 years' }),
        devSeeker,
        { experience: [] },
        NOW,
      ),
    ).toMatchObject({ use: 'since', since: 2023 });
    const t = (years: string | null, summary: string) =>
      tidy(body({ summary }), post({ years }), devSeeker, NOW).summary;
    expect(
      t(
        '2+ years',
        'Full Stack Developer with over 3 years of experience in NestJS.',
      ),
    ).toBe(
      'Full Stack Developer with 2+ years of hands-on experience in NestJS.',
    );
    expect(
      t(
        '3+ years',
        'Full Stack Developer with 3 years of experience in NestJS.',
      ),
    ).toBe(
      'Full Stack Developer with hands-on experience since 2023 in NestJS.',
    );
  });

  it('refuses a month the data does not write', () => {
    expect(monthKnown('2022 - now. PROFILE 2022-01-01', 0, '2022')).toBe(false);
    expect(monthKnown('Jan 2018 - 2019', 0, '2018')).toBe(true);
    expect(monthKnown('PROFILE 2024-08-01', 7, '2024')).toBe(true);
  });
});

describe('cv-template: edit the original, keep everything (tidy)', () => {
  const p = post({
    job_title: 'Senior Full Stack Developer, GISACC',
    years: '3+ years',
    must_have: ['NestJS', 'CI/CD', 'GCP', 'Git'],
    nice_to_have: ['Redis', 'Docker'],
  });
  const removed: string[] = [];
  const cv = tidy(
    body({
      summary: 'Full Stack Developer with 3 years of experience in NestJS.',
      skills: [
        { group: 'NestJS', items: ['Node.js', 'PHP', 'Teamwork'] },
        { group: 'Tools', items: ['Docker', 'GCP'] },
      ],
      experience: [
        exp({
          title: 'Backend Instructor',
          company: 'MBD Academy',
          start: 'January 2024',
          end: 'Present',
          bullets: [
            b(
              'Mentored cohorts of 30-36 students.',
              'Mentored cohorts of 30-36 students',
            ),
            b(
              'Designed a 6-month backend curriculum in Node.js and NestJS.',
              'Designed a 6-month backend curriculum in Node.js and NestJS',
            ),
          ],
        }),
        exp({
          title: 'AI Engineer',
          company: 'Plato',
          start: 'December 2025',
          end: 'Present',
          bullets: [
            b(
              'Built a resume analyzer ranking about 500 CVs per batch with NestJS and Redis.',
              'Built a resume analyzer ranking about 500 CVs per batch with NestJS and Redis',
            ),
          ],
        }),
        trendlix,
      ],
      education: [
        edu({
          degree: 'Bachelor of Science',
          major: 'Computer Science',
          university: 'Damanhour University',
          date: 'July 2023',
          details: ['Graduation project: hiring assistant (Distinction)'],
        }),
      ],
      languages: [{ language: 'English', level: 'Fluent' }],
    }),
    p,
    devSeeker,
    NOW,
    removed,
  );

  it('keeps every job with its original title, label and dates; a job left out comes back as one line', () => {
    expect(
      cv.experience.map((e) => `${e.title} | ${e.start} - ${e.end}`),
    ).toEqual([
      'Full Stack Developer | August 2025 - Present', // two current jobs: the one closest to the post first
      'AI Integration Engineer (Part-time) | December 2025 - Present', // the model's "AI Engineer": the original title and its label
      'Backend Instructor | August 2024 - August 2025', // the model's dates: the original's
      'Backend Developer Intern | November 2023 - March 2024',
      'Front End Developer Intern | April 2023 - July 2023',
    ]);
    expect(cv.experience[3].bullets).toEqual([]);
    expect(toMarkdown(cv)).toContain(
      'Backend Developer Intern, Route IT Training Centre | November 2023 - March 2024',
    );
    expect(cv.experience[0].bullets).toHaveLength(3); // nothing trimmed
  });

  it('keeps every technical skill, drops what they lack, never a skill as a group name, adds Step 2', () => {
    const all = cv.skills.flatMap((g) => g.items);
    expect(all).toEqual(
      expect.arrayContaining([
        'NestJS',
        'CI/CD',
        'Git',
        'Node.js',
        'TypeScript',
        'Docker',
        'AWS',
        'Redis',
        'PostgreSQL',
        'Object-Oriented Programming (OOP)',
      ]),
    );
    for (const s of ['PHP', 'GCP', 'Teamwork']) expect(all).not.toContain(s);
    expect(cv.skills.map((g) => g.group)).not.toContain('NestJS');
    expect(all.slice(0, 3).sort()).toEqual(['CI/CD', 'Git', 'NestJS']); // the post's first
    expect(removed).toEqual(
      expect.arrayContaining([
        'skill "PHP" (not in your data)',
        'skill "Teamwork" (a soft skill: shown in bullets)',
      ]),
    );
    expect(cv.gaps).toEqual(['GCP']);
  });

  it('keeps every project with its link, education with GPA and honors, languages at their exact level', () => {
    expect(cv.projects).toEqual([
      expect.objectContaining({
        name: 'Plato Job Seeker',
        link: 'https://plato.example.com',
      }),
    ]);
    expect(cv.education[0]).toMatchObject({
      gpa: '2.9 out of 4.0',
      details: ['Graduation project: hiring assistant (Distinction)'],
    });
    expect(cv.languages).toEqual([
      { language: 'English', level: 'Very good' },
      { language: 'Arabic', level: 'Native' },
    ]);
    expect(cv.job_title).toBe('Full Stack Developer'); // never Senior in the original
    expect(cv.links).toEqual(['https://github.com/youssif']);
    expect(cv.summary).toBe(
      'Full Stack Developer with hands-on experience since 2023 in NestJS.',
    ); // 2 years < 3 asked
  });

  it('compares with the original: jobs, projects, links, titles and language levels all match', () => {
    const c = checks(cv, p, devSeeker, null, NOW);
    for (const id of [
      'original_jobs_kept',
      'original_projects_kept',
      'original_links_kept',
      'titles_match',
      'language_levels_match',
      'all_your_skills_listed',
      'must_haves_in_skills',
      'newest_job_first',
      'group_names_not_skills',
    ])
      expect(c.find((x) => x.id === id)).toMatchObject({ ok: true });
    expect(sectionsOf(cv)).toEqual([
      'SUMMARY',
      'SKILLS',
      'EXPERIENCE',
      'PROJECTS',
      'EDUCATION',
      'LANGUAGES',
    ]);
  });
});

describe('cv-template: Step 4, connect the gaps', () => {
  const p = post({
    job_title: 'Full Stack Developer',
    must_have: ['GCP', 'Spring', 'Kafka', 'NestJS'],
  });
  const base = tidy(body({ experience: [trendlix] }), p, devSeeker, NOW);
  const withSummary = (summary: string, skills: string[] = []) => ({
    ...base,
    summary,
    skills: [
      ...base.skills,
      ...(skills.length ? [{ group: 'Cloud', items: skills }] : []),
    ],
  });

  it('allows up to 2 must-haves joined to a real tool as "transferable/similar to"', () => {
    expect(base.connectable).toEqual(['GCP', 'Spring', 'Kafka']);
    expect(
      gapHits(
        withSummary(
          'Cloud experience with AWS, transferable to GCP. Builds modular backends in NestJS, similar to Spring.',
        ),
        devSeeker,
      ),
    ).toEqual([]);
  });

  it('refuses a third, a gap with no real tool or no connecting form, and a gap in SKILLS', () => {
    expect(
      gapHits(
        withSummary(
          'Cloud experience with AWS, transferable to GCP. Builds backends in NestJS, similar to Spring. Uses Redis, similar to Kafka.',
        ),
        devSeeker,
      ),
    ).toEqual(['summary: "Kafka" is not in your data (gap)']);
    expect(
      gapHits(
        withSummary('Experience with GCP and cloud operations.'),
        devSeeker,
      ),
    ).toEqual(['summary: "GCP" is not in your data (gap)']);
    expect(
      gapHits(
        withSummary('Strong cloud background, transferable to GCP.'),
        devSeeker,
      ),
    ).toEqual(['summary: "GCP" is not in your data (gap)']);
    expect(gapHits(withSummary('', ['GCP']), devSeeker)).toEqual([
      'skills: "GCP" is not in your data (gap)',
    ]);
  });

  it('a connected bullet keeps its grounding: the connection clause is not counted as a claim', () => {
    expect(
      groundIssue(
        'Deployed with Docker-based CI/CD on GitHub Actions and AWS, transferable to Google Cloud Platform (GCP).',
        ['Docker-based CI/CD with GitHub Actions and AWS'],
        'Full Stack Developer Trendlix',
        DEV,
      ),
    ).toBe('');
  });
});

describe('cv-template: checks and the never-invent rule', () => {
  it('the summary: no work type, every result also under a job', () => {
    const cv = {
      ...tidy(
        body({ experience: [trendlix] }),
        post({ job_title: 'Full Stack Developer' }),
        devSeeker,
        NOW,
      ),
      summary:
        'Full Stack Developer with 2+ years of hands-on experience in NestJS, open to hybrid work. Ranked about 500 CVs per batch.',
    };
    cv.experience = cv.experience.map((e) => ({ ...e, bullets: [] })); // no bullet holds the 500
    const c = checks(
      cv,
      post({ job_title: 'Full Stack Developer' }),
      devSeeker,
      null,
      NOW,
    );
    expect(c.find((x) => x.id === 'summary_no_work_type')).toMatchObject({
      ok: false,
      detail: '"hybrid"',
    });
    expect(c.find((x) => x.id === 'summary_results_in_jobs')).toMatchObject({
      ok: false,
      detail: "the summary's 500 is under no job",
    });
    const { cv: out, removed } = dropUnbacked(cv, devSeeker);
    expect(out.summary).toBe('Ranked about 500 CVs per batch.');
    expect(removed).toEqual([
      expect.stringContaining('mentions the work type'),
    ]);
  });

  it("the original's numbers, bullets and finished-work tense are checked", () => {
    expect(originalNumbers(DEV)).toEqual(
      expect.arrayContaining([
        '70',
        '10',
        '2',
        '58',
        '89',
        '500',
        '6',
        '30',
        '36',
        '2.9',
        '4',
        '1200',
      ]),
    );
    expect(originalNumbers(DEV)).not.toEqual(
      expect.arrayContaining(['2025', '100']),
    );
    const cv = tidy(
      body({
        experience: [
          exp({
            title: 'Full Stack Developer',
            company: 'Trendlix',
            start: 'August 2025',
            end: 'Present',
            bullets: [trendlix.bullets[0]],
          }),
          exp({
            title: 'Backend Instructor',
            company: 'MBD Academy',
            start: 'August 2024',
            end: 'August 2025',
            bullets: [
              b(
                'Design a 6-month backend curriculum in Node.js and NestJS.',
                'Designed a 6-month backend curriculum in Node.js and NestJS',
              ),
            ],
          }),
        ],
      }),
      post({}),
      devSeeker,
      NOW,
    );
    // tidy put every left-out original bullet back: nothing is lost
    const all = checks(cv, post({}), devSeeker, null, NOW);
    expect(all.find((x) => x.id === 'original_numbers_kept')?.ok).toBe(true);
    expect(all.find((x) => x.id === 'original_bullets_80')?.detail).toBe(
      '6 of 6 kept',
    );
    // without what tidy restored, the checks see the loss
    const lossy = {
      ...cv,
      experience: cv.experience.map((e) => ({
        ...e,
        bullets: e.bullets.filter((x) => !cv.restored.includes(x)),
      })),
    };
    const c = checks(lossy, post({}), devSeeker, null, NOW);
    expect(c.find((x) => x.id === 'original_numbers_kept')?.detail).toContain(
      '58',
    );
    expect(c.find((x) => x.id === 'original_bullets_80')?.detail).toMatch(
      /^2 of 6 kept/,
    );
    expect(c.find((x) => x.id === 'tense')?.detail).toBe(
      'Backend Instructor, MBD Academy: "Design" (finished work: past tense)',
    );
  });

  it('removes a made-up number, a made-up employer and a summary claiming more years (HR)', () => {
    const src =
      'Mona Adel. HR Specialist, Raya Holding, May 2022 - Present: hired 120 people a year, screened candidates, ran payroll for 800 staff. Arabic, English.';
    const s = seeker('Mona Adel', src);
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
              b('Hired 120 people a year.', 'hired 120 people a year'),
              b('Cut time to hire by 30%.', 'hired 120 people a year'),
              b('Ran payroll for 800 staff.', 'payroll for 800 staff'),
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
    expect(cv.summary).toContain('6+ years'); // from the dates the model wrote (Google included, for now)
    const { cv: out, removed } = dropUnbacked(cv, s);
    expect(out.experience.map((e) => e.company)).toEqual(['Raya Holding']);
    expect(out.experience[0].bullets).toEqual([
      'Hired 120 people a year.',
      'Ran payroll for 800 staff.',
    ]);
    expect(out.languages.map((l) => l.language)).toEqual(['Arabic']);
    expect(removed).toHaveLength(3); // Google, the 30% bullet, French
  });

  it('a sales CV with mistakes fails each rule it breaks', () => {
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
            end: '2021',
            bullets: [
              b('Manage [Company name] accounts.'),
              b(
                'Responsible for 50 clients. Date of birth: 1990',
                'B2B sales with Salesforce',
              ),
            ],
          }),
        ],
      }),
      p,
      s,
      NOW,
    );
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
        'skills_are_short_names',
        'stacks_broken_into_parts',
        'summary_2_4_lines',
        'tense',
      ].sort(),
    );
    expect(failed.dates_one_format).toContain('"Q1 2019"');
    expect(failed.tense).toContain('"Manage"');
    expect(failed.page_count).toBe('3 pages (at most 2)');
  });

  it('(fit) reads the whole data before calling something a gap', () => {
    const p = post({
      must_have: ['CI/CD', 'Git', 'GCP / AWS / Azure', 'Docker'],
    });
    expect(fit(p, DEV)).toEqual({
      held: ['CI/CD', 'Git', 'AWS', 'Docker'],
      lacking: [],
    }); // Git: GitHub Actions (Step 2)
  });
});

describe('cv-template: the whole run with the model mocked', () => {
  const devSrc = `Ahmed Ali
https://github.com/ahmedali
Full Stack Developer, Swvl, Cairo, Egypt | Mar 2021 - Present
• Built web apps with React.js, Node.js, Express.js and MongoDB through REST APIs, used by 3,000 riders a day.
• Cut page load from 6 seconds to 2 with TypeScript.
• Agile team of 6, new features every 2 weeks, Docker, Git.
Junior Developer, Vezeeta | Jan 2019 - Feb 2021
• Built booking pages in JavaScript for 40 clinics.
• Fixed performance problems in the booking flow.
B.Sc. Computer Science, Cairo University, 2018
Arabic (native), English (fluent)`;
  const ahmed = seeker('Ahmed Ali', devSrc, {
    links: ['https://github.com/ahmedali'],
    skills: [
      'JavaScript',
      'TypeScript',
      'React.js',
      'Node.js',
      'Express.js',
      'MongoDB',
      'Docker',
      'Git',
      'Teamwork',
    ],
    jobs: [
      {
        title: 'Full Stack Developer',
        company: 'Swvl',
        start: '2021-03-01',
        end: null,
        description: null,
      },
      {
        title: 'Junior Developer',
        company: 'Vezeeta',
        start: '2019-01-01',
        end: '2021-02-01',
        description: null,
      },
    ],
    educations: [
      {
        institution: 'Cairo University',
        degree: 'B.Sc.',
        field: 'Computer Science',
        end: '2018-06-01',
      },
    ],
    languages: [
      { language: 'Arabic', proficiency: 'native' },
      { language: 'English', proficiency: 'fluent' },
    ],
  });
  const devPost = post({
    job_title: 'Senior Full Stack Developer',
    years: '3+ years',
    must_have: ['React.js', 'Node.js', 'MongoDB', 'REST APIs'],
    nice_to_have: ['Docker', 'AWS'],
    duties: [
      'Build new features',
      'fix performance problems',
      'work in an Agile team',
    ],
  });
  const swvl = [
    b(
      'Built web apps with React.js, Node.js, Express.js and MongoDB, connected through REST APIs, used by 3,000 riders a day.',
      'Built web apps with React.js, Node.js, Express.js and MongoDB through REST APIs, used by 3,000 riders a day',
    ),
    b(
      'Cut page load time in a React.js app from 6 seconds to 2 with TypeScript.',
      'Cut page load from 6 seconds to 2 with TypeScript',
    ),
    b(
      'Delivered new features every 2 weeks in an Agile team of 6, with Docker and Git.',
      'Agile team of 6, new features every 2 weeks, Docker, Git',
    ),
  ];
  const vezeeta = [
    b(
      'Built booking pages in JavaScript for 40 clinics.',
      'Built booking pages in JavaScript for 40 clinics',
    ),
    b(
      'Fixed performance problems in the booking flow.',
      'Fixed performance problems in the booking flow',
    ),
  ];
  const devCv = body({
    summary:
      'Full Stack Developer with 5 years of experience in React.js, Node.js and MongoDB. Cut page load time from 6 seconds to 2. Works in Agile teams.',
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
        bullets: vezeeta,
      }),
    ],
    education: [
      edu({
        major: 'Computer Science',
        university: 'Cairo University',
        city: 'Cairo',
        country: 'Egypt',
        date: 'June 2018',
      }),
    ],
    languages: [
      { language: 'Arabic', level: 'Native' },
      { language: 'English', level: 'Fluent' },
    ],
    duties: [
      { duty: 'Build new features', facts: ['new features every 2 weeks'] },
      {
        duty: 'fix performance problems',
        facts: ['Fixed performance problems in the booking flow'],
      },
      { duty: 'work in an Agile team', facts: ['Agile team of 6'] },
    ],
  });

  it('developer: a failed check gets one fix pass, then every check passes', async () => {
    const presentTense = {
      ...devCv,
      experience: [
        devCv.experience[0],
        {
          ...devCv.experience[1],
          bullets: [
            b(
              'Build booking pages in JavaScript for 40 clinics.',
              ...vezeeta[0].facts,
            ),
            vezeeta[1],
          ],
        },
      ],
    };
    answers(devPost, presentTense, devCv);
    const out = await buildCv(
      job('Senior Full Stack Developer'),
      ahmed,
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
    expect(out.gaps).toEqual(['AWS']);
    expect(out.cv.summary).toBe(
      'Full Stack Developer with 7+ years of hands-on experience in React.js, Node.js and MongoDB. Cut page load time from 6 seconds to 2. Works in Agile teams.',
    );
    expect(out.file_name).toBe('Ahmed Ali Resume.pdf');
    expect(
      out.markdown.startsWith(
        '# Ahmed Ali\n\nFull Stack Developer\n\nCairo, Egypt | +20 100 123 4567 | me@example.com\n\nhttps://github.com/ahmedali\n\n## SUMMARY',
      ),
    ).toBe(true);
    expect(out.markdown).toContain('Swvl, Cairo, Egypt | March 2021 - Present');
    expect(out.markdown).toContain('Cairo University, Cairo, Egypt | 2018'); // "June" is not in the data
    expect(out.markdown).toContain('Arabic (native), English (fluent)'); // the original's words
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
        'Customer Service Representative with 3 years of experience in customer service, Zendesk and live chat. Kept a 95% satisfaction score. Trained 4 new agents.',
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
              'Kept complaint handling and escalation handling at a 95% satisfaction score.',
              'complaint handling and escalation handling with a 95% satisfaction score',
            ),
            b(
              'Trained 4 new agents on call scripts.',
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
        edu({
          degree: 'Bachelor of Arts',
          major: 'English',
          university: 'Helwan University',
          date: 'June 2020',
        }),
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
    expect(out.cv.summary).toContain('with 5+ years of hands-on experience');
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
        'HR Specialist with 4 years of experience in recruitment, candidate screening and payroll. Hired 120 people a year.',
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
              'Hired 120 people a year through recruitment, candidate screening, interviewing and offer letters.',
              'hired 120 people a year through recruitment, candidate screening, interviewing and offer letters',
            ),
            b(
              'Ran payroll and HR records for 800 staff.',
              'payroll and HR records for 800 staff',
            ),
            b(
              'Wrote job descriptions and ran onboarding for new hires.',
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
        edu({
          degree: 'Bachelor of Commerce',
          university: 'Ain Shams University',
          date: 'June 2021',
        }),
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
    expect(out.cv.summary).toContain('4+ years'); // May 2022 - now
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

describe('cv-template: the real 3-job run (28 Dec)', () => {
  const allSkills = (cv: Cv) => cv.skills.flatMap((g) => g.items);

  it('a summary number is grounded like a bullet: "latency by 35%" is not "throughput about 35%"', () => {
    const line =
      'Kept average AI response latency under 300 ms, raised throughput about 35% with caching';
    const src = `Sara Ali\nAI Engineer, Plato | 2025 - now\n• ${line}.\n• Built the hiring platform with OpenAI and Stripe.`;
    const s = seeker('Sara Ali', src);
    const p = post({ job_title: 'AI Engineer' });
    const base = tidy(
      body({
        experience: [
          exp({
            title: 'AI Engineer',
            company: 'Plato',
            start: '2025',
            bullets: [b(`${line}.`, line)],
          }),
        ],
      }),
      p,
      s,
      NOW,
    );
    const first = 'AI Engineer with hands-on experience in OpenAI and Stripe.';
    const bad = {
      ...base,
      summary: `${first} Led the engineering of an AI hiring platform integrating OpenAI and Stripe, improving AI response latency by 35%.`,
    };
    expect(
      checks(bad, p, s, null, NOW).find(
        (x) => x.id === 'summary_results_in_jobs',
      ),
    ).toMatchObject({ ok: false, detail: "the summary's 35 is under no job" });
    const { cv: out, removed } = dropUnbacked(bad, s);
    expect(out.summary).toBe(first);
    expect(removed).toEqual([
      expect.stringContaining('says more than the line that holds its number'),
    ]);

    const good = {
      ...base,
      summary: `${first} Raised throughput about 35% with caching.`,
    };
    expect(
      checks(good, p, s, null, NOW).find(
        (x) => x.id === 'summary_results_in_jobs',
      )?.ok,
    ).toBe(true);
    expect(dropUnbacked(good, s).cv.summary).toBe(good.summary);
  });

  it("drops the original's group headings from SKILLS and lists each skill once, the post's spelling first", () => {
    const src = `Omar Said
Languages: JavaScript, TypeScript
AI & Payments: Stripe, OpenAI API
Validation: Zod, Joi
Methods: Agile/Scrum, Kanban
Backend Developer, Acme | 2021 - now
• Built REST APIs in React.js and Node.js with OOP, Stripe and Zod.`;
    const s = seeker('Omar Said', src, {
      skills: [
        'Languages',
        'AI & Payments',
        'Validation',
        'JavaScript',
        'TypeScript',
        'Stripe',
        'Zod',
        'React',
        'React.js',
        'OOP',
        'Object-Oriented Programming (OOP)',
        'Agile Scrum',
        'Agile/Scrum',
      ],
    });
    const p = post({
      job_title: 'Backend Developer',
      must_have: ['React.js', 'Agile Scrum'],
    });
    const removed: string[] = [];
    const cv = tidy(
      body({
        skills: [
          {
            group: 'Languages',
            items: ['JavaScript', 'TypeScript', 'Languages'],
          },
          {
            group: 'Other',
            items: [
              'OOP',
              'Object-Oriented Programming (OOP)',
              'React',
              'Agile/Scrum',
              'AI & Payments',
              'Validation',
            ],
          },
        ],
      }),
      p,
      s,
      NOW,
      removed,
    );
    const all = allSkills(cv);
    for (const x of [
      'Languages',
      'AI & Payments',
      'Validation',
      'OOP',
      'React',
      'Agile/Scrum',
    ])
      expect(all).not.toContain(x);
    expect(all).toEqual(
      expect.arrayContaining([
        'React.js',
        'Agile Scrum',
        'Object-Oriented Programming (OOP)',
        'JavaScript',
        'Stripe',
      ]),
    );
    expect(new Set(all).size).toBe(all.length);
    expect(removed).toEqual(
      expect.arrayContaining([
        'skill "AI & Payments" (a group heading, not a skill)',
        'skill "Languages" (a group heading, not a skill)',
      ]),
    );
    const c = checks(cv, p, s, null, NOW);
    expect(c.find((x) => x.id === 'all_your_skills_listed')?.ok).toBe(true);
    expect(c.find((x) => x.id === 'group_names_not_skills')?.ok).toBe(true);
  });

  it('counts only result numbers of the original: no phone, link, date or skill-list piece', () => {
    const original = `Youssif Salama
Cairo | +201556543218 | me@example.com
https://me-portfolio-2026.vercel.app/ | linkedin.com/in/y-039506244
Skills: Node.js 18, OAuth 2.0, HTML5
Backend Developer, Acme | Aug2022 - now
• Cut cloud costs by 15% across 3 services.`;
    expect(originalNumbers(original).sort()).toEqual(['15', '3']);
  });

  it('asks only the post must-haves to appear in a bullet; other skills are information', () => {
    const src =
      'Backend Developer, Acme | 2020 - now\n• Shipped services with Docker.\nSkills: Docker, Redis, Prisma';
    const s = seeker('Ali Hassan', src, {
      skills: ['Docker', 'Redis', 'Prisma'],
    });
    const p = post({
      job_title: 'Backend Developer',
      must_have: ['Docker', 'Redis'],
    });
    const cvWith = (bullet: string) =>
      tidy(
        body({
          experience: [
            exp({
              title: 'Backend Developer',
              company: 'Acme',
              bullets: [b(bullet, 'Shipped services with Docker')],
            }),
          ],
        }),
        p,
        s,
        NOW,
      );
    const check = (cv: Cv) =>
      checks(cv, p, s, null, NOW).find(
        (x) => x.id === 'every_skill_in_a_bullet',
      );
    expect(check(cvWith('Shipped services with Docker.'))).toMatchObject({
      ok: false,
      detail: '"Redis"',
    });
    const ok = check(cvWith('Shipped services with Docker and Redis.'));
    expect(ok?.ok).toBe(true);
    expect(ok?.detail).toContain('information');
    expect(ok?.detail).toContain('"Prisma"');
  });
});

describe('cv-template: what the model leaves out of a job comes back (28 Dec rerun)', () => {
  it('restores a dropped bullet under its sub-heading and shows the labels of the company line', () => {
    const src = `Youssif Salama
Cairo, Egypt | +201556543218 | me@example.com
EXPERIENCE
Full Stack Developer
Trendlix · Cairo, Egypt | Aug 2025 – Present
• Built about 70% of the NestJS backend across 10 modules.
Client projects (Next.js, Express.js, MongoDB):
• Delivered AMF (website, custom CMS and API), Opindoo (360° product site and admin), Hatly Store (bilingual e-commerce) and Arabtec.
AI Integration Engineer
Dec 2025 – Present
Plato · Remote (Part-time)
• Built a resume analyzer ranking about 500 CVs per batch.
EDUCATION
B.Sc. Computer Science, Damanhour University, 2023`;
    const s = seeker('Youssif Salama', src, {
      jobs: [
        {
          title: 'Full Stack Developer',
          company: 'Trendlix',
          start: '2025-08-01',
          end: null,
          description: null,
        },
        {
          title: 'AI Integration Engineer',
          company: 'Plato',
          start: '2025-12-01',
          end: null,
          description: null,
        },
      ],
      educations: [
        {
          institution: 'Damanhour University',
          degree: 'B.Sc.',
          field: 'Computer Science',
          end: '2023-07-01',
        },
      ],
    });
    const p = post({ job_title: 'Full Stack Developer' });
    const cv = tidy(
      body({
        experience: [
          exp({
            title: 'Full Stack Developer',
            company: 'Trendlix',
            bullets: [
              b(
                'Built about 70% of the NestJS backend across 10 modules.',
                'Built about 70% of the NestJS backend across 10 modules',
              ),
            ],
          }),
          exp({
            title: 'AI Integration Engineer',
            company: 'Plato',
            bullets: [
              b(
                'Built a resume analyzer ranking about 500 CVs per batch.',
                'Built a resume analyzer ranking about 500 CVs per batch',
              ),
            ],
          }),
        ],
      }),
      p,
      s,
      NOW,
    );
    const trendlix = cv.experience.find((e) => e.company === 'Trendlix');
    expect(trendlix?.bullets).toEqual([
      'Built about 70% of the NestJS backend across 10 modules.',
      'Client projects (Next.js, Express.js, MongoDB): Delivered AMF (website, custom CMS and API), Opindoo (360° product site and admin), Hatly Store (bilingual e-commerce) and Arabtec.',
    ]);
    expect(cv.experience.find((e) => e.company === 'Plato')?.title).toBe(
      'AI Integration Engineer (Remote, Part-time)',
    );
    const c = checks(cv, p, s, null, NOW);
    for (const id of [
      'original_numbers_kept',
      'original_bullets_80',
      'titles_match',
      'tense',
    ])
      expect(c.find((x) => x.id === id)).toMatchObject({ id, ok: true });
    expect(dropUnbacked(cv, s).removed).toEqual([]); // the seeker's own words: grounded
  });

  it("a one-line job keeps its detail after ':' when the model drops it (category, model mocked)", async () => {
    const src = `Nour Testa
Cairo, Egypt | +201000000000 | nour@example.test
Category Manager with 6 years of experience in FMCG.
Category Manager, Example Foods [Cairo]: managed snacks portfolio, pricing and promotions, supplier negotiation. (2022-now)
Brand Manager, Sample Beverages [Cairo]: brand plans, launches, media budgets, market research. (2019-2022)
Key Account Executive, Demo Retail [Cairo]: modern trade accounts. (2018-2019)
Education: Bachelor of Commerce, Cairo University (2017)`;
    const s = seeker('Nour Testa', src, {
      jobs: [
        {
          title: 'Category Manager',
          company: 'Example Foods',
          start: '2022-01-01',
          end: null,
          description: null,
        },
        {
          title: 'Brand Manager',
          company: 'Sample Beverages',
          start: '2019-01-01',
          end: '2022-01-01',
          description: null,
        },
        {
          title: 'Key Account Executive',
          company: 'Demo Retail',
          start: '2018-01-01',
          end: '2019-01-01',
          description: null,
        },
      ],
    });
    const p = post({
      job_title: 'Category Manager',
      must_have: ['Category management', 'Pricing'],
    });
    const written = body({
      summary:
        'Category Manager with 8 years of experience in pricing and promotions. Managed a snacks portfolio with pricing, promotions and supplier negotiation.',
      skills: [{ group: 'Main skills', items: ['Pricing', 'Promotions'] }],
      experience: [
        exp({
          title: 'Category Manager',
          company: 'Example Foods',
          start: '2022',
          bullets: [
            b(
              'Managed the snacks portfolio, pricing and promotions, and supplier negotiation.',
              'managed snacks portfolio, pricing and promotions, supplier negotiation',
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
              'Developed brand plans, launches, media budgets and market research.',
              'brand plans, launches, media budgets, market research',
            ),
          ],
        }),
        exp({
          title: 'Key Account Executive',
          company: 'Demo Retail',
          start: '2018',
          end: '2019',
        }),
      ],
    });
    answers(p, written, written);
    const out = await buildCv(job('Category Manager'), s, measureMd, NOW);
    expect(
      out.cv.experience.find((e) => e.company === 'Demo Retail')?.bullets,
    ).toEqual(['Modern trade accounts.']);
    for (const id of ['original_numbers_kept', 'original_bullets_80', 'tense'])
      expect(out.checks.find((x) => x.id === id)).toMatchObject({
        id,
        ok: true,
      });
    expect(out.markdown).toContain('Modern trade accounts.');
  });
});
