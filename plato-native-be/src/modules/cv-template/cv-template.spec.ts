jest.mock('@openai/agents', () => ({ Agent: class {}, run: jest.fn() }));
jest.mock('../usage/usage', () => ({
  metered: (_f: string, _m: string, r: unknown) => r,
}));
import { run } from '@openai/agents';
import {
  buildCv,
  checks,
  CvBody,
  dropUnbacked,
  fileName,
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
  duties: [],
  languages: [],
  location: null,
  work_type: null,
  certificates: [],
  asks_gpa: false,
  ...p,
});
const seeker = (name: string, source: string): Seeker => ({
  name,
  email: 'me@example.com',
  phone: '+20 100 123 4567',
  city: 'Cairo',
  country: 'Egypt',
  linkedin: null,
  source,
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
  ...b,
});
const job = (title: string) => ({
  title,
  company: 'Acme',
  description: 'the post',
  location: 'Cairo, Egypt',
  work_type: 'Hybrid',
});

describe('cv-template: dates and file name', () => {
  it('writes every date the same way, such as March 2024', () => {
    expect(normDate('Mar 2024')).toBe('March 2024');
    expect(normDate('Sept. 2021')).toBe('September 2021');
    expect(normDate('03/2024')).toBe('March 2024');
    expect(normDate('2024-03')).toBe('March 2024');
    expect(normDate('present')).toBe('Present');
    expect(normDate('Expected Jun 2027')).toBe('Expected June 2027');
    expect(normDate('2019')).toBe('2019'); // no month in the data: none is made up
  });

  it('names the file FirstName LastName Resume, with no title around the name', () => {
    expect(fileName({ name: 'Eng. Mona Adel, CPA' })).toBe(
      'Mona Adel Resume.pdf',
    );
    expect(fileName({ name: 'Abdel-Rahman Saad' })).toBe(
      'Abdel-Rahman Saad Resume.pdf',
    );
  });
});

describe('cv-template: tidy (an accountant)', () => {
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
          bullets: ['Built it'],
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
        {
          title: 'Junior Accountant',
          company: 'PwC',
          city: null,
          country: null,
          start: '2018-07',
          end: 'Feb 2020',
          bullets: ['a', 'b', 'c', 'd', 'e'],
        },
        {
          title: 'Accountant',
          company: 'Juhayna',
          city: 'Cairo',
          country: 'Egypt',
          start: 'Mar 2020',
          end: 'present',
          bullets: ['1', '2', '3', '4', '5', '6', '7'],
        },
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
    seeker('Eng. Ahmed Hassan, CPA', ''),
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
    expect(all).not.toContain('Leadership'); // dropped from the end, never a post skill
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
  const p = post({
    job_title: 'Junior Data Analyst',
    must_have: ['SQL', 'Power BI', 'Python'],
    asks_gpa: false,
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
          bullets: ['Wrote a blog in WordPress.'],
        },
        {
          name: 'Sales dashboard',
          context: 'Cairo University',
          date: 'Jan 2026',
          bullets: ['Built a sales dashboard using SQL, Python and Power BI.'],
        },
        {
          name: 'Survey',
          context: 'Cairo University',
          date: 'Mar 2025',
          bullets: ['Analyzed a survey with Python.'],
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
    seeker('Sara Mahmoud', ''),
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
    const c = checks(cv, p, seeker('Sara Mahmoud', ''), null, NOW);
    expect(c.find((x) => x.id === 'summary_2_3_lines')?.ok).toBe(true);
    expect(c.find((x) => x.id === 'projects_only_early')?.ok).toBe(true);
  });
});

