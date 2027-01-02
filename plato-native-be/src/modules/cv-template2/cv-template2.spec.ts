import { createHash } from 'node:crypto';
import type { ResumeProfile, ResumeStrategy } from '../resume/resume.types';
import { verifyParsedText } from '../resume/resume-checks';
import { resumeHtml } from '../resume/resume-render';
import { checkDraft } from './check';
import { bulletsOf, experiencePhrase, factsOf } from './facts';
import type { Draft, Post } from './prompts';
import { numbersIn, withoutJoined } from './words';
import { checkRead, completeCv, Cv, readCv } from './read';
import { Ai, buildDoc, docText, tailor, TRIES } from './tailor';
import { CvTemplate2Service } from './cv-template2.service';

jest.mock('playwright-core', () => ({ chromium: {} }));
jest.mock('../documents/storage.service', () => ({ StorageService: class {} }));

const profile = {
  fullName: 'Sara Nabil',
  email: 'sara@example.com',
  phone: '+20 111',
  location: 'Cairo, Egypt',
  summary: 'Accountant for retail companies.',
  headline: 'Accountant',
  skills: ['Excel', 'SAP', 'VAT'],
  links: {},
  experiences: [
    {
      title: 'Accountant',
      company: 'Nile Stores',
      start: '2021-01',
      end: null,
      description:
        '• Closed monthly accounts for 12 branches in SAP\n• Prepared VAT returns for Carrefour',
      technologies: [],
    },
    {
      title: 'Junior Accountant',
      company: 'Delta Foods',
      start: '2019-01',
      end: '2020-12',
      description: '• Reconciled bank statements every week',
      technologies: [],
    },
  ],
  educations: [],
  languages: [],
  certifications: [],
  projects: [],
  achievements: [],
  skillEvidence: [],
  nationality: null,
} as unknown as ResumeProfile;
const post: Post = {
  title: 'Senior Accountant',
  family: 'accounting',
  min_years: 3,
  core_needs: ['Close the month'],
  skills: [
    { name: 'SAP', aliases: [], must: true },
    { name: 'Oracle', aliases: [], must: true },
  ],
};
const facts = factsOf(profile);
const good: Draft = {
  mode: 'same',
  headline: 'Accountant',
  summary:
    'Accountant with {EXPERIENCE} in retail and food companies, working in SAP and Excel every day and preparing VAT returns. Closes monthly accounts for 12 branches at Nile Stores and prepares the tax returns for Carrefour, with careful weekly bank reconciliation behind every figure reported.',
  experience_from: ['r1', 'r2'],
  skill_groups: [
    {
      name: 'Accounting systems',
      skills: ['SAP', 'Excel', 'VAT'].map((name) => ({
        name,
        from: [],
        level: 'written' as const,
      })),
    },
  ],
  roles: [
    {
      id: 'r1',
      bullets: [
        { from: ['r1.1'], text: 'Closed the month in SAP for 12 branches' },
        { from: ['r1.2'], text: 'Prepared VAT returns for Carrefour' },
      ],
    },
    {
      id: 'r2',
      bullets: [{ from: ['r2.1'], text: 'Reconciled bank statements weekly' }],
    },
  ],
  projects: [],
  bridges: [],
  dropped: [],
};
const bad: Draft = {
  ...good,
  headline: 'Senior Accountant',
  summary: `${good.summary} Saved 40% of costs in Oracle over 9 years.`,
  skill_groups: [
    {
      name: 'Accounting systems',
      skills: ['SAP', 'Oracle', 'Excel'].map((name) => ({
        name,
        from: [],
        level: 'written' as const,
      })),
    },
  ],
  roles: [
    {
      id: 'r1',
      bullets: [
        { from: ['r1.1'], text: 'Closed the month in SAP for 30 branches' },
        { from: ['r2.1'], text: 'Reconciled bank statements weekly' },
      ],
    },
  ],
};
const codes = (d: Draft) =>
  [...new Set(checkDraft(d, facts, post).map((p) => p.code))].sort();
const owner = {
  profile,
  strategy: { nationality: false, template: 'classic' } as ResumeStrategy,
  now: new Date('2027-01-15'),
};
const ai = (over: Partial<Ai>): Ai => ({
  write: () => Promise.resolve(good),
  review: () => Promise.resolve({ problems: [] }),
  compare: () => Promise.resolve({ choice: 'A' }),
  ...over,
});

