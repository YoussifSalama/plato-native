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
  const refs = { ref_1: 'Submit application', ref_2: 'Next', ref_3: 'Apply now', ref_4: 'Apply on company site', ref_5: 'I confirm the information is correct', ref_6: 'Done' };
  const roles = { ref_1: 'button', ref_2: 'button', ref_3: 'link', ref_4: 'button', ref_5: 'checkbox', ref_6: 'button' };
  const s = (open: boolean, page = 'APPLICATION_FORM') => ({ hosts: ['jobs.example'], createAccounts: true, refs, roles, page, fields: page === 'APPLICATION_FORM' ? 4 : 0, asked: [], placeholders: open ? [{ step: 'Questions', label: 'Notice period', value: 'Pending' }] : [] });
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

describe('v3: review 3, the server lock spares the way to the form and the form controls', () => {
  const svc = new V3SessionService({} as never, {} as never, {} as never) as unknown as { refuse(s: object, name: string, input: object): string };
  const refs = { ref_4: 'Apply on company site', ref_5: 'I confirm the information is correct', ref_6: 'Done', ref_7: 'Apply' };
  const roles = { ref_4: 'button', ref_5: 'checkbox', ref_6: 'button', ref_7: 'button' };
  const s = (page: string, fields: number) => ({ hosts: ['jobs.example'], createAccounts: true, refs, roles, page, fields, asked: [], placeholders: [{ step: 'Questions', label: 'Notice period', value: 'Pending' }] });
  const click = (ref: string) => ({ target: { type: 'ref', ref } });
  it('R3: off the form (the job page, an unknown page with no fields) the Apply ways are pressed', () => {
    expect(svc.refuse(s('JOB_DESCRIPTION', 0), 'left_click', click('ref_4'))).toBe('');
    expect(svc.refuse(s('UNKNOWN', 0), 'left_click', click('ref_7'))).toBe('');
    expect(svc.refuse(s('UNKNOWN', 3), 'left_click', click('ref_4'))).toMatch(/could send/);
  });
  it('R4: a confirm checkbox and a picker Done are pressed on the form', () => {
    expect(svc.refuse(s('APPLICATION_FORM', 5), 'left_click', click('ref_5'))).toBe('');
    expect(svc.refuse(s('APPLICATION_FORM', 5), 'left_click', click('ref_6'))).toBe('');
  });
});

// Review 4: the server sees names and roles only, so the one-word sends stay refused on the form (a picker's Done is the
// executor's to judge, by its button type).
describe('v3: review 4, the server lock on one-word sends', () => {
  const svc = new V3SessionService({} as never, {} as never, {} as never) as unknown as { refuse(s: object, name: string, input: object): string };
  const names = ['Apply', 'Confirm', 'Save', 'Apply now', 'Apply for this job', 'Submit application', 'Send', 'Done', 'Next'];
  const refs = Object.fromEntries(names.map((n, i) => [`ref_${i}`, n]));
  const roles = Object.fromEntries(names.map((_, i) => [`ref_${i}`, 'button']));
  const s = { hosts: ['jobs.example'], createAccounts: true, refs, roles, page: 'APPLICATION_FORM', fields: 6, asked: [], placeholders: [{ step: 'Apply', label: 'Notice period', value: 'Pending' }] };
  const press = (n: string) => svc.refuse(s, 'left_click', { target: { type: 'ref', ref: `ref_${names.indexOf(n)}` } });
  it('refuses Apply, Apply now, Apply for this job, Submit application and Send on the form; Done and Next go to the executor', () => {
    for (const n of ['Apply', 'Apply now', 'Apply for this job', 'Submit application', 'Send']) expect([n, press(n)]).toEqual([n, expect.stringMatching(/could send/)]);
    for (const n of ['Done', 'Next']) expect([n, press(n)]).toEqual([n, '']);
  });
});