describe('cv-template: checks (a sales CV with mistakes)', () => {
  const src =
    'Omar Nabil. Sales Executive at Etisalat 2019 - 2021. B2B sales with Salesforce.';
  const p = post({
    job_title: 'Sales Executive',
    must_have: ['Salesforce', 'B2B sales', 'Cold calling'],
  });
  const s = seeker('Omar Nabil', src);
  const cv = tidy(
    body({
      summary: 'Sales person.',
      skills: [{ group: 'Main skills', items: ['Negotiation', 'MERN Stack'] }],
      experience: [
        {
          title: 'Sales Executive',
          company: 'Etisalat',
          city: null,
          country: null,
          start: '2019',
          end: 'Present',
          bullets: [
            'Managed [Company name] accounts.',
            'Responsible for 50 clients.',
          ],
        },
        {
          title: 'Sales Executive',
          company: 'Etisalat',
          city: null,
          country: null,
          start: '2019',
          end: '2021',
          bullets: ['Leads the team. Date of birth: 1990'],
        },
      ],
    }),
    p,
    s,
    NOW,
  );
  const failed = Object.fromEntries(
    checks(cv, p, s, { pages: 3, text: '' }, NOW)
      .filter((x) => !x.ok)
      .map((x) => [x.id, x.detail]),
  );

  it('fails each rule the CV breaks', () => {
    expect(Object.keys(failed).sort()).toEqual(
      [
        'action_verb_first',
        'bullets_per_job',
        'dates_one_format',
        'every_skill_in_a_bullet',
        'facts_from_your_data',
        'must_haves_in_skills',
        'no_personal_details',
        'no_template_text',
        'page_count',
        'reads_in_order',
        'skills_8_to_15',
        'stacks_broken_into_parts',
        'summary_2_3_lines',
        'tense',
      ].sort(),
    );
    expect(failed.dates_one_format).toContain('"2019"');
    expect(failed.must_haves_in_skills).toContain('"Salesforce"');
    expect(failed.must_haves_in_skills).not.toContain('Cold calling'); // not in the data: a gap, never claimed
    expect(failed.tense).toContain('"Managed"');
    expect(failed.tense).toContain('"Leads"');
    expect(failed.facts_from_your_data).toContain('number 50');
    expect(failed.page_count).toBe('3 pages (at most 2)'); // 2019 to now: 5+ years, 2 pages allowed
  });
});

