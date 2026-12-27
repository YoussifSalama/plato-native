import { describe, expect, it } from 'vitest';
import type { BrowserCall, TurnRequest, TurnResponse } from '../src/v3/contract';
import type { PageState } from '../src/dom/page-state';
import { ApiError, createApi } from '../src/core/api';
import { hide, sameSite, secretsOf, WAITING_LINE, type EmailCode } from '../src/v3/email-step';
import { CAPTCHA_WHY, CONNECT_EMAIL, runV3, SITE_WHY } from '../src/v3/run';

const page = (href: string, kind: PageState['kind'] = 'APPLICATION_FORM'): PageState => ({ href, formPresent: true, captcha: false, captchaSolved: false, closed: false, confirmed: null, kind, fields: 4, sig: `${kind}\n${href}` });
const FORM = page('https://jobs.acme.com/apply');
const VERIFY = page('https://jobs.acme.com/verify', 'EMAIL_VERIFICATION');
const NEXT = page('https://jobs.acme.com/apply/2');
const CODE = '493817';
const TOKEN = 'tok-9f8e7d6c5b4a39281706';
const LINK = `https://login.acme.com/confirm?token=${TOKEN}`;
const found = (code = CODE): EmailCode => ({ status: 'found', code });
const waiting: EmailCode = { status: 'waiting' };
const press = (): BrowserCall => ({ call_id: 'c', name: 'left_click', input: { target: { type: 'ref', ref: 'ref_1' } } });
type Step = { calls: BrowserCall[] } | { outcome: Extract<TurnResponse, { outcome: unknown }>['outcome'] };
const END: Step = { outcome: { kind: 'blocked', reason: 'end' } };
const CARD = { kind: 'needs-user', stop: 'site', resume: 'continue', reason: 'email-verification', why: SITE_WHY.EMAIL_VERIFICATION };

function harness(o: { pages: PageState[]; script?: Step[]; mail?: (EmailCode | Error)[]; takes?: boolean; createAccounts?: boolean; autoSubmit?: boolean }) {
  const pages = [...o.pages], script = [...(o.script ?? [])], mail = [...(o.mail ?? [])];
  const reqs: TurnRequest[] = [], opened: string[] = [], entered: string[] = [], log: string[] = [], sleeps: number[] = [];
  const asked: { url: string; since: string }[] = [];
  let last = pages[0]!;
  const run = (first?: TurnRequest) =>
    runV3({
      turn: async (req) => {
        reqs.push(req);
        const s = script.shift();
        if (!s) throw new Error('script exhausted');
        return { version: 1, turn: reqs.length, ...('calls' in s ? { submit_allowed: false } : {}), ...s } as TurnResponse;
      },
      exec: async (c) => {
        if (c.name === 'navigate') opened.push(String(c.input.url));
        return { call_id: c.call_id, ok: true, text: 'done' };
      },
      pageText: async () => '',
      page: async () => (last = pages.shift() ?? last),
      createAccounts: o.createAccounts ?? true,
      emailCode: async (url, since) => {
        asked.push({ url, since });
        const r = mail.shift() ?? waiting;
        if (r instanceof Error) throw r;
        return r;
      },
      enterCode: async (c) => (entered.push(c), o.takes ?? true),
      arm: async () => undefined,
      autoSubmit: o.autoSubmit ?? false,
      jot: (l) => log.push(l),
      sleep: async (ms) => void sleeps.push(ms),
    }, first);
  return { run, reqs, opened, entered, log, sleeps, asked };
}

