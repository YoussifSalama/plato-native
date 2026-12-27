import { V3SessionService } from './v3-session.service';

// open() puts the seeker's whole stored record into PROFILE (owner 27 Dec): the Raya form's "Country", "Date of Birth
// Day" and "Degree" are there in a form's shape, next to every stored field. Stubs only: no CV (so no model call), no DB.

import { createHash } from 'crypto';
import { CV_JSON_VERSION } from './cv-facts';

async function openWith(doc: unknown = null) {
  process.env.ANTHROPIC_API_KEY ??= 'test';
  const prisma = {
    job: {
      findUniqueOrThrow: jest.fn(() =>
        Promise.resolve({
          title: 'Teller',
          company: 'Raya Holding',
          description: 'Branch teller',
          location: 'Cairo',
          url: 'https://raya.test/job',
          apply_url: null,
        }),
      ),
    },
    jobSeeker: {
      findUnique: jest.fn(() => Promise.resolve({ extension_settings: {} })),
    },
    applyBatch: { findUnique: jest.fn(() => Promise.resolve(null)) },
    jobSeekerDocument: { findFirst: jest.fn(() => Promise.resolve(doc)) },
    formMap: { findUnique: jest.fn(() => Promise.resolve(null)) },
    applySession: {
      deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
    },
  };
  const candidate = {
    fullName: 'Salma Fathy',
    firstName: 'Salma',
    lastName: 'Fathy',
    email: 's@example.com',
    phone: '+201001234567',
    location: 'Cairo, Egypt',
    headline: 'Teller',
    currentCompany: '',
    summary: '',
    skills: [],
    links: {},
    languages: [],
    certifications: [],
    hasResume: false,
    country: 'Egypt',
    totalYears: 3,
    preferences: {
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      salaryPeriod: null,
      availability: null,
      yearsExperience: null,
      willingToRelocate: false,
      visaSponsorshipRequired: false,
      workAuthorization: [],
      autoApplyConsent: true,
    },
    birthDate: '1998-05-04',
    facts: { highest_degree: "Bachelor's", nationality: 'Egypt' },
    experiences: [],
    educations: [
      {
        institution: 'Cairo University',
        degree: 'Bachelor of Commerce',
        field: 'Finance',
        end: '2020-06-01',
      },
    ],
    answerBank: {},
  };
  const record = {
    bio: 'Careful with numbers',
    birth_date: new Date('1998-05-04T00:00:00Z'),
    location: { city: 'Cairo', country: 'Egypt' },
    user: {
      full_name: 'Salma Fathy',
      gender: 'FEMALE',
      password_hash: 'secret-hash',
    },
    preferences: { employment_status: 'Employed' },
  };
  const candidates = {
    load: jest.fn(() => Promise.resolve(candidate)),
    record: jest.fn(() => Promise.resolve(record)),
  };
  const svc = new V3SessionService(
    prisma as never,
    {} as never,
    candidates as never,
  );
  const s = await (
    svc as unknown as {
      open: (...a: unknown[]) => Promise<{
        system: string;
        sources: { profile: { key?: string; value: string }[] };
      }>;
    }
  ).open({ jobSeekerId: 's1', deviceId: 'd1' }, 'i1', 'j1', 'b1');
  return { s };
}

describe('v3 open: the whole seeker in the prompt', () => {
  it('PROFILE holds the derived facts and the stored record; the review and form map read the same lines', async () => {
    const { s } = await openWith();
    for (const line of [
      'Date of birth day: 4',
      'Date of birth month: May (05)',
      'Country of residence: Egypt',
      'Nationality: Egypt (Egyptian)',
      'Phone country code: +20 (Egypt)',
      'Field of study: Finance',
      'Profile bio: Careful with numbers',
      'Account gender: FEMALE',
      'Preferences employment status: Employed',
    ])
      expect(s.system).toContain(line);
    expect(s.system).toMatch(/Highest degree: Bachelor's \(the same level as:/);
    expect(s.system).not.toContain('secret-hash');
    expect(s.sources.profile).toEqual(
      expect.arrayContaining([
        { key: 'Date of birth day', value: '4' },
        { key: 'Country of residence', value: 'Egypt' },
      ]),
    );
  });

  it('the CV goes in as its JSON and, after it, the text it was read from', async () => {
    const text =
      'SALMA FATHY\nBranch teller, Banque Misr, 2020 - now\nHobbies: chess, volunteering at the Red Crescent';
    const json = {
      contact: { full_name: 'SALMA FATHY' },
      experience: [{ title: 'Branch teller', company: 'Banque Misr' }],
    };
    const doc = {
      id: 'd1',
      extracted_text: text,
      apply_json: {
        v: CV_JSON_VERSION,
        json,
        hash: createHash('sha256').update(text).digest('hex'),
      }, // cached: no model call
    };
    const { s } = await openWith(doc);
    const at = (x: string) => s.system.indexOf(x);
    expect(at('CV (JSON)')).toBeGreaterThan(-1);
    expect(at('CV TEXT (the text the JSON was read from')).toBeGreaterThan(
      at('CV (JSON)'),
    );
    expect(s.system).toContain(
      'Hobbies: chess, volunteering at the Red Crescent',
    ); // only the text has it
    expect(at('PROFILE\n')).toBeGreaterThan(at('CV TEXT'));
  });

  it('no CV: neither block', async () => {
    const { s } = await openWith();
    expect(s.system).not.toContain('CV TEXT');
    expect(s.system).not.toContain('CV (JSON)');
  });
});
