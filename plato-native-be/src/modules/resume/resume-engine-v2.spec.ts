// Every CV Plato writes comes from resume-v2, for any profession. No model, no browser.
const words = jest.fn();
jest.mock('@openai/agents', () => ({ Agent: class {}, run: words }));
jest.mock('./resume-ai', () => ({
  analyzeJob: jest.fn(() => Promise.reject(new Error('the old writer'))),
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
  TfIdf: class {
    addDocument = () => undefined;
    tfidf = () => 0;
  },
  WordTokenizer: class {
    tokenize = (s: string) => s.split(/\W+/);
  },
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
const engine = (
  over: object = {},
  analysis: object = jd,
  cv: string | null = CV,
  template: object = {},
  template2: object = {},
) => {
  const prisma = {
    jobSeekerDocument: {
      findFirst: () =>
        Promise.resolve(cv && { name: 'cv.pdf', extracted_text: cv }),
    },
    resumeV2JdCache: {
      findUnique: () => Promise.resolve({ analysis, usage: { model: 'x' } }),
    },
  };
  const profiles = { load: () => Promise.resolve({ ...profile, ...over }) };
  const v2 = new ResumeV2Service(
    prisma as never,
    {} as never,
    {} as never,
    profiles as never,
  );
  return new ResumeEngine(
    profiles as never,
    { get: () => ({}) } as never,
    v2,
    template as never,
    template2 as never,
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

const built = async (e: ResumeEngine, over: object = {}) => {
  const r = await e.build({ ...input, ...over });
  if (r.status !== 'built') throw new Error(r.kind);
  return r;
};
const NURSE_CV = `Sara Nabil
Alexandria, Egypt | +20 111 222 3333 | sara@example.com
Clinical Experience
Registered Nurse | Al Salam Hospital | Jun 2020 – Present
• Responsible for wound care of 8 patients per shift.
• Administered medication and trained 15 nurses on infection control.
Clinical Skills
Patient assessment, Wound care, IV therapy, Communication
Education
Alexandria University
Bachelor of Nursing, 2020`;
const nurseJob = {
  title: 'Staff Nurse',
  company: 'Green Crescent',
  role: 'Nurse',
  terms: [
    'wound care',
    'medication administration',
    'infection control',
    'ventilator management',
  ],
  must_have: [
    req('Wound care'),
    req('Medication administration'),
    req('Infection control'),
    req('Ventilator management'),
  ],
  nice_to_have: [],
  top_keywords: ['Wound care', 'Medication administration'],
  or_groups: [],
  company_specific: null,
};

it('a profession the dictionary knows nothing about: its skills come from the posting and the CV', async () => {
  const r = await built(
    engine(
      { experiences: [exp('Al Salam Hospital')], links: {}, skills: [] },
      nurseJob,
      NURSE_CV,
    ),
    { targetRole: 'Staff Nurse' },
  );
  expect(r.doc.headline).toBe('Nurse');
  expect(r.doc.skills).toEqual(
    expect.arrayContaining([
      'Wound care',
      'Medication administration', // "Administered medication"
      'Infection control',
      'Patient assessment',
    ]),
  );
  expect(r.doc.skills).not.toContain('Communication');
  expect(r.gaps).toEqual(['Ventilator management']);
  expect(r.doc.summary).toMatch(/^Nurse with \d+\+? years of experience in /);
  expect(r.doc.summary).not.toMatch(/production|development/);
  expect(r.doc.experiences[0].bullets.join(' ')).not.toMatch(/responsible/i);
});

it('jobs changed in the profile since the CV: written from the profile', async () => {
  const r = await built(
    engine({
      experiences: [
        { ...exp('Umbrella'), description: 'Built 5 React apps.' },
        exp('Globex'),
      ],
    }),
  );
  expect(r.doc.experiences.map((e) => e.company)).toEqual([
    'Umbrella',
    'Globex',
  ]);
  expect(r.doc.experiences[0].bullets).toEqual(['Built 5 React apps.']);
});

it('no CV file, no job yet, no posting: still a CV', async () => {
  const r = await built(
    engine(
      {
        experiences: [],
        headline: '',
        skills: ['Canva', 'Market research'],
        educations: [
          {
            institution: 'Mansoura University',
            degree: 'Bachelor of Commerce',
            field: 'Marketing',
            end: '2026-06',
          },
        ],
      },
      jd,
      null,
    ),
    {
      mode: 'interactive',
      market: 'US',
      targetRole: null,
      jobDescription: null,
      job: undefined,
    },
  );
  expect(r.doc.headline).toBe('Marketing graduate');
  expect(r.doc.skills).toEqual(['Canva', 'Market research', 'AWS']);
  expect(r.ats).toBeNull();
});

it('RESUME_ENGINE=template: the CV comes from the template engine, in the shared document', async () => {
  const cv = {
    name: 'Sam Lee',
    job_title: 'Full Stack Developer',
    contact: 'Cairo, Egypt | +201000000000 | sam@example.com',
    links: [],
    summary: 'Full Stack Developer with 3 years of experience.',
    skills: [{ group: 'Main skills', items: ['Node.js', 'React'] }],
    experience: [
      {
        title: 'Developer',
        company: 'Acme',
        city: 'Cairo',
        country: 'Egypt',
        start: 'March 2022',
        end: 'Present',
        bullets: ['Built 12 REST APIs.'],
      },
    ],
    projects: [],
    education: [
      {
        degree: 'Bachelor of Science',
        major: 'CS',
        university: 'Cairo University',
        date: '2021',
        gpa: '3.6 out of 4.0',
        details: [],
      },
    ],
    certifications: [],
    languages: [{ language: 'English', level: 'Fluent' }],
  };
  const cvFor = jest
    .fn()
    .mockResolvedValue({ run: { cv, failed: [], removed: [] } });
  process.env.RESUME_ENGINE = 'template';
  try {
    const r = await engine({}, jd, CV, { cvFor }).build(input);
    if (r.status !== 'built') throw new Error(r.status);
    expect(cvFor).toHaveBeenCalledTimes(1);
    expect(r.doc.headline).toBe('Full Stack Developer');
    expect(r.doc.skills).toEqual(['Node.js', 'React']);
    expect(r.doc.experiences[0]).toMatchObject({
      company: 'Acme, Cairo, Egypt',
      start: 'March 2022',
      end: null,
    });
    expect(r.doc.educations[0].degree).toBe(
      'Bachelor of Science (GPA 3.6 out of 4.0)',
    );
    expect(r.checks).toContainEqual({
      name: 'claims_gate',
      ok: true,
      detail: 'cv-template',
    });
  } finally {
    delete process.env.RESUME_ENGINE;
  }
});

it('RESUME_ENGINE=template2: the profile tailored, in groups, with a score; the original when nothing was better', async () => {
  process.env.RESUME_ENGINE = 'template2';
  const own = await engine().build({ ...input, jobDescription: null });
  if (own.status !== 'built') throw new Error(own.status);
  const original = { ...own.doc, headline: 'Developer' };
  const doc = {
    ...own.doc,
    headline: 'Full Stack Developer',
    skills: ['Node.js', 'React'],
    skillGroups: [{ name: 'Backend', skills: ['Node.js', 'React'] }],
  };
  const post = {
    title: 'Full Stack Developer',
    skills: [
      { name: 'Node.js', aliases: [], must: true },
      { name: 'Kubernetes', aliases: [], must: true },
    ],
  };
  const write = jest
    .fn()
    .mockResolvedValueOnce({
      kind: 'tailored',
      // an honest bridge names a skill they do not have: it is not scored as theirs
      doc: { ...doc, summary: 'Docker is transferable to Kubernetes.' },
      bridges: ['Docker is transferable to Kubernetes.'],
      original,
      log: [],
      post,
    })
    .mockResolvedValue({
      kind: 'original',
      doc: original,
      original,
      log: [],
      post,
    });
  try {
    const e = engine(
      {},
      jd,
      CV,
      {},
      {
        write,
        originalFile: () => Promise.resolve(Buffer.from('uploaded')),
      },
    );
    // the PDF of this suite is a stand-in: say it read back
    jest
      .spyOn(e, 'render')
      .mockResolvedValue({ pdf: Buffer.from('x'), checks: [], pages: 1 });
    const r = await built(e);
    expect(r.checks).toContainEqual({
      name: 'claims_gate',
      ok: true,
      detail: 'template2',
    });
    expect(r.ats?.missing).toEqual(['Kubernetes']);
    expect(r.doc.headline).toBe('Full Stack Developer');
    const kept = await built(e);
    expect(kept.doc.headline).toBe('Developer');
    expect([r.pdf, kept.pdf].map(String)).toEqual(['x', 'uploaded']);
    expect(kept.strategy.reasons.join(' ')).toContain('Your own wording');
  } finally {
    delete process.env.RESUME_ENGINE;
  }
});
