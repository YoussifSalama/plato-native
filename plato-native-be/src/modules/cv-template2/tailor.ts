import { checkDraft, Problem } from './check';
import {
  experiencePhrase,
  Facts,
  factsText,
  monthsIn,
  projectLine,
} from './facts';
import type { Draft, Post } from './prompts';
import type {
  ResumeDoc,
  ResumeProfile,
  ResumeStrategy,
  SectionKey,
} from '../resume/resume.types';
import { isArabic, plainSkills, withDetails, withoutJoined } from './words';

export const TRIES = 4;

/** The AI calls, given by the service (and by the tests). */
export interface Ai {
  write(prompt: string): Promise<Draft>;
  review(prompt: string): Promise<{ problems: string[] }>;
  compare(prompt: string): Promise<{ choice: 'A' | 'B' | 'tie' }>;
}
export interface Tailored {
  kind: 'tailored' | 'original';
  doc: ResumeDoc;
  original: ResumeDoc; // the facts as they are, for when the PDF of `doc` does not read back
  tries: number;
  bridges?: string[]; // "AWS is transferable to GCP": names a skill they do not have, so never scored as one
  log: string[]; // per try: the problem codes that sent it back
}

type Owner = { profile: ResumeProfile; strategy: ResumeStrategy; now: Date };
// Skills above experience, always. Under 18 months of work, education and projects come before it.
const SENIOR: SectionKey[] = [
  'summary',
  'skills',
  'experience',
  'projects',
  'education',
  'certifications',
  'languages',
];
const JUNIOR: SectionKey[] = [
  'summary',
  'skills',
  'education',
  'projects',
  'experience',
  'certifications',
  'languages',
];

/** The years in the summary, from the roles the draft names (all of them when it names none). */
const yearsOf = (
  facts: Facts,
  draft: Draft | null,
  now: Date,
  asked: number | null,
) => {
  const from = facts.roles.filter((r) => draft?.experience_from.includes(r.id));
  return experiencePhrase(
    from.length ? from : facts.roles,
    now,
    isArabic(factsText(facts)),
    asked,
  );
};

/** "Full Stack Developer (Node.js + React) with ...": the brackets are in the title above, not said again. */
const plainOpening = (s: string) => {
  const at = s.indexOf('{EXPERIENCE}');
  return at < 0 ? s : s.slice(0, at).replace(/\s*\([^)]*\)/g, '') + s.slice(at);
};

// "AI Integration Engineer (Part-time)"; Remote with no city is where the job was.
const titled = (title: string, labels: string[]) => {
  const more = labels.filter(
    (l) =>
      l.trim() &&
      !/^(on-?site|hybrid)$/i.test(l.trim()) && // where they sat, not what the job was
      !title.toLowerCase().includes(l.toLowerCase()),
  );
  return more.length ? `${title} (${more.join(', ')})` : title;
};
const isRemote = (l: string) => /^remote(ly)?$/i.test(l.trim());

