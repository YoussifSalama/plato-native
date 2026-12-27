/* eslint-disable @typescript-eslint/require-await -- fake fetch */
import { MailAuthError } from './email.types';
import { GmailAdapter } from './gmail.adapter';
import { MailScopeError } from './mail-http';
import { OutlookAdapter } from './outlook.adapter';

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const realFetch = global.fetch;
let calls: string[];
const answer = (fn: (url: string) => [number, unknown]) => {
  calls = [];
  global.fetch = (async (url: string) => {
    calls.push(url);
    const [status, body] = fn(url);
    return { ok: status < 400, status, json: async () => body };
  }) as never;
};
afterEach(() => (global.fetch = realFetch));
const grant = { code: 'c', verifier: 'v', redirectUri: 'https://app/cb' };

describe('mail providers', () => {
  it('Gmail: lists headers newest first and reads the text part with every link', async () => {
    const payload = {
      headers: [
        { name: 'From', value: '"Acme HR" <HR@Acme.com>' },
        { name: 'Subject', value: 'Hi' },
      ],
      parts: [
        {
          mimeType: 'text/plain',
          body: { data: b64('مرحبا https://a.com/1.') },
        },
        {
          mimeType: 'text/html',
          body: { data: b64('<a href="https://a.com/2?x=1&amp;y=2">x</a>') },
        },
      ],
    };
    answer((u) =>
      u.includes('/messages?')
        ? [200, { messages: [{ id: 'a' }, { id: 'b' }] }]
        : [
            200,
            {
              id: u.includes('/a?') ? 'a' : 'b',
              internalDate: u.includes('/a?') ? '1000' : '2000',
              payload,
            },
          ],
    );
    const g = new GmailAdapter();
    const list = await g.headers('t', { after: new Date(5000), max: 10 });
    expect(list.map((h) => h.id)).toEqual(['b', 'a']);
    expect(list[0]).toMatchObject({
      fromName: 'Acme HR',
      fromAddress: 'hr@acme.com',
    });
    expect(decodeURIComponent(calls[0])).toContain('after:5');
    const m = await g.read('t', 'a');
    expect(m.body).toContain('مرحبا');
    expect(m.links).toEqual(['https://a.com/2?x=1&y=2', 'https://a.com/1']);
  });

  it('Outlook: follows Graph pages only and turns HTML into text', async () => {
    const row = {
      id: 'a',
      subject: 'Hi',
      receivedDateTime: '2026-12-01T00:00:00Z',
      from: { emailAddress: { name: 'HR', address: 'HR@acme.com' } },
    };
    answer((u) =>
      u.includes('/messages?')
        ? [200, { value: [row], '@odata.nextLink': 'https://evil.com/next' }]
        : [
            200,
            {
              ...row,
              body: { contentType: 'html', content: '<p>One</p><p>Two</p>' },
            },
          ],
    );
    const o = new OutlookAdapter();
    expect(await o.headers('t', { after: new Date(0), max: 5 })).toHaveLength(
      1,
    );
    expect(calls).toHaveLength(1);
    expect((await o.read('t', 'a')).body).toBe('One\nTwo');
  });

  it('a refused refresh token and an unticked mail permission are told apart', async () => {
    for (const a of [new GmailAdapter(), new OutlookAdapter()]) {
      answer(() => [400, { error: 'invalid_grant' }]);
      await expect(a.refresh('r')).rejects.toBeInstanceOf(MailAuthError);
      answer(() => [
        200,
        { access_token: 'a', refresh_token: 'r', scope: 'openid email' },
      ]);
      await expect(a.exchange(grant)).rejects.toBeInstanceOf(MailScopeError);
    }
    global.fetch = async () => {
      throw new Error('down');
    };
    await expect(new GmailAdapter().revoke('r')).resolves.toBeUndefined();
  });
});