it('reads the profile into facts', () => {
  expect(numbersIn('B2B, HTML5, 1,000+ orders in 2.5s')).toEqual([
    '1000',
    '2.5',
  ]);
  expect(facts.roles[0].bullets.map((b) => b.id)).toEqual(['r1.1', 'r1.2']);
  expect(facts.names).toContain('Carrefour');
  expect(bulletsOf('• Built the\nstock report\n• Ran payroll')).toEqual([
    'Built the stock report',
    'Ran payroll',
  ]);
  expect(experiencePhrase(facts.roles, owner.now)).toBe(
    '7+ years of experience',
  );
});

it('a true draft passes; an invented number, skill, level, a lost job or client does not', () => {
  expect(codes(good)).toEqual([]);
  expect(codes(bad)).toEqual(
    expect.arrayContaining([
      'NAME_LOST',
      'NUMBER_LOST',
      'NUMBER_NEW',
      'SKILL_FALSE',
      'SKILL_LOST',
      'SUMMARY_NUMBER',
      'TITLE_RAISED',
      'UNIT_LOST',
      'WRONG_JOB',
      'YEARS',
    ]),
  );
});

it('a better draft is used, with the account name and contact and grouped skills', async () => {
  const r = await tailor(facts, post, owner, ai({}), () => true);
  expect([r.kind, r.tries]).toEqual(['tailored', 1]);
  expect(r.doc.contact).toEqual([
    'Cairo, Egypt',
    '+20 111',
    'sara@example.com',
  ]);
  expect(docText(r.doc)).toContain('with 7+ years of experience in retail');
  const html = resumeHtml(r.doc);
  expect(html).toContain('<b>Accounting systems:</b> SAP, Excel, VAT');
  // a skill taken off by hand is not printed; one added is
  expect(resumeHtml({ ...r.doc, skills: ['SAP', 'Payroll'] })).toContain(
    '<b>Accounting systems:</b> SAP, Payroll</p>',
  );
});

it('problems go back to the writer; a tie every time keeps the original', async () => {
  const write = jest
    .fn<Promise<Draft>, [string]>()
    .mockResolvedValueOnce(bad)
    .mockResolvedValue(good);
  expect(
    await tailor(facts, post, owner, ai({ write }), () => true),
  ).toMatchObject({ kind: 'tailored', tries: 2 });
  expect(write.mock.calls[1][0]).toContain('LAST DRAFT');
  const tie = await tailor(
    facts,
    post,
    owner,
    ai({ compare: () => Promise.resolve({ choice: 'tie' }) }),
  );
  expect([tie.kind, tie.tries]).toEqual(['original', TRIES]);
  expect(tie.doc.experiences[0].bullets).toEqual(
    facts.roles[0].bullets.map((b) => b.text),
  );
});

it('the review sends it back every time: 4 tries, then the original; so does an AI call that fails', async () => {
  const review = jest.fn(() =>
    Promise.resolve({ problems: ['Nobody says they led the team.'] }),
  );
  const write = jest.fn<Promise<Draft>, [string]>(() => Promise.resolve(good));
  const r = await tailor(facts, post, owner, ai({ write, review }));
  expect([r.kind, r.tries, review.mock.calls.length]).toEqual([
    'original',
    4,
    4,
  ]);
  expect(write.mock.calls[1][0]).toContain('Nobody says they led the team.');
  const down = await tailor(
    facts,
    post,
    owner,
    ai({ compare: () => Promise.reject(new Error('offline')) }),
  );
  expect(down.kind).toBe('original');
  expect(down.log.join()).toContain('AI_FAILED');
});

it('a job in another language keeps the original; a closed or changed job is refused', async () => {
  const job = {
    id: 'j',
    title: 'محاسب',
    company: 'x',
    description: 'مطلوب محاسب',
  };
  const service = (row: object | null) =>
    new CvTemplate2Service(
      {
        job: { findUnique: () => Promise.resolve(row) },
        jobSeekerDocument: { findFirst: () => Promise.resolve(null) },
      } as never,
      {} as never,
    );
  const r = await service({
    expired_at: null,
    description: job.description,
  }).write('s', profile, owner.strategy, job);
  expect([r.kind, r.post, r.log]).toEqual([
    'original',
    null,
    ['OTHER_LANGUAGE'],
  ]);
  await expect(
    service({ expired_at: new Date(), description: job.description }).write(
      's',
      profile,
      owner.strategy,
      job,
    ),
  ).rejects.toThrow('closed');
  await expect(
    service({ expired_at: null, description: 'another' }).write(
      's',
      profile,
      owner.strategy,
      job,
    ),
  ).rejects.toThrow('changed');
});