/** The document: every fact copied by code, the wording from the draft. No draft: the facts as they are. */
export function buildDoc(
  facts: Facts,
  draft: Draft | null,
  { profile: p, strategy, now }: Owner,
  asked: number | null = null, // the years the post asks for
): ResumeDoc {
  const bullets = (id: string, own: { text: string }[]) =>
    (draft
      ? [...draft.roles, ...draft.projects]
          .filter((x) => x.id === id)
          .flatMap((x) => x.bullets)
      : own
    ).map((b) => b.text.trim());
  const phrase = yearsOf(facts, draft, now, asked);
  const whole = withDetails(
    draft
      ? draft.skill_groups.map((g) => ({
          name: g.name,
          skills: g.skills.map((s) => s.name),
        }))
      : [{ name: '', skills: facts.skills }],
    facts.skills,
  );
  const listed = plainSkills(
    whole,
    facts.roles.flatMap((r) => r.bullets.map((b) => b.text)).join('\n'),
  );
  const printed = new Set(withoutJoined(listed.flatMap((g) => g.skills)));
  const groups = draft
    ? listed
        .map((g) => ({ ...g, skills: g.skills.filter((s) => printed.has(s)) }))
        .filter((g) => g.skills.length)
    : [];
  const doc: ResumeDoc = {
    name: facts.contact.name,
    headline: draft?.headline ?? facts.title,
    contact: [
      facts.contact.location,
      ...facts.contact.phones,
      facts.contact.email,
      ...facts.contact.links,
      ...facts.contact.extra,
    ].filter(Boolean),
    nationality: strategy.nationality ? p.nationality : null,
    sections: [],
    summary: (draft ? plainOpening(draft.summary) : facts.summary)
      .replaceAll('{EXPERIENCE}', phrase ?? 'experience')
      .replace(
        /(experience)\s+of experience|(experience) experience/gi,
        '$1$2',
      ),
    skills: draft ? groups.flatMap((g) => g.skills) : [...printed],
    skillGroups: groups,
    learning: p.skillEvidence
      .filter((e) => e.level === 'LEARNING')
      .map((e) => e.skill)
      .filter((s) => !facts.skills.includes(s)),
    // two titles with one list of work: the work is under the earlier one
    experiences: facts.roles.flatMap((r) =>
      r.titles.map((t, i) => {
        const location =
          r.location || (t.labels.some(isRemote) ? 'Remote' : null);
        return {
          title: titled(
            t.title,
            t.labels.filter((l) => !(isRemote(l) && /remote/i.test(location!))),
          ),
          company: r.company,
          location,
          start: t.start,
          end: t.end,
          bullets: i === r.titles.length - 1 ? bullets(r.id, r.bullets) : [],
        };
      }),
    ),
    projects: facts.projects.map((x) => ({
      name: projectLine(x.name, x.label).name,
      role: projectLine(x.name, x.label).label,
      url: x.link,
      tools: x.tools,
      bullets: bullets(x.id, x.bullets),
    })),
    educations: facts.education.map((e) => ({
      institution: e.school,
      degree: e.degree,
      field: null,
      end: e.date || null,
      location: e.location || null,
      details: e.details,
    })),
    certifications: facts.certifications.map((name) => ({
      name,
      issuer: null,
    })),
    languages: facts.languages.map((l) => ({
      language: l.name,
      proficiency: l.level || null,
    })),
    template: strategy.template,
    compact: false,
    rtl: isArabic(factsText(facts)),
  };
  const filled: Record<SectionKey, boolean> = {
    summary: !!doc.summary,
    skills: doc.skills.length + doc.learning.length > 0,
    experience: doc.experiences.length > 0,
    projects: doc.projects.length > 0,
    education: doc.educations.length > 0,
    certifications: doc.certifications.length > 0,
    languages: doc.languages.length > 0,
  };
  doc.sections = (monthsIn(facts.roles, now) < 18 ? JUNIOR : SENIOR).filter(
    (s) => filled[s],
  );
  return doc;
}

/** The resume as plain text, for the review and the comparison. No name or contact: neither judge needs them. */
export const docText = (d: ResumeDoc, now?: Date) => {
  // the judges cannot tell how long a current job has lasted without today's month
  const present = now
    ? `Present (${now.toISOString().slice(0, 7)})`
    : 'Present';
  const dates = (s: string | null, e: string | null) =>
    [s?.slice(0, 7), e === null ? s && present : e.slice(0, 7)]
      .filter(Boolean)
      .join(' - ');
  const list = (b: string[]) => b.map((x) => `- ${x}`);
  const parts: Record<SectionKey, string[]> = {
    summary: [d.summary],
    skills: d.skillGroups?.length
      ? d.skillGroups.map((g) => `${g.name}: ${g.skills.join(', ')}`)
      : [d.skills.join(', ')],
    experience: d.experiences.flatMap((e) => [
      `${[e.title, e.company, e.location].filter(Boolean).join(', ')} | ${dates(e.start, e.end)}`,
      ...list(e.bullets),
    ]),
    projects: d.projects.flatMap((x) => [
      [x.name, x.role, x.tools?.join(', ')].filter(Boolean).join(' | '),
      ...list(x.bullets),
    ]),
    education: d.educations.flatMap((e) => [
      [e.degree, e.field, e.institution, e.location, e.end?.slice(0, 7)]
        .filter(Boolean)
        .join(', '),
      ...list(e.details ?? []),
    ]),
    certifications: d.certifications.map((c) =>
      [c.name, c.issuer].filter(Boolean).join(', '),
    ),
    languages: d.languages.map(
      (l) => `${l.language}${l.proficiency ? ` (${l.proficiency})` : ''}`,
    ),
  };
  return [
    d.headline,
    ...d.sections.flatMap((s) => ['', s.toUpperCase(), ...parts[s]]),
  ].join('\n');
};

