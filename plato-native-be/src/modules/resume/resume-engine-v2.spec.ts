// The apply flow's CV: the resume-v2 engine first, the general one when it does not fit. No model, no browser.
const words = jest.fn();
jest.mock('@openai/agents', () => ({ Agent: class {}, run: words }));
jest.mock('./resume-ai', () => ({
  analyzeJob: jest.fn(() => Promise.reject(new Error('general engine'))),
  writeResume: jest.fn(),
}));
jest.mock('./resume-render', () => ({
  resumePdf: jest.fn(() => Promise.resolve(Buffer.from('%PDF'))),
}));
jest.mock('pdf-parse', () => ({
  PDFParse: class {
    getText = () => Promise.resolve({ pages: [{ text: 'Sam Doe' }] });
    destroy = () => Promise.resolve();
  },
}));
// natural ships an ESM-only dependency Jest cannot load.
jest.mock('natural', () => ({
  TfIdf: class {},
  WordTokenizer: class {},
  stopwords: [],
}));
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('../documents/storage.service', () => ({ StorageService: class {} }));
import { ResumeV2Service } from '../resume-v2/resume-v2.service';
import { ResumeEngine } from './resume-engine.service';

const CV = `Sam Doe
Cairo, Egypt | +20 100 000 0000 | sam@example.com | linkedin.com/in/sam-doe
Experience
Full Stack Developer | Globex | Jan 2023 – Present
• Built 12 REST APIs with Node.js and TypeScript, cutting response time by 40%.
• Designed React dashboards used by 300 clinics.
Backend Developer | Initech | Jan 2021 – Dec 2022
• Developed payment services in Node.js and PostgreSQL.
Skills
Node.js, TypeScript, React, PostgreSQL, Docker
Education
Cairo University
BSc Computer Science, 2020`;
const req = (s: string) => ({ any_of: [s], line: s });
const jd = {
  title: 'Full Stack Developer',
  company: 'Acme',
  role: 'Full Stack Developer',
  must_have: [req('Node.js'), req('React'), req('Kubernetes')],
  nice_to_have: [req('Docker')],
  top_keywords: ['Node.js', 'React'],
  or_groups: [],
  company_specific: null,
};
const exp = (company: string) => ({
  title: 'Developer',
  company,
  start: '2021-01',
  end: null,
  description: null,
  technologies: [],
});
const profile = {
  fullName: 'Sam Doe',
  email: 'sam@example.com',
  phone: '+20 100 000 0000',
  location: 'Cairo, Egypt',
  country: 'EG',
  summary: '',
  headline: 'Developer',
  skills: ['Node.js', 'React'],
  links: { linkedin: 'linkedin.com/in/sam-doe' },
  experiences: [exp('Globex'), exp('Initech')],
  educations: [],
  languages: [],
  certifications: [{ name: 'AWS Associate', issuer: null }],
  projects: [],
  achievements: [],
  skillEvidence: [],
  nationality: null,
  marketOverrides: {},
  totalYears: 5,
};
const engine = (over: object = {}, analysis: object = jd) => {
  const prisma = {
    jobSeekerDocument: {
      findFirst: () => Promise.resolve({ name: 'cv.pdf', extracted_text: CV }),
    },
    resumeV2JdCache: {
      findUnique: () => Promise.resolve({ analysis, usage: { model: 'x' } }),
    },
  };
  const v2 = new ResumeV2Service(prisma as never, {} as never, {} as never);
  return new ResumeEngine(
    { load: () => Promise.resolve({ ...profile, ...over }) } as never,
    { get: () => ({}) } as never,
    v2,
  );
};
const input = {
  jobSeekerId: 's1',
  mode: 'auto' as const,
  targetRole: 'Full Stack Developer',
  jobDescription: 'Node.js, React, Kubernetes',
  job: { id: 'j1', company: 'Acme' },
  ignoreGaps: true,
};
// The rewriter fails: every bullet keeps the CV's own words, which is what the engine does anyway.
beforeEach(() => words.mockReset().mockRejectedValue(new Error('offline')));

it('a technical job: the CV comes from resume-v2, in the shared document', async () => {
  const r = await engine().build(input);
  if (r.status !== 'built') throw new Error(r.kind);
  expect(r.doc.headline).toBe('Full Stack Developer');
  expect(r.doc.contact[0]).toBe('sam@example.com');
  expect(r.doc.experiences.map((e) => [e.company, e.start, e.end])).toEqual([
    ['Globex', '2023-01', null],
    ['Initech', '2021-01', '2022-12'],
  ]);
  expect(r.doc.experiences[0].bullets.join(' ')).toMatch(/12 REST APIs/);
  expect(r.doc.skills).toEqual(expect.arrayContaining(['Node.js', 'React']));
  expect(r.doc.certifications).toHaveLength(1);
  expect(r.gaps).toEqual(['Kubernetes']);
  expect(r.ats?.missing).toEqual(['Kubernetes']);
});

it('skills nothing shows are asked about first, unless the seeker already chose', async () => {
  const r = await engine().build({ ...input, ignoreGaps: false });
  expect(r).toEqual({
    status: 'needs_input',
    kind: 'skill_gaps',
    gaps: ['Kubernetes'],
  });
});

it('not a job it fits, or a profile changed since the CV: the general engine', async () => {
  const nurse = {
    ...jd,
    title: 'Nurse',
    role: 'Nurse',
    must_have: [],
    nice_to_have: [],
    top_keywords: [],
  };
  await expect(engine({}, nurse).build(input)).rejects.toThrow(
    'general engine',
  );
  await expect(
    engine({ experiences: [exp('Globex'), exp('Umbrella')] }).build(input),
  ).rejects.toThrow('general engine');
});
