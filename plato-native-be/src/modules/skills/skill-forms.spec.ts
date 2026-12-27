import { formKey, shownKeys, skillParts, stem } from './skill-forms';

const same = (a: string, b: string) => formKey(a) === formKey(b);
const shows = (cv: string, skill: string) =>
  shownKeys(cv).includes(formKey(skill));

describe('skill-forms: one skill however it is written', () => {
  it.each([
    ['ETL tools', 'ETL'],
    ['Solution Designing', 'Solution Design'],
    ['Use case Modelling', 'Use Case Modeling'],
    ['Management of Projects', 'Project Management'],
    ['Strong knowledge of Labor Laws', 'Labor law'],
    ['Vital Signs Monitoring', 'Vital sign monitoring'],
    ['Coding', 'Code'],
    ['Site Supervising', 'Site Supervision'],
    ['Negotiating', 'Negotiation'],
    ['Cash reconciliations', 'Cash Reconciliation'],
  ])('%s = %s', (a, b) => expect(same(a, b)).toBe(true));

  it.each([
    ['Marketing', 'Market'],
    ['Account Management', 'Accounting Management'],
    ['SASS', 'SAS'],
    ['Production Management', 'Product Management'],
    ['SASE', 'SAS'],
    ['SSRS', 'SSR'],
    ['PIP', 'Piping'],
    ['Deep Learning', 'Learning'],
    ['Working Capital', 'Capital'],
    ['Good Manufacturing Practice', 'Manufacturing Practice'],
    ['Knowledge Management', 'Management'],
    ['Software Engineering', 'Engineering Software'],
  ])('%s is not %s', (a, b) => expect(same(a, b)).toBe(false));

  it.each([
    ['Data Governance & Data Quality', ['Data Governance', 'Data Quality']],
    ['Data Migration and Mapping', ['Data Migration', 'Data Mapping']],
    ['Frontend & Backend Development', ['Frontend Development', 'Backend']],
    ['Payroll, Recruitment, and Onboarding', ['Recruitment', 'Onboarding']],
    ['Learning Management Systems (LMS)', ['LMS']],
    ['Egyptian Labor Law', ['Labor Law']],
    ['Food Safety/Hygiene', ['Food Safety', 'Food Hygiene']],
    ['KYC/AML', ['AML']],
  ])('%s shows %j', (cv, list) => {
    for (const s of list)
      expect([s, shows(cv, s) || shows(cv, `${s} Development`)]).toEqual([
        s,
        true,
      ]);
  });

  it('one word of a longer name says too little', () => {
    expect(shows('Data Entry', 'Entry')).toBe(false);
    expect(shows('Data Entry', 'Data')).toBe(false);
  });

  it.each(['CI/CD', 'C++', 'R&D', 'S/4HANA', 'TCP/IP', 'P&L Management'])(
    '%s is one name',
    (s) => expect(skillParts(s)).toHaveLength(1),
  );

  it('stems leave short words and names alone', () => {
    expect(['string', 'aws', 'sales', 'analytics'].map(stem)).toEqual([
      'string',
      'aws',
      'sale',
      'analytics',
    ]);
  });
});