describe('cv-template: never invent a fact (an HR specialist)', () => {
  const src =
    'Mona Adel. HR Specialist, Raya Holding, May 2022 - Present: hired 120 people a year, screened candidates, ran payroll for 800 staff. Arabic, English.';
  const s = seeker('Mona Adel', src);
  const p = post({ job_title: 'HR Specialist' });

  it('removes a bullet with a made-up number, a made-up employer and a summary claiming more years', () => {
    const cv = tidy(
      body({
        summary:
          'HR Specialist with 9 years of experience in recruitment. Hired 120 people a year.',
        experience: [
          {
            title: 'HR Specialist',
            company: 'Raya Holding',
            city: null,
            country: null,
            start: 'May 2022',
            end: 'Present',
            bullets: [
              'Hire 120 people a year.',
              'Cut time to hire by 30%.',
              'Run payroll for 800 staff.',
            ],
          },
          {
            title: 'Recruiter',
            company: 'Google',
            city: null,
            country: null,
            start: 'Jan 2020',
            end: 'Apr 2022',
            bullets: ['Hired engineers.'],
          },
        ],
        languages: [
          { language: 'Arabic', level: 'Native' },
          { language: 'French', level: 'Basic' },
        ],
      }),
      p,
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
    expect(removed).toHaveLength(4); // Google, the 30% bullet, the 9 years sentence, French
  });
});

describe('cv-template: the whole run with the model mocked', () => {
  const devSrc = `Ahmed Ali. Full Stack Developer at Swvl, Cairo, Egypt, Mar 2021 - Present. Built web apps with the MERN stack used by 3,000 riders a day.
Cut page load from 6 seconds to 2 with TypeScript. Agile team of 6, sprints of 2 weeks, Docker, Git.
Junior Developer at Vezeeta, Jan 2019 - Feb 2021: booking pages in JavaScript for 40 clinics, fixed performance problems.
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
  const devCv = body({
    summary:
      'Full Stack Developer with 5 years of experience in React.js, Node.js and MongoDB for transport and health tech companies. Cut page load time from 6 seconds to 2. Works in Agile teams.',
    skills: [
      { group: 'Languages', items: ['JavaScript', 'TypeScript'] },
      { group: 'Frameworks', items: ['ReactJS', 'Node.js', 'Express.js'] },
      { group: 'Tools', items: ['MongoDB', 'REST APIs', 'Docker', 'Git'] },
    ],
    experience: [
      {
        title: 'Full Stack Developer',
        company: 'Swvl',
        city: 'Cairo',
        country: 'Egypt',
        start: 'March 2021',
        end: 'Present',
        bullets: [
          'Build web apps with React.js, Node.js, Express.js and MongoDB, connected through REST APIs, used by 3,000 riders a day.',
          'Cut page load time in a React.js app from 6 seconds to 2 with TypeScript.',
          'Ship new features every 2 weeks in an Agile team of 6, with Docker and Git.',
        ],
      },
      {
        title: 'Junior Developer',
        company: 'Vezeeta',
        city: null,
        country: null,
        start: 'January 2019',
        end: 'February 2021',
        bullets: [
          'Built booking pages in JavaScript for 40 clinics.',
          'Fixed performance problems in the booking flow.',
        ],
      },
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
  });

  it('developer: a failed check gets one fix pass, then every check passes', async () => {
    const short = {
      ...devCv,
      experience: [
        {
          ...devCv.experience[0],
          bullets: devCv.experience[0].bullets.slice(0, 2),
        },
        devCv.experience[1],
      ],
    };
    answers(devPost, short, devCv);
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
    expect(out.cv.skills[1].items[0]).toBe('React.js'); // the post's spelling
    expect(out.gaps).toEqual([]); // REST APIs is in SKILLS (Step 2: usually included): no gap
    expect(out.file_name).toBe('Ahmed Ali Resume.pdf');
    expect(
      out.markdown.startsWith(
        '# Ahmed Ali\n\nFull Stack Developer\n\nCairo, Egypt | +20 100 123 4567 | me@example.com\n\n## SUMMARY',
      ),
    ).toBe(true);
    expect(out.markdown).toContain('Swvl, Cairo, Egypt | March 2021 - Present');
    expect(out.markdown).toContain('Arabic (Native), English (Fluent)');
  });

  it('customer service: all checks pass on the first answer, so there is no fix pass', async () => {
    const src = `Nour Samir. Customer Service Agent at Vodafone Egypt, Feb 2023 - Present. Phone support and live chat in Zendesk for 70 customers a day,
complaint handling with a 95% satisfaction score, trained 4 new agents. Call Center Agent at Teleperformance, Jan 2021 - Jan 2023: phone support, CRM.
Bachelor of Arts, English, Helwan University, June 2020. Arabic, English.`;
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
        {
          title: 'Customer Service Agent',
          company: 'Vodafone Egypt',
          city: null,
          country: null,
          start: 'February 2023',
          end: 'Present',
          bullets: [
            'Handle customer service by phone support and live chat in Zendesk for 70 customers a day.',
            'Lead complaint handling and escalation handling with a 95% satisfaction score.',
            'Train 4 new agents on call scripts.',
          ],
        },
        {
          title: 'Call Center Agent',
          company: 'Teleperformance',
          city: null,
          country: null,
          start: 'January 2021',
          end: 'January 2023',
          bullets: [
            'Answered customers by phone support.',
            'Logged every call in the CRM.',
          ],
        },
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
      'Mona Adel. HR Specialist, Raya Holding, May 2022 - Present: hired 120 people a year, screened candidates, onboarding, payroll for 800 staff. Arabic, English. Bachelor of Commerce, Ain Shams University, June 2021.';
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
        {
          title: 'HR Specialist',
          company: 'Raya Holding',
          city: null,
          country: null,
          start: 'May 2022',
          end: 'Present',
          bullets: [
            'Lead recruitment and candidate screening, interviewing and offer letters for 120 hires a year.',
            'Run payroll and HR records for 800 staff.',
            'Write job descriptions and run onboarding for new hires.',
            'Cut time to hire by 30% with structured interviewing.',
          ],
        },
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
    expect(out.cv.summary).toContain('4 years'); // the dates hold 4.6 years: the claim stays
    expect(out.failed).toEqual([]);
  });
});
