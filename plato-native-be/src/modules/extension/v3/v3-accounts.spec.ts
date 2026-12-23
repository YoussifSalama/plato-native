process.env.ANTHROPIC_API_KEY ??= 'test';
import { NEW_PASSWORD, SAVED_PASSWORD, V3SessionService } from './v3-session.service';

// The second lock on job-site accounts (the executor's vault dep is the first): with the seeker's setting off,
// a password placeholder never reaches the browser.
describe('v3: password placeholders follow the seeker setting', () => {
  const svc = new V3SessionService({} as never, {} as never, {} as never) as unknown as { refuse(s: object, name: string, input: object): string };
  const s = (createAccounts: boolean) => ({ hosts: ['jobs.example'], createAccounts });
  it('refused while off, allowed while on; ordinary typing is unaffected', () => {
    expect(svc.refuse(s(false), 'type', { text: NEW_PASSWORD })).toMatch(/off in the seeker's settings/);
    expect(svc.refuse(s(false), 'type', { text: SAVED_PASSWORD })).toMatch(/off/);
    expect(svc.refuse(s(true), 'type', { text: NEW_PASSWORD })).toBe('');
    expect(svc.refuse(s(false), 'type', { text: 'Cairo' })).toBe('');
  });
});

// Risk 9: while a placeholder is open, the server hands out no press on a control named like a send, even one called a step.
describe('v3: nothing named like a send is pressed while a placeholder is open', () => {
  const svc = new V3SessionService({} as never, {} as never, {} as never) as unknown as { refuse(s: object, name: string, input: object): string };
  const refs = { ref_1: 'Submit application', ref_2: 'Next', ref_3: 'Apply now' };
  const s = (open: boolean, page = 'APPLICATION_FORM') => ({ hosts: ['jobs.example'], createAccounts: true, refs, page, asked: [], placeholders: open ? [{ step: 'Questions', label: 'Notice period', value: 'Pending' }] : [] });
  const click = (ref: string) => ({ target: { type: 'ref', ref } });
  it('refuses a send-named press while open; the same press with none open, and a plain Next, go out', () => {
    expect(svc.refuse(s(true), 'left_click', click('ref_1'))).toMatch(/placeholder.*could send/);
    expect(svc.refuse(s(false), 'left_click', click('ref_1'))).toBe('');
    expect(svc.refuse(s(true), 'left_click', click('ref_2'))).toBe('');
  });
  it("the job page's own Apply starts the form: allowed there, refused on the form", () => {
    expect(svc.refuse(s(true, 'JOB_DESCRIPTION'), 'left_click', click('ref_3'))).toBe('');
    expect(svc.refuse(s(true), 'left_click', click('ref_3'))).toMatch(/could send/);
  });
});
