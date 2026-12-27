import {
  findCode,
  findLink,
  isVerification,
  readVerification,
} from './verification-mail';

const page = {
  pageUrl: 'https://acme.wd3.myworkdayjobs.com/en/apply',
  company: 'Acme',
};
const mail = (o: object) => ({
  id: 'm',
  fromName: 'Acme',
  fromAddress: 'acme@myworkday.com',
  subject: 'Verify your candidate account',
  receivedAt: new Date(),
  body: 'Your verification code is 482913',
  links: [] as string[],
  ...o,
});

describe('reading a verification email', () => {
  it.each([
    [
      '',
      'Your verification code is:\n\n482913\n\nIt expires in 10 minutes.',
      '482913',
    ],
    ['739201 is your Acme code', '', '739201'],
    ['', 'رمز التحقق الخاص بك هو ٤٨٢٩١٣', '482913'],
    ['', 'Security code: 482 913', '482913'],
    ['', 'Your OTP is 4821.', '4821'],
    [
      '',
      'Copy and paste this code into the security code field on your application:\n\naB3dE9xZ\n',
      'aB3dE9xZ',
    ],
    [
      '',
      'Your code: © 2026 Acme. Call +20 100 1234567. Fee EGP 5000',
      undefined,
    ],
  ])('code %#', (subject, body, code) => {
    expect(findCode(subject, body)).toBe(code);
  });

  it('a link must be https, on the page site, and confirm something', () => {
    const good = 'https://acme.myworkday.com/activate/abc';
    expect(
      findLink(
        [
          'http://acme.myworkday.com/verify/1',
          'https://evil.com/verify/1',
          'https://acme.myworkday.com/unsubscribe?verify=1',
          'https://acme.myworkday.com/password-reset/confirm',
          good,
        ],
        page.pageUrl,
      ),
    ).toBe(good);
  });

  it('never a password reset or a sign-in alert', () => {
    expect(isVerification('Reset your password', 'Your code is 123456')).toBe(
      false,
    );
    expect(
      isVerification('New sign-in to your account', 'verify it was you'),
    ).toBe(false);
    expect(
      isVerification(
        'Your code',
        'Use this code to reset your password: 123456',
      ),
    ).toBe(false);
    expect(isVerification('إعادة تعيين كلمة المرور', 'رمزك 123456')).toBe(
      false,
    );
  });

  it('only from the page site; a company name on an unknown page is not enough', () => {
    expect(readVerification(mail({}), page)).toEqual({ code: '482913' });
    const google = mail({
      fromName: 'Google',
      fromAddress: 'no-reply@accounts.google.com',
    });
    expect(
      readVerification(google, {
        pageUrl: 'https://jobs-google.example.com',
        company: 'Google',
      }),
    ).toBeNull();
    expect(
      readVerification(
        mail({ subject: 'Hello', body: 'Order 482913 shipped' }),
        page,
      ),
    ).toBeNull();
    const bank = mail({
      fromName: 'Bank',
      fromAddress: 'otp@bank.com',
      links: ['https://www.linkedin.com/company/bank'],
    });
    expect(
      readVerification(bank, {
        pageUrl: 'https://www.linkedin.com/signup',
        company: 'Acme',
      }),
    ).toBeNull();
  });
});
