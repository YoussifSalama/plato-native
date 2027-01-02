import type { ResumeProfile, ResumeStrategy } from '../resume/resume.types';
import { resumeHtml } from '../resume/resume-render';
import { checkDraft, repair } from './check';
import { bulletsOf, experiencePhrase, factsOf } from './facts';
import type { Draft, Post } from './prompts';
import { numbersIn } from './words';
import { Ai, docText, tailor, TRIES } from './tailor';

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
  compare: () => Promise.resolve({ choice: 'A', why: '' }),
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

it('repair leaves nothing false and nothing lost', () => {
  const fixed = repair(bad, facts, post);
  expect(
    checkDraft(fixed, facts, post).filter(
      (p) => !p.minor && p.code !== 'YEARS',
    ),
  ).toEqual([]);
  expect(fixed.roles[0].bullets.map((b) => b.text)).toEqual(
    facts.roles[0].bullets.map((b) => b.text),
  );
  expect(JSON.stringify(fixed)).not.toMatch(/Oracle|40%|Senior/);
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
    ai({ compare: () => Promise.resolve({ choice: 'tie', why: 'same' }) }),
  );
  expect([tie.kind, tie.tries]).toEqual(['original', TRIES]);
  expect(tie.doc.experiences[0].bullets).toEqual(
    facts.roles[0].bullets.map((b) => b.text),
  );
});

it("years written by the model become code's; what the review still rejects is taken out, the rest kept", async () => {
  const wrote = {
    ...good,
    summary: good.summary.replace('{EXPERIENCE}', 'experience since 2015'),
  };
  const write = () =>
    Promise.resolve({
      ...wrote,
      summary: `${wrote.summary} Led the finance team.`,
    });
  const review = () =>
    Promise.resolve({
      problems: [
        { quote: 'Led the finance team', problem: 'not in the original' },
        { quote: 'Oracle', problem: 'missing' },
      ],
    });
  const r = await tailor(facts, post, owner, ai({ write, review }), () => true);
  expect([r.kind, r.tries]).toEqual(['tailored', 2]);
  expect(r.doc.summary).toContain('with 7+ years of experience in retail');
  expect(r.doc.summary).not.toMatch(/2015|Led the finance/);
});