describe('runV3: the emailed code, from the connected mailbox', () => {
  it('a code: put in, and the run goes on with the new page; the code is in no request, log line or stop', async () => {
    const h = harness({ pages: [FORM, VERIFY, NEXT], script: [{ calls: [press()] }, END], mail: [waiting, found()] });
    const r = await h.run();
    expect(r).toMatchObject({ stop: 'blocked', why: 'end' });
    expect(h.entered).toEqual([CODE]);
    expect(h.sleeps).toEqual([5000]);
    expect(h.reqs[1]).toMatchObject({ event: 'results', results: [{ call_id: 'c', ok: true }], page: { url: NEXT.href } });
    expect(h.log).toContain(WAITING_LINE);
    expect(JSON.stringify([r, h.reqs, h.log])).not.toContain(CODE);
    const back = Date.now() - Date.parse(h.asked[0]!.since);
    expect(back).toBeGreaterThanOrEqual(120_000);
    expect(back).toBeLessThan(130_000);
  });
  it('the page is the first one of the run: the same', async () => {
    const h = harness({ pages: [VERIFY, NEXT], script: [END], mail: [found()] });
    await h.run();
    expect(h.reqs).toEqual([{ event: 'start', page: { kind: 'APPLICATION_FORM', url: NEXT.href, fields: 4 } }]);
  });
  it('the brain says it (the structure did not): the conversation continues', async () => {
    const h = harness({ pages: [FORM, NEXT], script: [{ outcome: { kind: 'site', page: 'EMAIL_VERIFICATION', reason: 'a code was sent' } }, END], mail: [found()] });
    await h.run();
    expect(h.reqs[1]).toEqual({ event: 'continue', page: { kind: 'APPLICATION_FORM', url: NEXT.href, fields: 4 } });
  });
  it('a link: opened in the tab; a page that only says "confirmed" leads back to the application; its token is kept nowhere', async () => {
    const done = page(LINK, 'UNKNOWN');
    const h = harness({ pages: [FORM, VERIFY, done, NEXT], script: [{ calls: [press()] }, END], mail: [{ status: 'found', link: LINK }] });
    const r = await h.run();
    expect(h.opened).toEqual([LINK, FORM.href]);
    expect(r).toMatchObject({ stop: 'blocked' });
    expect(JSON.stringify([r, h.reqs, h.log])).not.toContain(TOKEN);
  });
  it('a link that leads on by itself is not left again', async () => {
    const login = page('https://jobs.acme.com/login', 'LOGIN');
    const h = harness({ pages: [FORM, VERIFY, login], script: [{ calls: [press()] }, END], mail: [{ status: 'found', link: LINK }] });
    await h.run();
    expect(h.opened).toEqual([LINK]);
    expect(h.reqs[1]!.page).toMatchObject({ kind: 'LOGIN' });
  });
  it('a link to another site, or not https: never opened, the card as before', async () => {
    for (const link of ['https://evil.example/confirm?token=1', 'http://jobs.acme.com/confirm']) {
      const h = harness({ pages: [VERIFY], mail: [{ status: 'found', link }] });
      expect(await h.run()).toMatchObject(CARD);
      expect(h.opened).toEqual([]);
    }
  });
  it('nothing arrives in about 90 seconds: the card as before', async () => {
    const h = harness({ pages: [VERIFY] });
    expect(await h.run()).toEqual({ ...CARD, states: [`EMAIL_VERIFICATION ${VERIFY.href}`] });
    expect(h.asked.length).toBe(18);
    expect(h.sleeps.reduce((a, b) => a + b, 0)).toBe(85_000);
  });
  it('no mailbox connected: stops at once, the card says how to connect one', async () => {
    const h = harness({ pages: [VERIFY], mail: [{ status: 'not_connected' }] });
    expect(await h.run()).toMatchObject({ ...CARD, why: `${SITE_WHY.EMAIL_VERIFICATION} ${CONNECT_EMAIL}` });
    expect(h.sleeps).toEqual([]);
  });
  it('a code the site refuses: one try, then the card', async () => {
    const h = harness({ pages: [VERIFY], mail: [found(), found('111111')], takes: false });
    expect(await h.run()).toMatchObject(CARD);
    expect(h.entered).toEqual([CODE]);
  });
  it('taken but still a code page: the card; another code page: a second try, never with the same code, and no third', async () => {
    const v = (n: number) => page(`https://jobs.acme.com/verify${n}`, 'EMAIL_VERIFICATION');
    const still = harness({ pages: [v(1), v(1)], mail: [found()] });
    expect(await still.run()).toMatchObject(CARD);
    const h = harness({ pages: [v(1), FORM, v(2), NEXT, v(3)], script: [{ calls: [press()] }, { calls: [press()] }], mail: [found(), found(), found('222222'), found('333333')] });
    expect(await h.run()).toMatchObject(CARD);
    expect(h.entered).toEqual([CODE, '222222']);
  });
  it('"create accounts" off, or the seeker just pressed Continue there: the mailbox is not asked', async () => {
    const off = harness({ pages: [VERIFY], mail: [found()], createAccounts: false });
    expect(await off.run()).toMatchObject(CARD);
    const site: Step = { outcome: { kind: 'site', page: 'EMAIL_VERIFICATION', reason: 'x' } };
    const cont = harness({ pages: [VERIFY], script: [site], mail: [found()] });
    expect(await cont.run({ event: 'continue' })).toMatchObject(CARD);
    expect([...off.asked, ...cont.asked]).toEqual([]);
  });
  it('never after the Submit press', async () => {
    const h = harness({ pages: [FORM], script: [{ outcome: { kind: 'site', page: 'EMAIL_VERIFICATION', reason: 'x' } }], mail: [found()] });
    expect(await h.run({ event: 'submit' })).toMatchObject(CARD);
    expect(h.asked).toEqual([]);
  });
  it('a human check behind the code still stops', async () => {
    const h = harness({ pages: [VERIFY, { ...NEXT, captcha: true }], mail: [found()] });
    expect(await h.run()).toMatchObject({ stop: 'captcha', why: CAPTCHA_WHY });
  });
  it('the server fails 3 times: the card; the job was stopped meanwhile (409): the run ends like on any turn', async () => {
    const h = harness({ pages: [VERIFY], mail: [new ApiError(500, 'x'), new ApiError(0, 'x'), new ApiError(403, 'x'), found()] });
    expect(await h.run()).toMatchObject(CARD);
    expect(h.entered).toEqual([]);
    await expect(harness({ pages: [VERIFY], mail: [new ApiError(409, 'Not the active attempt')] }).run()).rejects.toThrow('Not the active attempt');
  });
});

