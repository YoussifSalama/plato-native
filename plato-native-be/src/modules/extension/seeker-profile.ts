import type { Candidate } from '../apply/apply.types';
import { INTAKE } from '../apply/intake';
import type { CvJson } from './v3/cv-facts';
import { knownFacts } from './v3/known-facts';

// The seeker's COMPLETE data for the apply model's PROFILE (owner 27 Dec 2026). The model reads a whole form page and
// fills every field of it in one turn, so it needs everything Plato has, in the system prompt (cached): the old
// hand-picked list (profile-summary.ts, 4500 characters) had no date of birth or nationality and the country only inside
// "Location", and the model asked the seeker for them. Here the stored record is written out field by field, so a field
// added to the schema is never left out; only secrets, ids and app-internal fields are skipped (SKIP, below). Pure.

/** The stored record as CandidateService.record() loads it: the JobSeeker row with its user and its profile relations. */
export type SeekerRecord = Record<string, unknown> & {
  user?: Record<string, unknown> | null;
};

// Relations of JobSeeker that hold the seeker's own profile data, with the name each entry gets ("Experience 1: …").
export const RELATIONS: Record<string, string> = {
  preferences: 'Preferences',
  social_links: 'Link',
  experiences: 'Experience',
  educations: 'Education',
  languages: 'Language',
  certifications: 'Certification',
  projects: 'Project',
  achievements: 'Achievement',
  skill_credentials: 'Skill credential',
};
// Never sent: secrets, ids, timestamps of the row itself, and fields only the app uses (settings, drafts, caches). Every
// other field is written out. A field added to a model shows up in PROFILE by itself; add it here only if it is one of these.
const ALWAYS = /(^|_)ids?$|^(created_at|updated_at|deleted_at)$/;
export const SKIP: Record<string, string[]> = {
  user: [
    'password_hash',
    'sessions_valid_after',
    'blocked_at',
    'blocked_reason',
    'password_changed_at',
    'avatar_key',
    'email_verified_at',
    'job_seeker',
  ],
  seeker: [
    'user',
    'avatar_url',
    'onboarding_draft', // a half-typed onboarding; the saved answers are apply_facts
    'extension_settings',
    'current_document_version_id',
    'weekly_goal',
    'apply_facts', // written below with each question (the "Seeker's answer for forms" lines)
    'apply_answers', // the question bank: searched with search_saved_answers, never in the prompt
    ...Object.keys(RELATIONS),
  ],
  preferences: [
    'email_notifications',
    'push_notifications',
    'ai_recommendations',
    'source',
    'auto_apply_consent',
    'job_seeker',
  ],
  entry: ['job_seeker', 'source', 'verification_note'],
};

const words = (k: string) => {
  const t = k.replace(/_/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
};
/** One stored value as text: a date as its day, a list joined, an object as "key: value" pairs; '' = nothing to write. */
export function valueText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date)
    return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return v.replace(/\s+/g, ' ').trim();
  if (Array.isArray(v))
    return v
      .map(valueText)
      .filter(Boolean)
      .join(v.some((x) => x && typeof x === 'object') ? ' | ' : ', ');
  if (typeof v === 'object')
    return Object.entries(v as Record<string, unknown>)
      .filter(([k]) => !ALWAYS.test(k))
      .map(([k, x]) => [k, valueText(x)] as const)
      .filter(([, x]) => x)
      .map(([k, x]) => `${words(k).toLowerCase()}: ${x}`)
      .join('; ');
  return '';
}
const fields = (row: Record<string, unknown>, skip: string[]) =>
  Object.entries(row)
    .filter(([k]) => !ALWAYS.test(k) && !skip.includes(k))
    .map(([k, v]) => [k, valueText(v)] as const)
    .filter(([, v]) => v);

/** Every stored field of the seeker, one line each ("Profile birth date: 1999-03-14", "Experience 2: title: …; company: …"). */
export function storedLines(r: SeekerRecord): string[] {
  const out: string[] = [];
  for (const [k, v] of fields(r.user ?? {}, SKIP.user))
    out.push(`Account ${words(k).toLowerCase()}: ${v}`);
  for (const [k, v] of fields(r, SKIP.seeker))
    out.push(`Profile ${words(k).toLowerCase()}: ${v}`);
  for (const [rel, name] of Object.entries(RELATIONS)) {
    const v = r[rel];
    if (!v) continue;
    if (!Array.isArray(v)) {
      for (const [k, x] of fields(
        v as Record<string, unknown>,
        SKIP.preferences,
      ))
        out.push(`${name} ${words(k).toLowerCase()}: ${x}`);
      continue;
    }
    v.forEach((row: Record<string, unknown>, i) => {
      const text = fields(row, SKIP.entry)
        .map(([k, x]) => `${words(k).toLowerCase()}: ${x}`)
        .join('; ');
      if (text) out.push(`${name} ${i + 1}: ${text}`);
    });
  }
  return out;
}

export const STORED_HEADING =
  '--- Everything else Plato keeps about the seeker, every field as saved ---';
const MAX = 60_000; // a safety stop only (~15k tokens); a real profile is far below it

/**
 * PROFILE for the apply model: first the form-ready lines (name parts, contact, location: the CV's over the account's in
 * `c`), then the facts in the shapes forms ask for (known-facts.ts), every onboarding answer with its question, and
 * then the whole stored record. The answers from earlier forms (the question bank, up to ~1000) are not here: the model
 * searches them with search_saved_answers (answer-bank.ts).
 */
export function seekerProfile(
  c: Candidate,
  record: SeekerRecord | null,
  cv?: CvJson | null,
  today = new Date(),
): string {
  const line = (k: string, v: unknown) => {
    const t = valueText(v);
    return t ? `${k}: ${t}` : null;
  };
  const facts = c.facts ?? {};
  const out = [
    line('Name', c.fullName),
    line('First name', c.firstName),
    line('Middle name', c.middleName),
    line('Last name', c.lastName),
    line('Email', c.email),
    line('Phone', c.phone),
    line('Location', c.location || c.country),
    line('Headline', c.headline),
    line('Years of experience', c.totalYears ?? c.preferences.yearsExperience),
    line(
      'Links',
      Object.entries(c.links)
        .filter(([, v]) => v)
        .map(([k, v]) => `${k} ${v}`),
    ),
    ...knownFacts(c, cv, today).map((f) => line(f.key, f.value)),
    ...INTAKE.map((q) =>
      line(`Seeker's answer for forms: "${q.question}"`, facts[q.key]),
    ),
    ...Object.entries(facts)
      .filter(([k]) => !INTAKE.some((q) => q.key === k))
      .map(([k, v]) => line(`Seeker's answer for forms: "${words(k)}"`, v)),
    ...(record ? [STORED_HEADING, ...storedLines(record)] : []),
  ].filter(Boolean);
  return out.join('\n').slice(0, MAX);
}