it('the layout of the guide: full months, links, stacked education; Arabic right to left', () => {
  const full = {
    ...profile,
    links: { linkedin: 'linkedin.com/in/sara' },
    educations: [
      {
        institution: 'Cairo University',
        degree: 'BSc',
        field: 'Accounting',
        end: '2018-07',
      },
    ],
  };
  const doc = buildDoc(factsOf(full), good, { ...owner, profile: full });
  const html = resumeHtml(doc);
  expect(html).toContain('Nile Stores | January 2021 - Present');
  expect(html).toContain(
    '<b>BSc, Accounting</b><div class="u">Cairo University | July 2018',
  );
  expect(html).toContain('<a href="https://linkedin.com/in/sara">');
  const ar = resumeHtml({ ...doc, rtl: true });
  expect(ar).toContain('dir="rtl"');
  expect(ar).toContain('<h2>الخبرة العملية</h2>');
  expect(ar).toContain('يناير 2021 - حتى الآن');
});

it('a result over years from a bullet is theirs; spoken languages are no skill group; "Agile Scrum" shows Agile', () => {
  const p = {
    ...profile,
    skills: [...profile.skills, 'Agile Scrum'],
    experiences: [
      {
        ...profile.experiences[0],
        description: `${profile.experiences[0].description}\n• Cut costs by 15% in 2 years`,
      },
      profile.experiences[1],
    ],
  };
  const f = factsOf(p);
  const draft = (years: string, name: string, skills: string[]): Draft => ({
    ...good,
    summary: `${good.summary} Cut costs by 15% in ${years}.`,
    skill_groups: [
      ...good.skill_groups,
      {
        name,
        skills: skills.map((s) => ({ name: s, from: [], level: 'written' })),
      },
    ],
    roles: [
      {
        ...good.roles[0],
        bullets: [
          ...good.roles[0].bullets,
          { from: ['r1.3'], text: 'Cut costs by 15% in 2 years' },
        ],
      },
      good.roles[1],
    ],
  });
  const of = (d: Draft) =>
    checkDraft(d, f, {
      ...post,
      skills: [...post.skills, { name: 'Agile', aliases: [], must: true }],
    }).map((x) => x.code);
  expect(of(draft('2 years', 'Methods', ['Agile Scrum']))).toEqual([]);
  expect(of(draft('9 years', 'Methods', ['Agile Scrum']))).toContain('YEARS');
  expect(
    of(draft('2 years', 'Languages', ['Agile Scrum', 'Arabic'])),
  ).toContain('SKILL_GROUPS');
});

it('an Arabic PDF is checked by its letters: headings in order, and nothing missing', () => {
  const doc = {
    ...buildDoc(facts, null, owner),
    name: 'أحمد',
    experiences: [],
    sections: ['skills', 'experience'],
    rtl: true,
  } as unknown as Parameters<typeof verifyParsedText>[1];
  const ok = (lines: string[]) =>
    verifyParsedText(lines.join('\n'), doc).every((c) => c.ok);
  const back = (s: string) => [...s].reverse().join('');
  const [name, skills, work] = ['أحمد', 'المهارات', 'الخبرة العملية'].map(back);
  expect(ok([name, skills, work])).toBe(true);
  expect(ok([name, work, skills])).toBe(false);
  expect(ok([skills, work])).toBe(false);
});

// ---- the uploaded CV ----
const TEXT = `SARA NABIL
Cairo, Egypt | +20 100 555 1234 | sara.cv@example.com | LinkedIn
EXPERIENCE
Senior Accountant
Accountant (Part-time)
Nile Stores, Giza, Egypt | Jan 2021 - Present
- Closed monthly accounts for 12 branches in SAP
- Prepared VAT returns for Carrefour worth 450 invoices a month
EDUCATION
BSc Accounting, Cairo University, 2018
- Grade: Very Good
SKILLS
SAP, VAT
LANGUAGES
English`;
const cv: Cv = {
  summary: '',
  contact: {
    name: 'SARA NABIL',
    phones: ['+20 100 555 1234'],
    email: 'sara.cv@example.com',
    location: 'Cairo, Egypt',
    links: ['LinkedIn'],
    extra: [],
  },
  roles: [
    {
      id: 'r1',
      company: 'Nile Stores',
      location: 'Giza, Egypt',
      tools: [],
      titles: [
        {
          title: 'Senior Accountant',
          start: '2021-01',
          end: null,
          labels: [],
        },
        {
          title: 'Accountant',
          start: '2021-01',
          end: '',
          labels: ['Part-time'],
        },
      ],
      bullets: [
        { id: 'r1.1', text: 'Closed monthly accounts for 12 branches in SAP' },
        {
          id: 'r1.2',
          text: 'Prepared VAT returns for Carrefour worth 450 invoices a month',
        },
      ],
    },
  ],
  projects: [],
  education: [
    {
      id: 'e1',
      degree: 'BSc Accounting',
      school: 'Cairo University',
      location: '',
      date: '2018',
      details: ['Grade: Very Good'],
    },
  ],
  certifications: [],
  languages: [{ name: 'English', level: '' }],
  skills: ['SAP', 'VAT'],
  names: ['Carrefour'],
};

