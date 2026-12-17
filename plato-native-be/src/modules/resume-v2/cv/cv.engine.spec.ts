import { JdAnalysis } from '../jd-analyzer';
import { Fact, Job } from '../truth-extractor';
import {
  experienceYears,
  headlineOf,
  planCv,
  qaBullet,
  qaCv,
  renderCv,
  skillGroups,
  sortJobs,
  trimBullet,
  truthContext,
  xyzFits,
  ownerWord,
  opensWithOwnership,
  allBullets,
} from './cv.engine';
import { ContactMissingError, tailorCv } from './cv.tailor';

const NOW = new Date('2026-12-17');
let id = 0;
const fact = (
  type: Fact['type'],
  value: string,
  company: string | null = null,
  date: string | null = null,
): Fact => ({
  fact_id: `f${++id}`,
  type,
  value,
  proof_line: value,
  company,
  date,
});

// A fictional candidate: CV order is not date order (Acme starts after Globex).
const jobs: Job[] = [
  {
    title: 'Full Stack Developer',
    company: 'Globex',
    date: 'Aug 2025 – Present',
  },
  {
    title: 'AI Integration Engineer',
    company: 'Acme',
    date: 'Dec 2025 – Present',
  },
  {
    title: 'Backend Instructor',
    company: 'Initech',
    date: 'Aug 2024 – Aug 2025',
  },
  {
    title: 'Backend Developer Intern',
    company: 'Hooli',
    date: 'Nov 2023 – Mar 2024',
  },
];
const G = ['Globex', 'Aug 2025 – Present'] as const;
const facts: Fact[] = [
  ...[
    'TypeScript',
    'NestJS',
    'PostgreSQL',
    'React',
    'Next.js',
    'Node.js',
    'Docker',
    'GitHub Actions',
    'ElevenLabs',
    'Twilio',
    'SEO',
    'OpenAI API',
  ].map((s) => fact('skill', s)),
  fact(
    'experience',
    'Set up Docker-based CI/CD with GitHub Actions, cutting deployment time from about 2 hours to under 10 minutes.',
    ...G,
  ),
  fact(
    'experience',
    'Built real-time WebSocket notifications supporting 1,000+ concurrent connections.',
    ...G,
  ),
  fact(
    'experience',
    'Built an admin panel in React and Next.js for the support team.',
    ...G,
  ),
  fact('experience', 'Wrote the release notes.', ...G),
  fact(
    'experience',
    'Integrated the OpenAI API into the hiring pipeline.',
    'Acme',
    'Dec 2025 – Present',
  ),
  fact(
    'experience',
    'Designed a 6-month backend curriculum (Node.js, NestJS, SQL/MongoDB, REST, GraphQL, auth, Docker, Socket.IO) and mentored cohorts of 30–36; 4.7/5 satisfaction, over 80% of graduates hired within 3 months.',
    'Initech',
    'Aug 2024 – Aug 2025',
  ),
  fact('education', 'B.Sc. in Computer Science'),
  fact('education', 'Graduation project scored'),
  fact('education', '98/100.'),
];
const jd: JdAnalysis = {
  title:
    'ETIC, Senior Full Stack Developer( Node.js + React), Senior Associate',
  company: 'BigCo',
  role: 'Full Stack Developer',
  must_have: [
    { any_of: ['Python', 'Node.js'], line: 'one of (Python, Node)' },
    { any_of: ['React'], line: 'React' },
    { any_of: ['PostgreSQL'], line: 'Postgresql' },
    { any_of: ['CI/CD'], line: 'CI/CD tools' },
    { any_of: ['Kubernetes'], line: 'Kubernetes & Docker' },
    { any_of: ['Docker'], line: 'Kubernetes & Docker' },
  ],
  nice_to_have: [{ any_of: ['Next.js'], line: 'preferably Next.js' }],
  top_keywords: [
    'Python',
    'Node.js',
    'React',
    'Next.js',
    'PostgreSQL',
    'CI/CD',
    'Kubernetes',
    'Docker',
  ],
  or_groups: [['Python', 'Node.js']],
  company_specific: null,
};
const ctx = truthContext(facts, jobs, jd);

