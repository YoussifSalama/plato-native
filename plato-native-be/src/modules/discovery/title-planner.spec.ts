import {
  cleanTitle,
  fallbackPlan,
  MAX_TITLES,
  mergeTitles,
  TitleEvidence,
} from './title-planner';

const evidence: TitleEvidence = {
  requested: ['Software Engineer'],
  preferenceRoles: ['Full Stack Developer', 'software engineer'],
  skills: ['React', 'NestJS'],
  seniority: 'mid',
  yearsExperience: '3-5',
  experiences: [
    {
      title: 'Senior Backend Developer (Remote)',
      technologies: ['NestJS'],
      description: null,
      start: '2024-01-01',
      end: null,
    },
    {
      title: 'Frontend Developer - Contract',
      technologies: ['React'],
      description: null,
      start: '2023-01-01',
      end: '2023-12-01',
    },
    {
      title: 'Database Administrator',
      technologies: ['PostgreSQL'],
      description: null,
      start: '2022-01-01',
      end: '2022-12-01',
    },
  ],
};

describe('title planner (deterministic parts)', () => {
  it('strips seniority, brackets and trailing qualifiers', () => {
    expect(cleanTitle('Sr. Full-Stack  Developer (Remote)')).toBe(
      'Full-Stack Developer',
    );
    expect(cleanTitle('Lead Backend Engineer | Payments')).toBe(
      'Backend Engineer',
    );
    expect(cleanTitle('Junior React Developer')).toBe('React Developer');
  });

  it('dedupes across spelling and case, requested first, capped', () => {
    const merged = mergeTitles(
      ['Full Stack Developer'],
      ['full-stack developer', 'Fullstack Developer', 'Backend Developer'],
    );
    expect(merged).toEqual(['Full Stack Developer', 'Backend Developer']);
    const many = mergeTitles(
      Array.from({ length: 20 }, (_, i) => `Role Number ${i}`),
    );
    expect(many).toHaveLength(MAX_TITLES);
  });

  it('titles in Arabic are different titles, and "HR" is one', () => {
    expect(mergeTitles(['محاسب', 'سواق', 'HR'])).toEqual([
      'محاسب',
      'سواق',
      'HR',
    ]);
  });

  it('the asked title is searched; other past work is only offered', () => {
    const plan = fallbackPlan(evidence);
    expect(plan.titles).toEqual([
      { title: 'Software Engineer', reason: 'You asked for it' },
    ]);
    expect(plan.others).toEqual([
      { title: 'Full Stack Developer', reason: 'One of your target roles' },
      { title: 'Backend Developer', reason: 'A role you have held' },
      { title: 'Frontend Developer', reason: 'A role you have held' },
      { title: 'Database Administrator', reason: 'A role you have held' },
    ]);
  });

  it('a teacher who names no title is searched as a teacher: the latest job', () => {
    const job = (title: string) => ({
      title,
      technologies: [],
      description: null,
      start: null,
      end: null,
    });
    const plan = fallbackPlan({
      ...evidence,
      requested: [],
      preferenceRoles: [],
      experiences: [job('English Teacher'), job('Call Center Agent')],
    });
    expect(plan.titles.map((p) => p.title)).toEqual(['English Teacher']);
    expect(plan.others.map((p) => p.title)).toEqual(['Call Center Agent']);
  });
});