it('the CV read into facts: all of it passes; a lost line, an invented skill or the account email does not', async () => {
  expect(checkRead(cv, TEXT)).toMatchObject({ problems: [], ok: true });
  const hobbies = `HOBBIES\nReading historical novels, chess and football 55\n${TEXT}\nREFERENCES\nAvailable from former managers upon request`;
  expect(
    checkRead(cv, hobbies.replace('SARA', 'PROFILE\nSARA')).problems,
  ).toEqual([]);
  const wrong: Cv = {
    ...cv,
    contact: { ...cv.contact, email: 'account@plato.com' },
    skills: ['SAP', 'VAT', 'Oracle'],
    roles: [{ ...cv.roles[0], bullets: [cv.roles[0].bullets[0]] }],
  };
  const r = checkRead(wrong, TEXT);
  expect(r.problems.map((p) => p.code)).toEqual([
    'FACTS_CONTACT',
    'FACTS_INVENTED',
    'FACTS_TEXT',
    'FACTS_NUMBERS',
  ]);
  expect(r.ok).toBe(false);
  const read = jest
    .fn<Promise<Cv>, [string]>()
    .mockResolvedValueOnce(wrong)
    .mockResolvedValue(cv);
  expect((await readCv(TEXT, read)).cv).toBe(cv);
  expect(read.mock.calls[1][0]).toContain('Oracle');
  expect((await readCv(TEXT, () => Promise.resolve(wrong))).cv).toBeNull();
});

it('the CV leads and the profile completes it: gaps filled, missing items added whole, one job never mixed', () => {
  const onSite: Cv = {
    ...cv,
    roles: [
      {
        ...cv.roles[0],
        titles: [
          { ...cv.roles[0].titles[0], labels: ['On-site'] },
          cv.roles[0].titles[1],
        ],
      },
    ],
  };
  const f = completeCv(onSite, `${TEXT}, Agile/Scrum`, {
    ...profile,
    skills: [...profile.skills, 'Scrum'],
    links: { linkedin: 'linkedin.com/in/sara' },
    languages: [
      { language: 'English', proficiency: 'Fluent' },
      { language: 'Arabic', proficiency: 'Native' },
    ],
    educations: [
      { institution: 'Cairo University', degree: 'BA', field: null, end: null },
    ],
  });
  expect(f.contact).toMatchObject({
    email: 'sara.cv@example.com',
    links: ['linkedin.com/in/sara'],
  });
  expect(f.summary).toBe('Accountant for retail companies.');
  expect(f.roles.map((r) => [r.id, r.company, r.bullets.length])).toEqual([
    ['r1', 'Nile Stores', 2],
    ['r2', 'Delta Foods', 1],
  ]);
  expect(f.roles[1].bullets[0].id).toBe('r2.1');
  expect(f.skills).toEqual(['SAP', 'VAT', 'Excel']);
  expect(f.education).toHaveLength(1);
  expect(f.languages.map((l) => l.level)).toEqual(['Fluent', 'Native']);
  const html = resumeHtml({
    ...buildDoc(f, null, owner),
    skillGroups: [],
  });
  expect(html).toContain(
    '<b>Senior Accountant</b><div class="u">Nile Stores, Giza, Egypt | January 2021 - Present</div></div><div class="e"><b>Accountant (Part-time)</b><div class="u">Nile Stores, Giza, Egypt | January 2021</div>',
  );
  expect(html).toContain('<li>Grade: Very Good</li>');
});

it('a saved reading is used again, and the uploaded PDF is what "original" sends', async () => {
  const saved = {
    id: 'd',
    name: 'cv.pdf',
    storage_key: 'k',
    page_count: 1,
    extracted_text: TEXT,
    resume_facts: {
      v: 1,
      hash: createHash('sha256').update(TEXT).digest('hex'),
      cv,
    },
  };
  const s = new CvTemplate2Service(
    { jobSeekerDocument: { findFirst: () => Promise.resolve(saved) } } as never,
    {
      getObjectBuffer: () => Promise.resolve(Buffer.from('%PDF-1.7')),
    } as never,
  );
  const r = await s.write('s', profile, owner.strategy, {
    title: 'x',
    company: 'x',
    description: 'مطلوب محاسب',
  });
  expect(r.doc.contact).toContain('sara.cv@example.com');
  expect((await s.originalFile(r.cv))?.toString()).toBe('%PDF-1.7');
});