describe('CV engine: headline', () => {
  it('uses the JD title role part when a real job had the role; drops the team code, grade and unheld seniority', () => {
    const h = headlineOf(jd, jobs, ctx, NOW);
    expect(h).toEqual({
      headline: 'Full Stack Developer (Node.js + React)',
      held: true,
      realTitle: 'Full Stack Developer',
    });
  });
  it('never takes a JD title the candidate did not do: falls back to the latest real (non-intern) title', () => {
    const h = headlineOf(
      { ...jd, title: 'Data Scientist', role: 'Data Scientist' },
      jobs,
      ctx,
      NOW,
    );
    expect(h.headline).toBe('AI Integration Engineer');
    expect(h.held).toBe(false);
  });
  it('drops a bracket naming a skill not in Facts', () => {
    expect(
      headlineOf(
        { ...jd, title: 'Full Stack Developer (Python)' },
        jobs,
        ctx,
        NOW,
      ).headline,
    ).toBe('Full Stack Developer');
  });
});

describe('CV engine: years and order', () => {
  it('counts full-time months once, leaves internships out, rounds down', () => {
    expect(experienceYears(jobs, NOW)).toEqual({ years: 2, text: '2+ years' });
  });
  it('omits years under one year', () => {
    expect(
      experienceYears(
        [{ title: 'Developer', company: 'X', date: 'Jan 2026 – Present' }],
        NOW,
      ).text,
    ).toBeNull();
  });
  it('sorts jobs by start date, newest first', () => {
    expect(sortJobs(jobs, NOW).map((j) => j.company)).toEqual([
      'Acme',
      'Globex',
      'Initech',
      'Hooli',
    ]);
  });
});

describe('CV engine: skills', () => {
  it('keeps only skills in both Facts and JD, grouped, with the tool that proves an implied one', () => {
    const groups = skillGroups(facts, ctx);
    expect(groups).toEqual([
      { group: 'Frameworks', items: ['Node.js (NestJS)', 'React', 'Next.js'] },
      {
        group: 'Tools',
        items: ['PostgreSQL', 'GitHub Actions (CI/CD)', 'Docker'],
      },
    ]);
    const all = groups.flatMap((g) => g.items).join(' ');
    for (const no of [
      'ElevenLabs',
      'Twilio',
      'SEO',
      'TypeScript',
      'Kubernetes',
      'Python',
    ])
      expect(all).not.toContain(no);
  });
});

describe('CV engine: bullets', () => {
  it('trims a long fact to 25 words and keeps its results', () => {
    const t = trimBullet(
      facts.find((f) => f.company === 'Initech')!.value,
      ctx,
    );
    expect(t.split(/\s+/).length).toBeLessThanOrEqual(25);
    expect(t).toContain('over 80% of graduates hired within 3 months');
    expect(t).toContain('(Node.js, Docker)');
  });
  it('picks the most JD-relevant facts first, max 4 a job', () => {
    const plan = planCv({ name: 'Sam Doe', facts, jobs, jd, now: NOW });
    const globex = plan.experience.find((e) => e.company === 'Globex')!;
    expect(globex.bullets[0].text).toMatch(/^Set up Docker-based CI\/CD/);
    expect(globex.bullets.length).toBeLessThanOrEqual(4);
    expect(plan.experience.map((e) => e.company)).toEqual([
      'Acme',
      'Globex',
      'Initech',
      'Hooli',
    ]);
  });
});

