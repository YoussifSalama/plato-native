import { Prisma } from '@prisma/client';
import type { Candidate } from '../apply/apply.types';
import {
  RELATIONS,
  SKIP,
  STORED_HEADING,
  seekerProfile,
  storedLines,
  type SeekerRecord,
} from './seeker-profile';

// The whole stored record reaches the apply model (owner 27 Dec): a full seeker is built from the schema itself, every
// field holding its own value, and each value must be in PROFILE. A field the builder drops, or a field added to the
// schema that the builder would not write, fails here; secrets and app-internal fields must stay out.

type Field = Prisma.DMMF.Field;
const models = Prisma.dmmf.datamodel.models;
const model = (name: string) => models.find((m) => m.name === name)!;
const ALWAYS = /(^|_)ids?$|^(created_at|updated_at|deleted_at)$/;
const enums = Prisma.dmmf.datamodel.enums;

let n = 0;
/** A value of the field's own type, unique across the fixture, and how PROFILE must write it. */
function valueFor(m: string, f: Field): { stored: unknown; shown: string } {
  n++;
  const text = `v-${m}-${f.name}-${n}`;
  const day = new Date(Date.UTC(1990, 0, 1) + n * 864e5);
  const one = (): { stored: unknown; shown: string } => {
    if (f.kind === 'enum') {
      const v = enums.find((e) => e.name === f.type)!.values[0].name;
      return { stored: v, shown: v };
    }
    switch (f.type) {
      case 'String':
        return { stored: text, shown: text };
      case 'Int':
      case 'Float':
        return { stored: 7000 + n, shown: String(7000 + n) };
      case 'Boolean':
        return { stored: true, shown: 'yes' };
      case 'DateTime':
        return { stored: day, shown: day.toISOString().slice(0, 10) };
      case 'Json':
        return { stored: { note: text }, shown: `note: ${text}` };
      default:
        return { stored: text, shown: text };
    }
  };
  const v = one();
  return f.isList ? { stored: [v.stored], shown: v.shown } : v;
}
const scalars = (name: string) =>
  model(name).fields.filter((f) => f.kind !== 'object');
const words = (k: string) => k.replace(/_/g, ' ').toLowerCase();

/** The full fixture, and every line PROFILE must hold ("<field words>: <value>") with the fields that must not show. */
function fullSeeker() {
  const must: string[] = [];
  const never: string[] = [];
  const row = (name: string, skip: string[]) => {
    const out: Record<string, unknown> = {};
    for (const f of scalars(name)) {
      const v = valueFor(name, f);
      out[f.name] = v.stored;
      if (ALWAYS.test(f.name) || skip.includes(f.name)) {
        if (
          typeof v.stored === 'string' ||
          (typeof v.stored === 'object' && !(v.stored instanceof Date))
        )
          never.push(v.shown);
      } else must.push(`${words(f.name)}: ${v.shown}`);
    }
    return out;
  };
  const seekerModel = model('JobSeeker');
  const record: SeekerRecord = row('JobSeeker', SKIP.seeker);
  record.user = row('User', SKIP.user);
  for (const rel of Object.keys(RELATIONS)) {
    const f = seekerModel.fields.find((x) => x.name === rel)!;
    const one = row(
      f.type,
      rel === 'preferences' ? SKIP.preferences : SKIP.entry,
    );
    record[rel] = f.isList ? [one] : one;
  }
  return { record, must, never };
}

const candidate = (over: Partial<Candidate> = {}): Candidate => ({
  fullName: 'Mona Adel',
  firstName: 'Mona',
  lastName: 'Adel',
  email: 'mona@example.com',
  phone: '+20 100 123 4567',
  location: 'Cairo, Egypt',
  headline: 'Nurse',
  currentCompany: 'Cairo Hospital',
  summary: '',
  skills: [],
  links: {},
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
  languages: [],
  certifications: [],
  hasResume: true,
  country: 'Egypt',
  totalYears: 6,
  facts: {},
  experiences: [],
  educations: [],
  answerBank: {},
  ...over,
});