it('the title, the years and the job agree: a job left out of the count is asked about, two titles are not accepted', () => {
  const at = (d: Draft, min: number | null = 3) =>
    checkDraft(d, facts, { ...post, min_years: min }, owner.now);
  const short = at({ ...good, experience_from: ['r2'] });
  expect(short.map((p) => [p.code, p.minor])).toEqual([['YEARS_LOW', true]]);
  expect(short[0].text).toContain('The job asks for 3. Left out');
  expect(short[0].text).toContain('r1 (Accountant, Nile Stores)');
  // another career's years are not theirs here
  expect(
    at({ ...good, mode: 'change', experience_from: ['r2'] }).map((p) => p.code),
  ).not.toContain('YEARS_LOW');
  expect(
    at({ ...good, headline: 'Junior Accountant' }).map((p) => p.code),
  ).toEqual(['TITLE_MIXED']);
  expect(
    at({ ...good, headline: 'Accountant | Retail' }).map((p) => p.code),
  ).toEqual([]);
});

it('fewer years than the post asks for: "experience since", else the count', () => {
  const at = (min: number | null) =>
    buildDoc(facts, good, owner, min).summary.split(' in retail')[0];
  expect(at(10)).toBe('Accountant with experience since 2019');
  expect(at(5)).toBe('Accountant with 7+ years of experience');
  expect(at(null)).toBe('Accountant with 7+ years of experience');
});

it('a job with AI work: their AI tools are named in the summary', () => {
  const f = factsOf({ ...profile, skills: [...profile.skills, 'OpenAI API'] });
  const of = (summary: string, need: string) =>
    checkDraft(
      { ...good, summary },
      f,
      { ...post, core_needs: [need] },
      owner.now,
    ).map((p) => p.code);
  const need = 'Integrate AI solutions into existing platforms';
  expect(of(good.summary, need)).toContain('SUMMARY_AI');
  expect(of(`${good.summary} Uses OpenAI API.`, need)).not.toContain(
    'SUMMARY_AI',
  );
  expect(of(good.summary, 'Maintain the email system')).not.toContain(
    'SUMMARY_AI',
  );
});

it('a project label is its kind, never a heading or capitals; what the project is stays with its name', () => {
  const at = (label: string, heading = 'PROJECTS') =>
    completeCv(
      {
        ...cv,
        projects: [
          {
            id: 'p1',
            name: 'Shop',
            label,
            link: '',
            date: '',
            tools: [],
            bullets: [],
          },
        ],
      },
      `${TEXT}\n${heading}\nShop — Online store`,
      profile,
    ).projects.map((p) => [p.name, p.label])[0];
  expect(at('FREELANCE PROJECTS')).toEqual(['Shop', 'Freelance']);
  expect(at('Graduation project')).toEqual(['Shop', 'Graduation']);
  expect(at('SELECTED PROJECTS')).toEqual(['Shop', null]);
  expect(at('')).toEqual(['Shop', null]);
  expect(at('', 'FREELANCE PROJECTS')).toEqual(['Shop', 'Freelance']);
  expect(at('Online store', 'Freelance Projects')).toEqual([
    'Shop — Online store',
    'Freelance',
  ]);
});

it('the summary uses the title without its brackets, and names a real tool the job requires', () => {
  const d: Draft = {
    ...good,
    headline: 'Accountant (SAP + Excel)',
    summary: good.summary.replace('Accountant', 'Accountant (SAP + Excel)'),
  };
  expect(buildDoc(facts, d, owner).summary).toMatch(/^Accountant with 7\+/);
  expect(buildDoc(facts, d, owner).headline).toBe('Accountant (SAP + Excel)');
  const of = (x: Draft) =>
    checkDraft(x, facts, post, owner.now).map((p) => p.code);
  expect(of({ ...d, summary: good.summary })).not.toContain('TITLE_MIXED');
  expect(
    of({ ...good, summary: good.summary.replace('SAP and ', '') }),
  ).toContain('SUMMARY_TOOLS');
});

it('a skill that only joins two others is printed once; a real name of two words stays', () => {
  const list = [
    'CI/CD',
    'GitHub Actions',
    'React',
    'React Native',
    'SQL',
    'SQL Server',
    'Agile',
    'Scrum',
  ];
  expect(
    withoutJoined([...list, 'GitHub Actions CI/CD', 'Agile/Scrum']),
  ).toEqual(list);
});