describe('CV engine: QA', () => {
  const src =
    'Set up Docker-based CI/CD with GitHub Actions, cutting deployment time from about 2 hours to under 10 minutes.';
  it('accepts a faithful rewrite', () => {
    expect(
      qaBullet(
        'Cut deployment time from about 2 hours to under 10 minutes by setting up Docker-based CI/CD with GitHub Actions.',
        src,
        ctx,
      ),
    ).toEqual([]);
  });
  it('blocks an invented number', () => {
    expect(
      qaBullet(
        'Cut deployment time by 95%, from 2 hours to 10 minutes, with Docker-based CI/CD on GitHub Actions.',
        src,
        ctx,
      ).join(),
    ).toMatch(/number not in its fact: 95/);
  });
  it('blocks a skill not in Facts (Kubernetes)', () => {
    expect(
      qaBullet(
        'Cut deployment time from 2 hours to 10 minutes with Docker, Kubernetes and GitHub Actions CI/CD.',
        src,
        ctx,
      ).join(),
    ).toMatch(/skill not in Facts: Kubernetes/);
  });
  it('blocks a dropped result, a banned phrase and an unstated outcome', () => {
    expect(
      qaBullet(
        'Set up Docker-based CI/CD with GitHub Actions.',
        src,
        ctx,
      ).join(),
    ).toMatch(/dropped a number/);
    expect(
      qaBullet(
        'Responsible for Docker CI/CD with GitHub Actions, from 2 hours to 10 minutes.',
        src,
        ctx,
      ).join(),
    ).toMatch(/banned phrase/);
    expect(
      qaBullet(
        'Set up Docker CI/CD with GitHub Actions, from 2 hours to 10 minutes, boosting customer satisfaction and revenue.',
        src,
        ctx,
      ).join(),
    ).toMatch(/adds words/);
  });
  it('blocks the whole CV when it claims Kubernetes or a number not in Facts', () => {
    const plan = planCv({
      name: 'Sam Doe',
      facts,
      jobs,
      jd,
      contact,
      now: NOW,
    });
    const md = renderCv(plan);
    expect(qaCv(md, plan, jobs)).toEqual([]);
    expect(qaCv(md.replace(plan.contact, ''), plan, jobs)).toContain(
      'contact missing',
    );
    const forced = md.replace(
      'Built an admin panel in React and Next.js',
      'Built an admin panel, as measured by React and Next.js',
    );
    expect(qaCv(forced, plan, jobs).join()).toMatch(/as measured by/);
    const bad = md
      .replace('2+ years', '4+ years')
      .replace('- Tools: ', '- Tools: Kubernetes, ');
    const reasons = qaCv(bad, plan, jobs).join(' | ');
    expect(reasons).toMatch(/number not in Facts: 4/);
    expect(reasons).toMatch(/skill not in Facts: Kubernetes/);
  });
});

const contact = {
  email: 'sam@example.com',
  phone: '+1 555 0100',
  linkedin: 'linkedin.com/in/sam-doe',
  city: 'Springfield',
};

describe('CV engine: XYZ only where the fact fits it', () => {
  it('allows XYZ for one action + one measurable result + the means', () => {
    expect(
      xyzFits(
        'Set up Docker-based CI/CD with GitHub Actions and AWS, cutting deployment time from about 2 hours to under 10 minutes.',
      ),
    ).toBe(true);
  });
  it('keeps two results, a scope number or no number as plain bullets', () => {
    expect(
      xyzFits(
        'Kept average AI response latency under 300 ms, raised throughput about 35% with caching and load distribution.',
      ),
    ).toBe(false);
    expect(
      xyzFits(
        'Integrated ElevenLabs streaming over WebSockets for an AI interviewer with 5 voices and accents.',
      ),
    ).toBe(false);
    expect(
      xyzFits(
        'Own the engineering of an AI-assisted hiring startup; led the rebuild of a half-finished Express/React app into three Next.js + NestJS products.',
      ),
    ).toBe(false);
  });
  it('rejects "as measured by" on a plain bullet', () => {
    const src =
      'Kept average AI response latency under 300 ms, raised throughput about 35% with caching and load distribution.';
    expect(
      qaBullet(
        'Kept AI response latency under 300 ms, as measured by a 35% increase in throughput through caching and load distribution.',
        src,
        ctx,
        false,
      ).join(),
    ).toMatch(/as measured by/);
    expect(
      qaBullet(
        'Kept AI response latency under 300 ms and raised throughput about 35% through caching and load distribution.',
        src,
        ctx,
        false,
      ),
    ).toEqual([]);
  });
});

