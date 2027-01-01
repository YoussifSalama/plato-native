import { Logger } from '@nestjs/common';
import { MailService } from './mail.service';

describe('MailService at boot', () => {
  const env = { ...process.env };
  afterEach(() => (process.env = { ...env }));

  it('logs an error when production has no mail settings, and stays quiet in development', () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    delete process.env.SENDGRID_API_KEY;
    process.env.NODE_ENV = 'development';
    new MailService().onModuleInit();
    expect(error).not.toHaveBeenCalled();
    process.env.NODE_ENV = 'production';
    new MailService().onModuleInit();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Mail is OFF'));
  });
});

describe('MailService.send', () => {
  const env = { ...process.env };
  const mail = { to: 'a@b.c', subject: 's', html: '', text: '' };
  class Fast extends MailService {
    protected retryMs = [1, 1];
  }
  const answers = (...codes: number[]) => {
    const spy = jest.spyOn(global, 'fetch');
    for (const c of codes)
      spy.mockResolvedValueOnce(new Response('', { status: c }));
    return spy;
  };
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    Object.assign(process.env, { SENDGRID_API_KEY: 'k', MAIL_FROM: 'x@y.z' });
  });
  afterAll(() => (process.env = env));

  it('tries again when SendGrid is busy, not when it refuses', async () => {
    const busy = answers(503, 202);
    expect(await new Fast().send(mail)).toBe(true);
    expect(busy).toHaveBeenCalledTimes(2);
    busy.mockReset();
    const refused = answers(400);
    expect(await new Fast().send(mail)).toBe(false);
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
