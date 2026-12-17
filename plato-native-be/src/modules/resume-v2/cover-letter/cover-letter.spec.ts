import { JdAnalysis } from '../jd-analyzer';
import { Fact } from '../truth-extractor';
import { areaOf, factPhrase } from './phrase';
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
  'Acme Fleet, a logistics marketplace (NestJS, Redis): Built about 70% of the NestJS backend across 10 modules: trips, payments and notifications.',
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

  const p1 = `I am applying for ${title} at PwC because your software and product innovation team connects to how I built about 70% of the NestJS backend for Acme Fleet.`;
  const p2 =
    'In my recent project, Acme Fleet, I built about 70% of the NestJS backend across 10 modules: trips, payments and notifications. I set up deployments with GitHub Actions and Docker, cutting deployment time from 2 hours to 10 minutes.';
  const p3 =
    'In an interview, I can walk through how I built the Acme Fleet backend and the deployments, and how I would apply the same approach to Full Stack Developer (Node.js + React) work at PwC, specifically NestJS backends and GitHub Actions deployments.';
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
    expect(r.reasons).toContain('words: 230, max 180');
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

  it("blocks generic mission talk in paragraphs 1 and 3 (the owner's PwC examples)", () => {
    const r = qa(
      [
        `${p1} PwC builds cutting-edge software solutions for the evolving needs of clients.`,
        p2,
        `${p3} I want to contribute to PwC's mission and support your innovation initiatives.`,
      ].join('\n\n'),
    );
    expect(r.reasons).toEqual(
      expect.arrayContaining([
        'generic phrase: "cutting-edge"',
        'generic phrase: "evolving needs"',
        'generic phrase: "mission"',
        'generic phrase: "contribute to"',
      ]),
    );
    expect(
      r.reasons.some((x) => x.startsWith('generic phrase: "support your')),
    ).toBe(true);
  });

  it('blocks paragraphs 1 and 3 off their templates, and a paragraph 3 naming one fact', () => {
    const r = qa(
      [
        `The ${title} role at PwC fits your software and product innovation team.`,
        p2,
        'I would welcome an interview to show how I built a NestJS backend.',
      ].join('\n\n'),
    );
    expect(r.reasons).toEqual(
      expect.arrayContaining([
        `first paragraph does not open "I am applying for ${title}"`,
        expect.stringMatching(/^third paragraph does not follow/),
        `third paragraph does not name fact ${used[1].fact_id}`,
      ]),
    );
    expect(r.reasons).not.toContain(
      `third paragraph does not name fact ${used[0].fact_id}`,
    );
  });

  it('blocks a widened fact: "built Acme Fleet" when the fact is "about 70% of the NestJS backend"', () => {
    const r = qa(
      [
        `I am applying for ${title} at PwC because your software and product innovation team connects to how I built Acme Fleet.`,
        p2,
        p3,
      ].join('\n\n'),
    );
    expect(r.reasons).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^"built Acme Fleet" widens fact/),
        expect.stringMatching(/^"Acme Fleet" without its scope \(about 70%\)/),
      ]),
    );
  });

  it('blocks a paragraph 2 off its template ("For the requirement", reworded facts)', () => {
    const r = qa(
      [
        p1,
        'For the requirement "Node.js," I built about 70% of a NestJS backend across 10 modules. For CI/CD, I set up deployments with GitHub Actions and Docker, cutting deployment time from 2 hours to 10 minutes.',
        p3,
      ].join('\n\n'),
    );
    expect(r.reasons).toEqual(
      expect.arrayContaining([
        'generic phrase: "for the requirement"',
        'second paragraph does not open "In my recent"',
        `second paragraph does not keep fact ${used[0].fact_id} verbatim`,
      ]),
    );
  });

  it('blocks "software solutions" in paragraph 3', () => {
    const r = qa([p1, p2, `${p3} I build software solutions.`].join('\n\n'));
    expect(r.reasons).toContain('third paragraph says "software solutions"');
  });

  it('blocks repetition: fact detail in P1, fact sentences, numbers and the title skills in P3', () => {
    const r = qa(
      [
        `I am applying for ${title} at PwC because your software and product innovation team connects to how I built about 70% of the NestJS backend across 10 modules for Acme Fleet and the deployments.`,
        p2,
        'In an interview, I can walk through how I built the Acme Fleet backend and the deployments, about 70% of the NestJS backend, and how I would apply the same approach to Full Stack Developer (Node.js + React) work at PwC, specifically Node.js and React.',
      ].join('\n\n'),
    );
    expect(r.reasons).toEqual(
      expect.arrayContaining([
        'first paragraph repeats fact detail: 10',
        expect.stringMatching(
          /^first paragraph repeats fact detail: .*modules/,
        ),
        expect.stringMatching(/^first paragraph uses fact 2: .*deployments/),
        'third paragraph repeats numbers: 70',
        'third paragraph repeats the fact: "about 70%"',
        '"specifically" repeats the title\'s skill Node.js',
        '"specifically" repeats the title\'s skill React',
      ]),
    );
  });
});

describe('factPhrase', () => {
  it("keeps a fact's scope and project, never widening it", () => {
    const f = factPhrase(nest.value);
    expect(f.project).toBe('Acme Fleet');
    expect(f.short).toBe(
      'built about 70% of the NestJS backend across 10 modules',
    );
    expect(f.full).toBe(
      'built about 70% of the NestJS backend across 10 modules: trips, payments and notifications',
    );
    expect(f.scope).toEqual(['about 70%']);
    expect(f.ref).toBe('built about 70% of the NestJS backend');
    expect(f.name).toBe('the Acme Fleet backend');
    expect(areaOf(nest.value, 'Node.js', ['Node.js', 'React'])).toBe(
      'NestJS backends',
    );
  });

  it('turns a role opener into a clause and keeps "sole"', () => {
    const f = factPhrase(
      'Sole developer of the 45–50-page Next.js operations dashboard, and of the bilingual marketing site.',
    );
    expect(f.project).toBeNull();
    expect(f.short).toBe(
      'was the sole developer of the 45–50-page Next.js operations dashboard',
    );
    expect(f.full).toBe(
      'was the sole developer of the 45–50-page Next.js operations dashboard, and of the bilingual marketing site',
    );
    expect(f.name).toBe('the operations dashboard'); // P3: no number, no skill
    expect(
      areaOf(
        'Sole developer of the 45–50-page Next.js operations dashboard.',
        'React',
        ['Node.js', 'React'],
      ),
    ).toBe('Next.js dashboards'); // the fact's skill, not the title's React
    expect(
      factPhrase('Reduced latency: cut API time by 25%.').project,
    ).toBeNull();
  });
});

describe('coverLetter signature', () => {
  it('blocks with no name, before any model call', async () => {
    const { coverLetter } = await import('./write');
    const r = await coverLetter(facts, jd([['Node.js'], ['CI/CD']]), null, {
      email: 'a@b.co',
    });
    expect(r.status).toBe('blocked');
    expect(r.status === 'blocked' && r.reasons[0]).toMatch(/no name/);
    expect(r.usage.calls).toBe(0);
  });
});
