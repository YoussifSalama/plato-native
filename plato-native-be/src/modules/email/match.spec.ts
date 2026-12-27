import type { MailMessage } from './email.types';
import { couldBeAbout, matchApplication, sentApplication } from './match';

const app = (
  id: string,
  title: string,
  company: string,
  url: string | null,
  day = 1,
) =>
  sentApplication({
    id,
    submitted_at: new Date(Date.UTC(2026, 11, day)),
    created_at: new Date(Date.UTC(2026, 11, day)),
    job: { title, company, company_url: url, org_domain: null },
  });
const mail = (
  fromAddress: string,
  subject: string,
  body = '',
  fromName: string | null = null,
): MailMessage => ({
  id: 'm',
  fromName,
  fromAddress,
  subject,
  body,
  links: [],
  receivedAt: new Date(Date.UTC(2026, 11, 20)),
});
const nurse = app(
  'nurse',
  'Registered Nurse',
  'Cleopatra Hospitals',
  'https://www.cleopatra.com.eg',
);
const acct = app(
  'acct',
  'Accountant',
  'Cleopatra Hospitals',
  'https://www.cleopatra.com.eg',
  5,
);
const nile = app(
  'nile',
  'مهندس موقع',
  'مؤسسة النيل',
  'https://boards.greenhouse.io/nile',
);

describe('which application an email is about', () => {
  it('a board or hiring system is never the company site', () => {
    expect(nile.site).toBeNull();
    expect(nurse.site).toBe('cleopatra.com.eg');
  });

  it('by the company domain, then the title, else the latest sent before it', () => {
    const from = 'hr@careers.cleopatra.com.eg';
    expect(
      matchApplication(mail(from, 'Your application: Registered Nurse'), [
        nurse,
        acct,
      ])?.id,
    ).toBe('nurse');
    expect(
      matchApplication(mail(from, 'Your application'), [nurse, acct])?.id,
    ).toBe('acct');
    const early = {
      ...mail(from, 'Your application'),
      receivedAt: new Date(Date.UTC(2026, 11, 3)),
    };
    expect(matchApplication(early, [nurse, acct])?.id).toBe('nurse');
    expect(matchApplication(early, [acct])).toBeNull();
  });

  it('by the company name through a hiring system, Arabic spelling included', () => {
    expect(
      matchApplication(
        mail(
          'no-reply@greenhouse-mail.io',
          'طلبك للوظيفة',
          'شكرا لتقديمك الى موسسه النيل',
        ),
        [nile, nurse],
      )?.id,
    ).toBe('nile');
    expect(
      matchApplication(
        mail(
          'no-reply@greenhouse-mail.io',
          'Your application',
          'Thanks from Other Co',
        ),
        [nile, nurse],
      ),
    ).toBeNull();
  });

  it('leaves out bills, alerts, boards, codes and strangers', () => {
    const apps = [nurse, app('hr', 'Clerk', 'Target', null)];
    expect(
      matchApplication(
        mail('billing@cleopatra.com.eg', 'Your invoice', 'Amount due'),
        apps,
      ),
    ).toBeNull();
    for (const m of [
      mail('hr@cleopatra.com.eg', 'New jobs for you'),
      mail('hr@cleopatra.com.eg', 'Your verification code'),
      mail('jobs@linkedin.com', 'Your application to Cleopatra Hospitals'),
      mail('someone@gmail.com', 'Lunch?'),
    ])
      expect(couldBeAbout(m, apps)).toEqual([]);
    // a common word as a name needs the job title too
    expect(
      matchApplication(
        mail('x@news.com', 'Target your interview skills'),
        apps,
      ),
    ).toBeNull();
  });

  it('two companies fit equally: not stored', () => {
    const other = app('o', 'Driver', 'Delta Foods', null);
    expect(
      matchApplication(
        mail(
          'a@agency.com',
          'Your application',
          'x',
          'Delta Foods and Cleopatra Hospitals',
        ),
        [nurse, other],
      ),
    ).toBeNull();
  });
});
