import { autoSubmitProviders, enabledMatches, extensionProvider, policyFor, PROVIDER_POLICY } from './provider-policy';
import { isExtensionOwned } from '../apply/engine-guard';

describe('provider policy gate', () => {
  it('the registered platforms are enabled (owner approval 2026-10-17); anything unknown is blocked', () => {
    for (const p of ['greenhouse', 'lever', 'ashby', 'workable', 'linkedin', 'indeed', 'wuzzuf']) expect(policyFor(p)).toBe('FILL_ONLY');
    expect(PROVIDER_POLICY.workable).toBe('FILL_ONLY');
    expect(policyFor('some-new-board')).toBe('BLOCKED'); // unknown = blocked
    expect(enabledMatches().length).toBeGreaterThan(7);
    // auto-submit: the guest-form ATSs and LinkedIn Easy Apply, never Indeed / Wuzzuf
    expect(autoSubmitProviders().sort()).toEqual(['ashby', 'bamboohr', 'generic', 'greenhouse', 'jazzhr', 'lever', 'linkedin', 'personio', 'recruitee', 'smartrecruiters', 'teamtailor', 'workable']);
  });

  it('any site with a web link is applyable: the AI engine walks it (owner, 4 Dec: no domain list)', () => {
    const job = (source: string, url: string, apply_url: string | null = null) => ({ source: source as any, url, apply_url });
    // Built In: the link is the board's listing page; the engine presses its Apply and follows it to the company
    expect(extensionProvider(job('BUILTIN', 'https://builtin.com/job/senior-staff-engineer/12071178'))).toBe('generic');
    // feed boards and a company's own careers page are no exception
    expect(extensionProvider(job('HIMALAYAS', 'https://himalayas.app/companies/x/jobs/y'))).toBe('generic');
    expect(extensionProvider(job('MANUAL', 'https://careers.acme.com/jobs/42'))).toBe('generic');
    expect(policyFor('generic')).toBe('FILL_ONLY');
    // a known ATS keeps its own name, a board login keeps its board
    expect(extensionProvider(job('BUILTIN', 'https://builtin.com/job/1', 'https://jobs.lever.co/acme/abc'))).toBe('lever');
    expect(extensionProvider(job('LINKEDIN', 'https://www.linkedin.com/jobs/view/1', ''))).toBe('linkedin');
    // nothing a browser can open: nothing to apply on
    expect(extensionProvider(job('BUILTIN', 'not a link'))).toBeNull();
    expect(extensionProvider(job('BUILTIN', 'mailto:jobs@acme.com'))).toBeNull();
  });
});

describe('legacy engine guard', () => {
  it('flags extension-owned rows', () => {
    expect(isExtensionOwned({ engine: 'EXTENSION', status: 'FAILED' })).toBe(
      true,
    );
    expect(isExtensionOwned({ engine: null, status: 'EXTENSION_ACTIVE' })).toBe(
      true,
    );
    expect(isExtensionOwned({ engine: null, status: 'FAILED' })).toBe(false);
  });
});
