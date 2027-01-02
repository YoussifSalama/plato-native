import { checkDraft, Problem } from './check';
import { experiencePhrase, Facts, factsText, monthsIn } from './facts';
import type { Draft, Post } from './prompts';
import type {
  ResumeDoc,
  ResumeProfile,
  ResumeStrategy,
  SectionKey,
} from '../resume/resume.types';
import { isArabic } from './words';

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
  original: ResumeDoc; // the profile as it is, for when the PDF of `doc` does not read back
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
const yearsOf = (facts: Facts, draft: Draft | null, now: Date) => {
  const from = facts.roles.filter((r) => draft?.experience_from.includes(r.id));
  return experiencePhrase(
    from.length ? from : facts.roles,
    now,
    isArabic(factsText(facts)),
  );
};

/** The document: every fact copied from the profile by code, the wording from the draft. No draft: the profile as it is. */
export function buildDoc(
  facts: Facts,
  draft: Draft | null,
  { profile: p, strategy, now }: Owner,
): ResumeDoc {
  const bullets = (id: string, own: { text: string }[]) =>
    (draft
      ? [...draft.roles, ...draft.projects]
          .filter((x) => x.id === id)
          .flatMap((x) => x.bullets)
      : own
    ).map((b) => b.text.trim());
  const phrase = yearsOf(facts, draft, now);
  const groups = draft
    ? draft.skill_groups
        .map((g) => ({ name: g.name, skills: g.skills.map((s) => s.name) }))
        .filter((g) => g.skills.length)
    : [];
  const doc: ResumeDoc = {
    name: p.fullName,
    headline: draft?.headline ?? facts.title,
    contact: [
      p.location,
      p.phone,
      p.email,
      p.links.linkedin,
      p.links.github,
      p.links.portfolio,
    ].filter((x): x is string => !!x),
    nationality: strategy.nationality ? p.nationality : null,
    sections: [],
    summary: (draft?.summary ?? facts.summary)
      .replaceAll('{EXPERIENCE}', phrase ?? 'experience')
      .replace(
        /(experience)\s+of experience|(experience) experience/gi,
        '$1$2',
      ),
    skills: draft ? groups.flatMap((g) => g.skills) : facts.skills,
    skillGroups: groups,
    learning: p.skillEvidence
      .filter((e) => e.level === 'LEARNING')
      .map((e) => e.skill)
      .filter((s) => !facts.skills.includes(s)),
    experiences: facts.roles.map((r) => ({
      title: r.title,
      company: r.company,
      start: r.start,
      end: r.end,
      bullets: bullets(r.id, r.bullets),
    })),
    projects: facts.projects.map((x) => ({
      name: x.name,
      role: x.label,
      url: x.link,
      tools: x.tools,
      bullets: bullets(x.id, x.bullets),
    })),
    educations: p.educations,
    certifications: p.certifications,
    languages: p.languages,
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
    `${s?.slice(0, 7) ?? ''} - ${e?.slice(0, 7) ?? present}`;
  const list = (b: string[]) => b.map((x) => `- ${x}`);
  const parts: Record<SectionKey, string[]> = {
    summary: [d.summary],
    skills: d.skillGroups?.length
      ? d.skillGroups.map((g) => `${g.name}: ${g.skills.join(', ')}`)
      : [d.skills.join(', ')],
    experience: d.experiences.flatMap((e) => [
      `${e.title}, ${e.company} | ${dates(e.start, e.end)}`,
      ...list(e.bullets),
    ]),
    projects: d.projects.flatMap((x) => [
      [x.name, x.role, x.tools?.join(', ')].filter(Boolean).join(' | '),
      ...list(x.bullets),
    ]),
    education: d.educations.map((e) =>
      [e.degree, e.field, e.institution, e.end?.slice(0, 7)]
        .filter(Boolean)
        .join(', '),
    ),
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

const block = (name: string, body: unknown) =>
  `${name}:\n${typeof body === 'string' ? body : JSON.stringify(body)}`;

/**
 * Steps 3 to 7 of the guide: write, check, build, review, compare. Any problem goes back to the writer, 4 tries in all;
 * then the profile as it is. So does an AI call that failed twice.
 */
export async function tailor(
  facts: Facts,
  post: Post,
  owner: Owner,
  ai: Ai,
  coin: () => boolean = () => Math.random() < 0.5,
): Promise<Tailored> {
  const own = buildDoc(facts, null, owner);
  const ownText = docText(own, owner.now);
  const log: string[] = [];
  let problems: Problem[] = [];
  let last: Draft | null = null;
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
          block('FACTS', facts),
          block('JOB', post),
          block(
            'PROBLEMS',
            problems.map((p) => `- ${p.text}`).join('\n') || 'none',
          ),
          block('LAST DRAFT', last ?? 'none'),
        ].join('\n\n'),
      );
      last = draft;
      problems = checkDraft(draft, facts, post).filter(
        (p) => !p.minor || !minorSeen.has(p.code),
      );
      problems.filter((p) => p.minor).forEach((p) => minorSeen.add(p.code));
      if (problems.length) {
        log.push(`${t}: ${codes(problems)}`);
        continue;
      }
      const doc = buildDoc(facts, draft, owner);
      const text = docText(doc, owner.now);
      const review = await ai.review(
        [
          block('ORIGINAL', ownText),
          block('JOB', post),
          block('NEW RESUME', text),
        ].join('\n\n'),
      );
      if (review.problems.length) {
        problems = review.problems.map((p) => ({ code: 'REVIEW', text: p }));
        log.push(`${t}: REVIEW x${problems.length}`);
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