describe('seekerProfile: every stored field reaches the model', () => {
  it('every JobSeeker relation is either written out or named here as not profile data', () => {
    // App records, not facts the seeker gave about themselves. A new relation must be added to one side.
    const NOT_PROFILE = [
      'user',
      'documents',
      'document_versions',
      'job_matches',
      'job_applications',
      'chat_threads',
      'career_threads',
      'career_resumes',
      'mock_interviews',
      'skill_evidence',
      'resume_settings',
      'discovery_runs',
      'profile_evaluation',
    ];
    const rels = model('JobSeeker')
      .fields.filter((f) => f.kind === 'object')
      .map((f) => f.name);
    expect(
      rels.filter((r) => !(r in RELATIONS) && !NOT_PROFILE.includes(r)),
    ).toEqual([]);
  });

  it('a full seeker: each field with its value, nothing secret or internal', () => {
    const { record, must, never } = fullSeeker();
    const out = seekerProfile(candidate(), record);
    expect(must.length).toBeGreaterThan(80);
    expect(must.filter((l) => !out.includes(l))).toEqual([]);
    expect(never.filter((v) => out.includes(v))).toEqual([]);
    expect(out).toContain(STORED_HEADING);
  });

  it('dropping a field from the builder is caught: the line goes with it', () => {
    const { record, must } = fullSeeker();
    const birth = must.find((l) => l.startsWith('birth date: '))!;
    expect(storedLines(record).some((l) => l.endsWith(birth))).toBe(true);
    const rest = { ...record };
    delete rest.birth_date;
    expect(storedLines(rest).some((l) => l.endsWith(birth))).toBe(false);
  });

  it('no 4500-character cap: a long profile keeps its last fields', () => {
    const long = Array.from({ length: 40 }, (_, i) => ({
      title: `Role ${i}`,
      company: `Company ${i}`,
      description: 'x'.repeat(300),
    }));
    const out = seekerProfile(candidate(), {
      experiences: long,
      birth_date: new Date('1996-07-09T00:00:00Z'),
    });
    expect(out.length).toBeGreaterThan(12_000);
    expect(out).toContain('Experience 40: title: Role 39');
  });

  it('the form-ready lines first, then the derived facts, every onboarding answer and every earlier answer', () => {
    const answerBank = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [`question ${i}`, `answer ${i}`]),
    );
    const out = seekerProfile(
      candidate({
        birthDate: '1996-07-09',
        facts: {
          nationality: 'Egypt',
          highest_degree: "Bachelor's",
          gender: 'Female',
          whatsapp: '+20 111 222 3333',
        },
        answerBank,
      }),
      null,
      null,
      new Date('2026-12-27T12:00:00Z'),
    );
    const lines = out.split('\n');
    expect(lines.slice(0, 4)).toEqual([
      'Name: Mona Adel',
      'First name: Mona',
      'Last name: Adel',
      'Email: mona@example.com',
    ]);
    expect(lines).toEqual(
      expect.arrayContaining([
        'Date of birth day: 9',
        'Date of birth month: July (07)',
        'Date of birth year: 1996',
        'Country of residence: Egypt',
        'City: Cairo',
        'Nationality: Egypt (Egyptian)',
        'Phone country code: +20 (Egypt)',
        'Seeker\'s answer for forms: "What is your nationality?": Egypt',
        'Seeker\'s answer for forms: "Whatsapp": +20 111 222 3333',
        'Answered before: "question 0": answer 0',
        'Answered before: "question 59": answer 59',
      ]),
    );
    expect(lines.find((l) => l.startsWith('Highest degree: '))).toMatch(
      /^Highest degree: Bachelor's \(the same level as: .*BSc.*University degree/,
    );
  });
});