describe('CV engine: contact and sections', () => {
  it('puts the contact line under the name, verbatim', () => {
    const plan = planCv({
      name: 'Sam Doe',
      facts,
      jobs,
      jd,
      contact,
      now: NOW,
    });
    expect(renderCv(plan)).toMatch(
      /^# Sam Doe\n\nSpringfield \| \+1 555 0100 \| sam@example\.com \| linkedin\.com\/in\/sam-doe\n\n/,
    );
  });
  it('blocks with "contact missing" before any model call', async () => {
    const model = jest.fn();
    await expect(
      tailorCv(
        {
          name: 'Sam Doe',
          facts,
          jobs,
          jd,
          contact: { ...contact, phone: null },
          now: NOW,
        },
        model,
      ),
    ).rejects.toThrow(ContactMissingError);
    await expect(
      tailorCv({ name: 'Sam Doe', facts, jobs, jd, now: NOW }, model),
    ).rejects.toThrow(/contact missing: email, phone, linkedin/);
    expect(model).not.toHaveBeenCalled();
  });
  it('renders Education, Languages and Projects from Engine 1, and leaves out a section with no data', () => {
    const withProject = [
      ...facts,
      fact(
        'experience',
        'Built a ledger API in NestJS with PostgreSQL.',
        'Ledger',
        null,
      ),
    ];
    const plan = planCv({
      name: 'Sam Doe',
      facts: withProject,
      jobs,
      jd,
      contact,
      projects: [{ title: 'Ledger', link: 'ledger.example.com' }],
      education: [
        {
          school: 'State University',
          note: 'GPA 3.2/4.0',
          lines: ['B.Sc. in Computer Science'],
        },
        { school: 'Code School', note: null, lines: ['Backend Diploma'] },
      ],
      languages: ['English (native)'],
      now: NOW,
    });
    const md = renderCv(plan);
    expect(md).toContain(
      '## Projects\n\nLedger (ledger.example.com)\n- Built a ledger API in NestJS with PostgreSQL.',
    );
    expect(md).toContain(
      '## Education\n\nState University — GPA 3.2/4.0\n- B.Sc. in Computer Science\n\nCode School\n- Backend Diploma',
    );
    expect(md).toContain('## Languages\n\n- English (native)');
    const bare = renderCv(
      planCv({
        name: 'Sam Doe',
        facts,
        jobs,
        jd,
        contact,
        education: [],
        now: NOW,
      }),
    );
    expect(bare).not.toMatch(/## (Projects|Languages|Education)/);
  });
});

describe('CV engine: end to end with a stub model', () => {
  it('keeps code bullets when the model invents, and the CV passes QA with a 2-line summary', async () => {
    const liar = (bullets: { id: string }[]) =>
      Promise.resolve({
        texts: new Map(
          bullets.map((b) => [b.id, 'Led Kubernetes migration for 40 teams.']),
        ),
        usage: { model: 'stub', calls: 1, input_tokens: 0, output_tokens: 0 },
        errors: [],
      });
    const r = await tailorCv(
      { name: 'Sam Doe', facts, jobs, jd, contact, now: NOW },
      liar,
    );
    expect(r.bullets.every((b) => b.used === 'code')).toBe(true);
    expect(r.markdown).not.toMatch(/Kubernetes|40 teams|measured by/);
    expect(r.markdown).toMatch(
      /^# Sam Doe\n\nSpringfield \| .*\n\nFull Stack Developer \(Node\.js \+ React\)\n/,
    );
    expect(r.markdown).toContain(
      'Full Stack Developer with 2+ years in Node.js and React development.',
    );
    expect(r.match).toMatch(/^Match: \d+ of 8$/);
    expect(r.gaps.map((g) => g.skill)).toEqual(['Kubernetes']);
    expect(r.score.total).toBeGreaterThan(75);
  });
});

describe('CV engine: ownership words ("sole") survive', () => {
  const sole = fact(
    'experience',
    'Sole developer of the 12-page Next.js admin dashboard with real-time events, and of the marketing site managed from it.',
    ...G,
  );
  // Ownership mid-sentence, no strong verb first: this one goes to the model.
  const solo = fact(
    'experience',
    'The 12-page Next.js admin dashboard with real-time events, built solo.',
    ...G,
  );
  const plan2 = (extra: Fact) =>
    planCv({
      name: 'Sam Doe',
      facts: [...facts, extra],
      jobs,
      jd,
      contact,
      now: NOW,
    });
  const bulletOf = (extra: Fact) =>
    allBullets(plan2(extra)).find((b) => b.fact_id === extra.fact_id)!;
  const dropAll = (text: string) => (bullets: { id: string }[]) =>
    Promise.resolve({
      texts: new Map(bullets.map((b) => [b.id, text])),
      usage: { model: 'stub', calls: 1, input_tokens: 0, output_tokens: 0 },
      errors: [] as string[],
    });

  it('marks the ownership word on the planned bullet', () => {
    expect(ownerWord('Built the platform solo: hreflang')).toBe('solo');
    expect(ownerWord('Built the platform')).toBeNull();
    expect(bulletOf(sole).owner).toBe('sole');
    expect(opensWithOwnership(bulletOf(sole).text)).toBe(true);
  });
  it('keeps a fact that opens with "Sole" verbatim and never sends it to the model', async () => {
    const model = jest.fn(
      dropAll(
        'Developed the 12-page Next.js admin dashboard with real-time events.',
      ),
    );
    const r = await tailorCv(
      { name: 'Sam Doe', facts: [...facts, sole], jobs, jd, contact, now: NOW },
      model,
    );
    const sent = model.mock.calls.flatMap((c) => c[0].map((b) => b.id));
    const b = r.bullets.find((x) => x.fact_id === sole.fact_id)!;
    expect(sent).not.toContain(b.id);
    expect(r.markdown).toContain(`- ${sole.value}`);
  });
  it('QA rejects a rewrite that drops it or does not open with it', () => {
    const b = bulletOf(solo);
    expect(
      qaBullet(
        'Developed the 12-page Next.js admin dashboard with real-time events.',
        b.text,
        ctx,
        false,
        b.owner,
      ).join(),
    ).toMatch(/ownership word lost/);
    expect(
      qaBullet(
        'Solely built the 12-page Next.js admin dashboard with real-time events.',
        b.text,
        ctx,
        false,
        b.owner,
      ),
    ).toEqual([]);
  });
  it('whole-CV QA blocks a lost ownership word', () => {
    const plan = plan2(sole);
    const b = allBullets(plan).find((x) => x.fact_id === sole.fact_id)!;
    const rw = new Map([
      [
        b.id,
        'Developed the 12-page Next.js admin dashboard with real-time events.',
      ],
    ]);
    expect(qaCv(renderCv(plan, rw), plan, jobs, rw).join()).toMatch(
      /ownership word lost/,
    );
  });
  it('retries a mid-sentence ownership fact once with the reason, then uses the fixed rewrite', async () => {
    const model = jest.fn(
      (
        bullets: { id: string; fact_id: string }[],
        _w: string[],
        notes?: Map<string, string>,
      ) =>
        Promise.resolve({
          texts: new Map(
            bullets
              .filter((b) => b.fact_id === solo.fact_id)
              .map((b) => [
                b.id,
                notes?.size
                  ? 'Solely built the 12-page Next.js admin dashboard with real-time events.'
                  : 'Developed the 12-page Next.js admin dashboard with real-time events.',
              ]),
          ),
          usage: {
            model: 'stub',
            calls: 1,
            input_tokens: 10,
            output_tokens: 5,
          },
          errors: [] as string[],
        }),
    );
    const r = await tailorCv(
      { name: 'Sam Doe', facts: [...facts, solo], jobs, jd, contact, now: NOW },
      model,
    );
    expect(model).toHaveBeenCalledTimes(2);
    expect(r.bullets.find((x) => x.fact_id === solo.fact_id)).toMatchObject({
      used: 'ai',
      retried: true,
      owner: 'solo',
    });
    expect(r.markdown).toContain(
      '- Solely built the 12-page Next.js admin dashboard',
    );
    expect(r.usage.calls).toBe(2);
  });
  it('falls back to the fact, which keeps the word, when the retry fails too', async () => {
    const r = await tailorCv(
      { name: 'Sam Doe', facts: [...facts, solo], jobs, jd, contact, now: NOW },
      dropAll(
        'Developed the 12-page Next.js admin dashboard with real-time events.',
      ),
    );
    expect(r.markdown).toContain(`- ${solo.value}`);
    expect(r.bullets.find((x) => x.fact_id === solo.fact_id)!.used).toBe(
      'code',
    );
  });
});
