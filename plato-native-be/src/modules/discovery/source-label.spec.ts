import { sourceLabel } from './source-label';

describe('sourceLabel (what a seeker sees as where a job is posted)', () => {
  it('a career-site job from the index shows its hiring system, never the vendor', () => {
    expect(sourceLabel({ source: 'FANTASTIC_JOBS', ats_source: 'workday' })).toBe('Workday');
    expect(sourceLabel({ source: 'FANTASTIC_JOBS', ats_source: 'lever.co' })).toBe('Lever');
    expect(sourceLabel({ source: 'FANTASTIC_JOBS', ats_source: 'in-house' })).toBe('Company site');
    expect(sourceLabel({ source: 'FANTASTIC_JOBS', ats_source: null })).toBe('Company site');
  });
  it('LinkedIn and older rows by name', () => {
    expect(sourceLabel({ source: 'LINKEDIN' })).toBe('LinkedIn');
    expect(sourceLabel({ source: 'GREENHOUSE' })).toBe('Greenhouse');
    expect(sourceLabel({ source: 'MANUAL' })).toBe('Your link');
  });
  it('never says Fantastic', () => {
    for (const ats of ['fantastic', 'unknown-ats', '', 'FANTASTIC_JOBS'])
      expect(sourceLabel({ source: 'FANTASTIC_JOBS', ats_source: ats })).not.toMatch(/fantastic/i);
  });
});
