import type { ResumeProfile, ResumeStrategy } from '../resume/resume.types';
import { verifyParsedText } from '../resume/resume-checks';
import { resumeHtml } from '../resume/resume-render';
import { checkDraft } from './check';
import { bulletsOf, experiencePhrase, factsOf } from './facts';
import type { Draft, Post } from './prompts';
import { numbersIn } from './words';
import { Ai, buildDoc, docText, tailor, TRIES } from './tailor';
import { CvTemplate2Service } from './cv-template2.service';

jest.mock('playwright-core', () => ({ chromium: {} }));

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
    new CvTemplate2Service({
      job: { findUnique: () => Promise.resolve(row) },
    } as never);
  const r = await service({
    expired_at: null,
    description: job.description,
  }).write(profile, owner.strategy, job);
  expect([r.kind, r.post, r.log]).toEqual([
    'original',
    null,
    ['OTHER_LANGUAGE'],
  ]);
  await expect(
    service({ expired_at: new Date(), description: job.description }).write(
      profile,
      owner.strategy,
      job,
    ),
  ).rejects.toThrow('closed');
  await expect(
    service({ expired_at: null, description: 'another' }).write(
      profile,
      owner.strategy,
      job,
    ),
  ).rejects.toThrow('changed');
});

it('the layout of the guide: full months, links, stacked education; Arabic right to left', () => {
  const doc = buildDoc(
    factsOf({
      ...profile,
      educations: [
        {
          institution: 'Cairo University',
          degree: 'BSc',
          field: 'Accounting',
          end: '2018-07',
        },
      ],
    }),
    good,
    {
      ...owner,
      profile: {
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
      },
    },
  );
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
