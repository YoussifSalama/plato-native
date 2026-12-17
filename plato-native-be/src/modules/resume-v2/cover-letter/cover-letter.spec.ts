import { JdAnalysis } from '../jd-analyzer';
import { Fact } from '../truth-extractor';
import { pickFacts } from './pick';
import { cleanTitle, qaLetter } from './qa';

// Pure code parts of the Cover Letter Engine: fact picking (OR groups, implied skills) and QA.
// Small inline fixtures, shaped like the PwC case: Node/React/NestJS, GitHub Actions, no Python, no Kubernetes.

let n = 0;
const fact = (
  type: Fact['type'],
  value: string,
  company: string | null = 'Acme',
): Fact => ({
  fact_id: `t${++n}`,
  type,
  value,
  proof_line: value,
  company,
  date: 'Aug 2025 – Present',
});
const skills = [
  'Node.js',
  'NestJS',
  'React',
  'Next.js',
  'GitHub Actions',
  'Docker',
  'PostgreSQL',
].map((s) => fact('skill', s, null));
const nest = fact(
  'experience',
  'Built about 70% of the NestJS backend across 10 modules: trips, payments and notifications.',
);
const course = fact(
  'experience',
  'Taught a Node.js course to backend students.',
);
const deploy = fact(
  'experience',
  'Set up deployments with GitHub Actions and Docker, cutting deployment time from 2 hours to 10 minutes.',
);
const dash = fact(
  'experience',
  'Sole developer of the 45–50-page Next.js operations dashboard.',
);
const rebuild = fact(
  'experience',
  'Rebuilt a half-finished React app into Next.js products.',
);
const facts = [...skills, course, nest, deploy, dash, rebuild];

const req = (...any_of: string[]) => ({ any_of, line: any_of.join(' or ') });
const jd = (must: string[][], or_groups: string[][] = []): JdAnalysis => ({
  title: 'ETIC, Full Stack Developer( Node.js + React), Senior Associate',
  company: 'PwC',
  role: 'Full Stack Developer',
  must_have: must.map((m) => req(...m)),
  nice_to_have: [],
  top_keywords: must.flat(),
  or_groups,
  company_specific:
    'At PwC, our people in software and product innovation focus on developing cutting-edge software solutions.',
});

describe('pickFacts', () => {
  it('meets "Python OR Node" with Node, skips the Kubernetes gap, meets CI/CD through GitHub Actions', () => {
    const picked = pickFacts(
      facts,
      jd(
        [['Python', 'Node.js'], ['Kubernetes'], ['CI/CD']],
        [['Python', 'Node.js']],
      ),
    );
    expect(picked.map((p) => [p.fact_id, p.requirement])).toEqual([
      [nest.fact_id, 'Node.js'], // NestJS implies Node.js; the bullet with a number beats the one naming Node.js
      [deploy.fact_id, 'CI/CD'], // GitHub Actions implies CI/CD
    ]);
    expect(picked.some((p) => /Python|Kubernetes/.test(p.requirement))).toBe(
      false,
    );
  });

  it('meets React through a Next.js bullet and never uses one fact twice', () => {
    const picked = pickFacts(facts, jd([['React'], ['Next.js']]));
    // React: the dashboard bullet (a number) beats the rebuild bullet; Next.js: the dashboard is taken.
    expect(picked.map((p) => p.fact_id)).toEqual([
      dash.fact_id,
      rebuild.fact_id,
    ]);
  });

  it('returns fewer than 2 when the CV proves fewer requirements', () => {
    expect(
      pickFacts(facts, jd([['Python'], ['Kubernetes'], ['Docker']])),
    ).toHaveLength(1);
  });
});

describe('qaLetter', () => {
  const j = jd([['Python', 'Node.js'], ['CI/CD']], [['Python', 'Node.js']]);
  const used = pickFacts(facts, j);
  const title = cleanTitle(j.title);
  const qa = (letter: string) =>
    qaLetter({
      letter,
      title,
      company: 'PwC',
      company_specific: j.company_specific,
      used,
      facts,
    });

  const p1 = `The ${title} role at PwC stands out because your software and product innovation teams build cutting-edge solutions, the kind of production work I do every day.`;
  const p2 =
    'For the Node.js requirement, I built about 70% of a NestJS backend across 10 modules covering trips, payments and notifications. For CI/CD, I set up deployments with GitHub Actions and Docker, cutting deployment time from 2 hours to 10 minutes.';
  const p3 =
    'I would welcome an interview to show how I can bring the same backend ownership and delivery speed to your team.';
  const good = [p1, p2, p3].join('\n\n');

  it('passes a letter built only from the facts', () => {
    const r = qa(good);
    expect(r.reasons).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.paragraphs).toBe(3);
  });

  it('blocks the old bad output: Kubernetes, "four years", consulting skills', () => {
    const bad = [
      `${p1} I have more than four years of experience and strong consulting skills.`,
      `${p2} I am well-versed in Kubernetes and Python.`,
      p3,
    ].join('\n\n');
    const r = qa(bad);
    expect(r.passed).toBe(false);
    const all = r.reasons.join(' | ');
    expect(all).toContain('skills not in facts: Kubernetes, Python');
    expect(all).toContain('years claim not in facts: "four years"');
    expect(all).toContain('numbers not in facts: 4');
    expect(all).toContain('claim not in facts: "consult"');
    expect(all).toContain('claim not in facts: "well-versed"');
  });

  it('blocks 4 paragraphs', () => {
    const r = qa([p1, p2, p3, 'Thank you for your time.'].join('\n\n'));
    expect(r.passed).toBe(false);
    expect(r.reasons).toContain('paragraphs: 4, must be 3');
  });

  it('blocks 230 words', () => {
    const words = good.split(/\s+/).length;
    const long = `${good} ${Array(230 - words)
      .fill('team')
      .join(' ')}`;
    const r = qa(long);
    expect(r.word_count).toBe(230);
    expect(r.reasons).toContain('words: 230, max 220');
  });

  it('blocks banned phrases, placeholders, "I am writing", and numbers not in the facts', () => {
    const r = qa(
      [
        `I am writing to express interest in the ${title} role at PwC and its software innovation, as a team player.`,
        `${p2} This raised revenue by 95% at [Company].`,
        p3,
      ].join('\n\n'),
    );
    expect(r.reasons).toEqual(
      expect.arrayContaining([
        'banned phrase: "team player"',
        'banned phrase: "i am writing to express"',
        'first sentence starts with "I am writing"',
        'placeholder: "[Company]"',
        'numbers not in facts: 95',
      ]),
    );
  });
});
