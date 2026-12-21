import { planCv, renderCv, scoreCv } from './cv/cv.engine';
import { matchJd } from './match';
import { withTerms } from './terms';
import { extractFacts } from './truth-extractor';

const CV = `Sam Doe
Backend Developer
Springfield, Ohio · Open to remote · sam@example.com · Portfolio · GitHub ·
LinkedIn
Experience
Backend Developer | Acme | Jan 2021 – Present
• Built a billing API in Node.js for 12 modules.
Projects
Harbor (freelance, live) — booking website for small hotels with online payment and a 5-step
price calculator.
Lite Till (freelance)  desktop cash register: sales, returns and daily reports for shops with
barcode scanning.
City Link (graduation project, 98/100  job board for students with message filtering at
94% accuracy.
Education
State University`;

it('a project written as a sentence keeps its name apart, and its wrapped line', () => {
  const t = extractFacts(CV);
  expect(t.projects.map((p) => p.title)).toEqual([
    'Harbor (freelance, live)',
    'Lite Till (freelance)',
    'City Link',
  ]);
  const of = (company: string) =>
    t.facts
      .filter((f) => f.type === 'experience' && f.company === company)
      .map((f) => f.value);
  expect(of('Harbor (freelance, live)')).toEqual([
    'booking website for small hotels with online payment and a 5-step price calculator.',
  ]);
  expect(of('City Link')).toEqual([
    'job board for students with message filtering at 94% accuracy.',
  ]);
});

it('reads the dashes and bullets a PDF font hides', () => {
  const t = extractFacts(
    'Sam Doe\nExperience\nCook | Blue Cafe | Jan 2021 \uE089 Present\n\uF0B7 Served 45\uE08950 guests a night.\nProjects\nLite Till (freelance\uE082 \uE08B desktop cash register with sales, returns and daily reports.',
  );
  expect(t.jobs).toMatchObject([{ title: 'Cook', company: 'Blue Cafe' }]);
  expect(t.facts.map((f) => f.value)).toContain('Served 45–50 guests a night.');
  expect(t.projects.map((p) => p.title)).toEqual(['Lite Till']);
});

it('reads "Title · Company · Full-time"', () => {
  expect(
    extractFacts('Sam\nExperience\nCook · Blue Cafe · Full-time · 2021 – 2023')
      .jobs,
  ).toEqual([{ title: 'Cook', company: 'Blue Cafe', date: '2021 – 2023' }]);
});

it('a short name with a dash, and a sentence with a double space, stay as they were', () => {
  const t = extractFacts(
    'Sam Doe\nProjects\nMargins — Real-Estate Developer Platform\nBuilt the booking  flow with online payment for 40 hotels.',
  );
  expect(t.projects.map((p) => p.title)).toEqual([
    'Margins — Real-Estate Developer Platform',
  ]);
});

const jd = {
  title: 'Recruiter',
  company: 'Acme',
  role: 'Recruiter',
  must_have: [{ any_of: ['LinkedIn'], line: 'Source people on LinkedIn' }],
  nice_to_have: [],
  top_keywords: ['LinkedIn'],
  or_groups: [],
  company_specific: null,
} as unknown as Parameters<typeof matchJd>[0];
const make = (text: string) =>
  withTerms(['LinkedIn'], text, () => {
    const t = extractFacts(text);
    const plan = planCv({
      ...t,
      name: 'Sam Doe',
      jd,
      contact: {
        email: 'sam@example.com',
        phone: '+1 555 0100',
        linkedin: 'linkedin.com/in/sam-doe',
        city: 'Springfield',
      },
      now: new Date('2026-12-21'),
    });
    const md = renderCv(plan);
    return {
      plan,
      city: t.contact.city,
      score: scoreCv(md, plan, jd, matchJd(jd, t.facts, t.jobs)),
    };
  });

it('a LinkedIn link is not a LinkedIn skill; using it at work is', () => {
  const link = make(CV);
  expect(link.city).not.toBe('LinkedIn');
  expect(link.plan.summary.join(' ')).not.toContain('LinkedIn');
  expect(link.score.skills).toBe(0);
  const used = make(
    CV.replace(
      'for 12 modules.',
      'for 12 modules.\n• Hired 9 people through LinkedIn.',
    ),
  );
  expect(used.score.skills).toBe(40);
});
