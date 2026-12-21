import type { ResumeProfile } from '../resume/resume.types';
import { skillsIn } from './terms';
import { Fact, FactType, Job, numbersIn, TruthResult } from './truth-extractor';

// The seeker's profile as facts, next to the ones Engine 1 read from their CV. The profile is what they keep up to
// date, so its jobs win when the two disagree; what they added to it later (achievements, projects) joins either way.

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const near = (a: string, b: string) => {
  const [x, y] = [key(a), key(b)];
  return !!x && !!y && (x.includes(y) || y.includes(x));
};
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const month = (d: string) => {
  const [y, m] = d.split('-');
  return m ? `${MONTHS[+m - 1]} ${y}` : y;
};
const dates = (e: { start: string | null; end: string | null }) =>
  e.start ? `${month(e.start)} – ${e.end ? month(e.end) : 'Present'}` : '';
const linesOf = (text: string | null) =>
  (text ?? '')
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])|\s*[•▪●]\s*/)
    .map((l) => l.replace(/^[-*–]\s*/, '').trim())
    .filter((l) => l.length > 3);

export function withProfile(
  cv: TruthResult | null,
  p: ResumeProfile,
  skills: string[], // proven ones, not "learning"
): TruthResult {
  const read = cv?.jobs ?? [];
  const same =
    !!read.length &&
    read.every((j) => p.experiences.some((e) => near(j.company, e.company))) &&
    p.experiences.every((e) => read.some((j) => near(j.company, e.company)));
  const fromCv = same || !p.experiences.length;
  const facts: Fact[] = (cv?.facts ?? []).filter(
    (f) =>
      fromCv ||
      !read.some((j) => j.company === f.company && j.date === f.date) ||
      // A skill proven at a job the profile still has stays proven.
      (f.type === 'skill' &&
        p.experiences.some((e) => near(f.company ?? '', e.company))),
  );
  const said = new Set(facts.map((f) => key(f.value)));
  let n = 0;
  const add = (
    type: FactType,
    value: string,
    proof: string,
    at: { company: string; date: string } | null,
  ) =>
    facts.push({
      fact_id: `p${++n}`,
      type,
      value,
      proof_line: proof,
      company: at?.company ?? null,
      date: at?.date || null,
    });
  const skill = (s: string, proof: string, at: Job | null) => {
    // Its canonical name when known ("Postgres" -> PostgreSQL), else as the seeker wrote it.
    for (const name of skillsIn(s).length ? skillsIn(s) : [s]) {
      if (!key(name) || said.has(key(name))) continue;
      said.add(key(name));
      add('skill', name, proof, at);
    }
  };
  const did = (text: string, at: Job) => {
    if (said.has(key(text))) return;
    said.add(key(text));
    add('experience', text, text, at);
    for (const num of numbersIn(text)) add('number', num, text, at);
    for (const s of skillsIn(text)) skill(s, text, at);
  };

  const jobs: Job[] = fromCv
    ? read
    : p.experiences.map((e) => ({
        title: e.title,
        company: e.company,
        date: dates(e),
      }));
  if (!fromCv)
    p.experiences.forEach((e, i) => {
      linesOf(e.description).forEach((l) => did(l, jobs[i]));
      e.technologies.forEach((t) => skill(t, t, jobs[i]));
    });

  const projects = [...(cv?.projects ?? [])];
  for (const x of p.projects) {
    if (projects.some((y) => near(y.title, x.name))) continue;
    projects.push({ title: x.name, link: x.url });
    const at = { title: x.name, company: x.name, date: '' };
    [...linesOf(x.description), ...linesOf(x.result)].forEach((l) =>
      did(l, at),
    );
    x.technologies.forEach((t) => skill(t, t, at));
  }
  for (const a of p.achievements) {
    const text =
      a.metric && !a.text.includes(a.metric)
        ? `${a.text} (${a.metric})`
        : a.text;
    const job = a.company && jobs.find((j) => near(j.company, a.company!));
    const project =
      a.projectName && projects.find((x) => near(x.title, a.projectName!));
    if (job) did(text, job);
    else if (project)
      did(text, { title: project.title, company: project.title, date: '' });
  }
  skills.forEach((s) => skill(s, s, null));
  // A degree or a certificate shows its field: "BSc Civil Engineering", "CELTA".
  const studied = [
    ...facts.filter((f) => f.type === 'education').map((f) => f.value),
    ...p.educations.map((e) => [e.degree, e.field].filter(Boolean).join(', ')),
    ...p.certifications.map((c) => c.name),
  ];
  for (const line of studied)
    for (const s of skillsIn(line)) skill(s, line, null);

  const education = cv?.education.length
    ? cv.education
    : p.educations.map((e) => ({
        school: e.institution,
        note: null,
        lines: [[e.degree, e.field].filter(Boolean).join(', ')],
      }));
  if (!facts.some((f) => f.type === 'education'))
    for (const e of p.educations) {
      const text = [e.degree, e.field, e.institution]
        .filter(Boolean)
        .join(', ');
      add('education', text, text, null);
    }
  return {
    facts,
    jobs,
    sections: cv?.sections ?? [],
    name: p.fullName || cv?.name || null,
    contact: {
      email: cv?.contact.email ?? (p.email || null),
      phone: cv?.contact.phone ?? (p.phone || null),
      linkedin: cv?.contact.linkedin ?? p.links.linkedin ?? null,
      // The profile's first: a CV's header line can be a job title that reads like a place.
      city: p.location || cv?.contact.city || null,
    },
    projects,
    education,
    languages: cv?.languages.length
      ? cv.languages
      : p.languages.map((l) => l.language),
  };
}

/** What stands as the headline before the first job: "Accounting graduate". */
export const noJobTitle = (p: ResumeProfile) => {
  const e = p.educations[0];
  const field = (e?.field || e?.degree || '')
    .replace(
      /^(bachelor|b\.?sc?|b\.?a|master|m\.?sc?|diploma)\S*\s*(of|in)?\s*/i,
      '',
    )
    .trim();
  return field ? `${field} graduate` : 'Entry-level candidate';
};
