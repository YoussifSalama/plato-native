import { month, resumeHtml } from './resume-render';
import { ResumeDoc } from './resume.types';

const doc: ResumeDoc = {
  name: 'Youssif Salama',
  headline: 'Backend Engineer',
  contact: ['youssif@example.com', '+20 100 123 4567', 'Cairo, Egypt'],
  nationality: null,
  sections: ['summary', 'skills', 'experience', 'education', 'languages'],
  summary: 'Backend engineer building payment APIs.',
  skills: ['Node.js', 'PostgreSQL'],
  learning: [],
  experiences: [
    {
      title: 'Senior Engineer',
      company: 'Acme',
      start: '2019-03-01',
      end: null,
      bullets: ['Built the payments API.'],
    },
    {
      title: 'Engineer',
      company: 'Globex',
      start: '2016-03',
      end: '2019-02',
      bullets: [],
    },
  ],
  projects: [],
  educations: [
    {
      institution: 'Cairo University',
      degree: 'B.Sc.',
      field: 'Computer Engineering',
      end: '2015',
    },
  ],
  certifications: [],
  languages: [{ language: 'English', proficiency: 'Fluent' }],
  template: 'modern',
  compact: false,
};

describe('resume template: what an ATS can parse', () => {
  const html = resumeHtml(doc);
  it('one column of real text: no tables, images, columns, text boxes, header or footer', () => {
    expect(html).not.toMatch(
      /<(table|img|svg|canvas|header|footer|iframe)\b|column-count|columns:|position:\s*(absolute|fixed)|float:/i,
    );
  });
  it('name and contact are in the body, before the first section', () => {
    const body = html.slice(html.indexOf('<body>'));
    expect(body.indexOf('youssif@example.com')).toBeGreaterThan(
      body.indexOf('Youssif Salama'),
    );
    expect(body.indexOf('youssif@example.com')).toBeLessThan(
      body.indexOf('<h2>'),
    );
    expect(html).toContain(
      'youssif@example.com | +20 100 123 4567 | Cairo, Egypt',
    );
  });
  it('standard headings, standard fonts, plain separators', () => {
    for (const h of [
      'Summary',
      'Skills',
      'Experience',
      'Education',
      'Languages',
    ])
      expect(html).toContain(`<h2>${h}</h2>`);
    expect(html).toMatch(/font:[^;]*(Calibri|Arial)/);
    expect(html).toContain('Node.js, PostgreSQL');
    expect(html).not.toContain('·');
  });
  it('one date format everywhere', () => {
    expect(html).toContain('Mar 2019 – Present');
    expect(html).toContain('Mar 2016 – Feb 2019');
    expect(month('2015')).toBe('2015');
    expect(month(null)).toBe('');
  });
});