describe('the email step: small rules', () => {
  it('same site: https, the same registrable domain or application system', () => {
    expect(sameSite('https://login.acme.co.uk/a', 'https://jobs.acme.co.uk/b')).toBe(true);
    expect(sameSite('https://other.co.uk/a', 'https://jobs.acme.co.uk/b')).toBe(false);
    expect(sameSite('https://acme.myworkday.com/a', 'https://acme.wd3.myworkdayjobs.com/b')).toBe(true);
    expect(sameSite('https://acme.com@evil.example/a', 'https://acme.com/b')).toBe(false);
    expect(sameSite('javascript:alert(1)', 'https://acme.com/b')).toBe(false);
  });
  it('hides the token of a link, in its path or its query', () => {
    const link = 'https://a.com/activate/0123456789abcdef0123456789/x?lang=en&t=abcdefghijklmnopqrst';
    expect(hide(link, secretsOf({ status: 'found', link }))).toBe('https://a.com/activate/•••/x?lang=en&t=•••');
  });
  it('a backend without the route (404) is "not connected"; other failures are thrown', async () => {
    const api = (status: number) => createApi({ base: 'https://api.test', getToken: async () => 't', fetch: (async () => new Response('{"message":"x"}', { status })) as typeof fetch });
    expect(await api(404).emailCode('i', 'https://a.com', 'now')).toEqual({ status: 'not_connected' });
    await expect(api(500).emailCode('i', 'https://a.com', 'now')).rejects.toThrow(ApiError);
  });
});
