import { MatchingService } from './matching.service';
import type { JobSeekerSnapshot } from './job-seeker-snapshot';
import { FIT_VERSION } from './fit-score';

const snapshot: JobSeekerSnapshot = {
  skills: ['TypeScript', 'Node.js', 'NestJS', 'React', 'PostgreSQL'],
  roles: ['Backend Developer'],
  preferredIndustries: [],
  preferredLocations: [],
  workSetup: [],
  jobTypes: [],
  experienceKeywords: ['Backend Developer', 'NestJS'],
  yearsExperience: '3-5',
  seniority: 'mid',
  experiences: [
    {
      title: 'Backend Developer',
      technologies: ['NestJS'],
      description: null,
      start: '2022-01-01',
      end: null,
    },
  ],
  willingToRelocate: false,
  visaSponsorshipRequired: true,
  residenceCountry: 'EG',
  workAuthorization: [],
  employmentStatus: null,
  salary: { min: null, currency: null, period: 'MONTHLY' },
};

const job = (id: string, title: string, key_skills: string[]) => ({
  id,
  title,
  company: 'Acme',
  description: `${title}. ${key_skills.join(', ')}`,
  key_skills,
  experience_level: '2-5',
  seniority: null,
  remote_type: 'ONSITE',
  country_codes: ['EG'],
  location: 'Cairo, Egypt',
  remote_locations: [],
  location_requirements: [],
  visa_sponsorship: null,
  salary_min: null,
  salary_max: null,
  salary_currency: null,
  salary_unit: null,
  education: [],
  job_language: 'English',
});

function fakePrisma(
  matches: {
    id: string;
    job_id: string;
    discovery_run_id: string;
    job: ReturnType<typeof job>;
  }[],
) {
  const updates: { id: string; data: Record<string, unknown> }[] = [];
  const prisma = {
    jobSeekerJobMatch: {
      findMany: jest.fn((args: { select?: unknown }) =>
        // refit reads pages ({ select }); rank reads everything ({ include }).
        Promise.resolve(
          args.select ? (updates.length ? [] : matches) : matches,
        ),
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          updates.push({ id: where.id, data });
          return Promise.resolve({});
        },
      ),
    },
    jobSeeker: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          apply_facts: {},
          educations: [],
          languages: [{ language: 'English' }],
        }),
      ),
    },
    discoveryRun: { findMany: jest.fn().mockResolvedValue([]) },
    jobSeekerPreference: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          salary_min: null,
          salary_max: null,
          salary_currency: null,
          salary_period: 'MONTHLY',
        }),
      ),
    },
  };
  return { prisma, updates };
}

describe('MatchingService fit score', () => {
  const rows = [
    {
      id: 'm1',
      job_id: 'j1',
      discovery_run_id: 'r1',
      job: job('j1', 'Territory Manager', ['Sales', 'Negotiation', 'CRM']),
    },
    {
      id: 'm2',
      job_id: 'j2',
      discovery_run_id: 'r1',
      job: job('j2', 'Backend Developer', [
        'Node.js',
        'NestJS',
        'TypeScript',
        'PostgreSQL',
      ]),
    },
    {
      id: 'm3',
      job_id: 'j3',
      discovery_run_id: 'r1',
      job: job('j3', 'Backend Developer (Java)', [
        'Java',
        'Spring Boot',
        'PostgreSQL',
      ]),
    },
  ];

  it('rankMatches stores the fit with BM25 and shortlists by fit', async () => {
    const { prisma, updates } = fakePrisma(rows);
    const svc = new MatchingService(prisma as never);
    const out = await svc.rankMatches('s1', snapshot, 2);
    expect(out).toEqual({ ranked: 3, shortlisted: 2 });
    const by = new Map(updates.map((u) => [u.id, u.data]));
    expect(by.get('m2')!.fit_score as number).toBeGreaterThan(
      by.get('m3')!.fit_score as number,
    );
    expect(by.get('m3')!.fit_score as number).toBeGreaterThan(
      by.get('m1')!.fit_score as number,
    );
    expect(by.get('m1')!.shortlisted).toBe(false);
    expect(by.get('m2')!.fit_reasons).toEqual(
      expect.arrayContaining(['4 of 4 skills']),
    );
    expect(by.get('m2')!.fit_version).toBe(FIT_VERSION);
    expect(typeof by.get('m2')!.match_score).toBe('number');
  });

  it('refitMatches writes only the fit fields', async () => {
    const { prisma, updates } = fakePrisma(rows);
    const svc = new MatchingService(prisma as never);
    expect(await svc.refitMatches('s1', snapshot)).toBe(3);
    for (const u of updates)
      expect(Object.keys(u.data).sort()).toEqual([
        'fit_parts',
        'fit_reasons',
        'fit_score',
        'fit_version',
      ]);
  });
});