/** The writer counted the years itself in the one place the code fills: the code's count goes there, no try is spent on it. */
const withToken = (s: string) =>
  s.includes('{EXPERIENCE}')
    ? s
    : s.replace(
        /\b(?:over |more than )?\d+\+? years(?:['’]| of)? experience\b|\bexperience since \d{4}\b/i,
        '{EXPERIENCE}',
      );

const block = (name: string, body: unknown) =>
  `${name}:\n${typeof body === 'string' ? body : JSON.stringify(body)}`;

/**
 * Steps 3 to 7 of the guide: write, check, build, review, compare. Any problem goes back to the writer, 4 tries in all;
 * then the original. So does an AI call that failed twice.
 */
export async function tailor(
  facts: Facts,
  post: Post,
  owner: Owner,
  ai: Ai,
  coin: () => boolean = () => Math.random() < 0.5,
): Promise<Tailored> {
  const own = buildDoc(facts, null, owner);
  // a job's tools are not printed under it, but the review must see they are its own
  const ownText = docText(own, owner.now);
  const ownWithTools = [
    ownText,
    ...facts.roles
      .filter((r) => r.tools.length)
      .map((r) => `Tools used at ${r.company}: ${r.tools.join(', ')}`),
  ].join('\n');
  const log: string[] = [];
  let problems: Problem[] = [];
  let last: Draft | null = null;
  let minor: Problem[] = [];
  const minorSeen = new Set<string>();
  const original = (tries: number): Tailored => ({
    kind: 'original',
    doc: own,
    original: own,
    tries,
    log,
  });

  for (let t = 1; t <= TRIES; t++) {
    try {
      const draft: Draft = await ai.write(
        [
          // code copies the name and contact details: the writer never sees them
          block('FACTS', { ...facts, contact: undefined }),
          block('JOB', post),
          block(
            'PROBLEMS',
            problems.map((p) => `- ${p.text}`).join('\n') || 'none',
          ),
          block('LAST DRAFT', last ?? 'none'),
        ].join('\n\n'),
      );
      draft.summary = withToken(draft.summary);
      last = draft;
      problems = checkDraft(draft, facts, post, owner.now);
      // a minor problem alone goes back once; beside another one it is always named, so a later draft does not lose it
      minor = problems.filter((p) => p.minor);
      if (
        minor.length === problems.length &&
        (t === TRIES || minor.every((p) => minorSeen.has(p.code))) // never the original over a minor one
      )
        problems = [];
      minor.forEach((p) => minorSeen.add(p.code));
      if (problems.length) {
        log.push(`${t}: ${codes(problems)}`);
        continue;
      }
      const doc = buildDoc(facts, draft, owner, post.min_years);
      const text = docText(doc, owner.now);
      const review = await ai.review(
        [
          block('ORIGINAL', ownWithTools),
          block('JOB', post),
          block('NEW RESUME', text),
        ].join('\n\n'),
      );
      if (review.problems.length) {
        log.push(`${t}: REVIEW x${review.problems.length}`);
        problems = [
          ...review.problems.map((p) => ({ code: 'REVIEW', text: p })),
          ...minor,
        ];
        continue;
      }
      const first = coin();
      const judged = await ai.compare(
        [
          block('JOB', post),
          block('A', first ? text : ownText),
          block('B', first ? ownText : text),
        ].join('\n\n'),
      );
      if (judged.choice === (first ? 'A' : 'B'))
        return {
          kind: 'tailored',
          doc,
          original: own,
          tries: t,
          bridges: draft.bridges.map((b) => b.text),
          log,
        };
      problems = [
        {
          code: 'NOT_BETTER',
          text: 'The recruiter did not pick this resume over the original. Make the proof for the core needs quicker to see.',
        },
      ];
      log.push(`${t}: NOT_BETTER (${judged.choice})`);
    } catch (e) {
      log.push(`${t}: AI_FAILED (${(e as Error).message})`);
      return original(t);
    }
  }
  return original(TRIES);
}
const codes = (list: Problem[]) =>
  [...new Set(list.map((p) => p.code))].join(',');
