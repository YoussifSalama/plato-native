/* eslint-disable */
process.env.ANTHROPIC_API_KEY ??= 'test';
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} })); // ESM-only; the controller only needs the token
import { ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { ExtensionBatchService } from '../batch.service';
import { V3Controller } from './v3.controller';
import { V3SessionService } from './v3-session.service';

const ITEM = 'a'.repeat(24);
const CODE = '493817';
const since = () => new Date(Date.now() - 120_000).toISOString();

function setup(o: { createAccounts?: boolean; state?: string; found?: object } = {}) {
  const row = { id: ITEM, job_seeker_id: 'seeker', device_id: 'dev', state: o.state ?? 'FILLING', job_id: 'job' };
  const writes: unknown[] = [];
  const prisma = {
    applyBatchItem: { findFirst: async ({ where }: any) => (where.id === row.id && where.job_seeker_id === row.job_seeker_id ? row : null) },
    jobSeeker: { findUnique: async () => ({ extension_settings: { createAccounts: o.createAccounts ?? true } }) },
    job: { findUniqueOrThrow: async () => ({ company: 'Acme', url: 'https://board.example/1', apply_url: 'https://acme.wd3.myworkdayjobs.com/job/1' }) },
    applySession: { findUnique: async () => null, upsert: async (x: unknown) => void writes.push(x) },
  };
  // the real ownership and device check over the fake rows
  const batches = Object.assign(Object.create(ExtensionBatchService.prototype), { prisma });
  const sessions = Object.assign(Object.create(V3SessionService.prototype), { prisma, batches, sessions: new Map(), log: new Logger('V3') }) as V3SessionService;
  const find = jest.fn(async (..._a: any[]) => o.found ?? { status: 'found', code: CODE });
  const c = new V3Controller(sessions, { find } as never);
  const ask = (body: unknown = { url: 'https://acme.wd3.myworkdayjobs.com/verify', since: since() }, who: object = {}) =>
    c.emailCode({ extension: { jobSeekerId: 'seeker', deviceId: 'dev', scopes: [], ...who } } as never, ITEM, body);
  return { ask, find, writes, sessions };
}

describe('POST items/:id/v3/email-code', () => {
  it('found: the result goes back as it is, asked with the job company; nothing stored, nothing logged', async () => {
    const said: string[] = [];
    const spies = [
      ...(['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation((...a: unknown[]) => void said.push(JSON.stringify(a)))),
      jest.spyOn(console, 'log').mockImplementation((...a) => void said.push(JSON.stringify(a))),
    ];
    const t = setup();
    expect(await t.ask()).toEqual({ status: 'found', code: CODE });
    expect(t.find).toHaveBeenCalledWith('seeker', { pageUrl: 'https://acme.wd3.myworkdayjobs.com/verify', company: 'Acme', since: expect.any(Date) });
    expect(said.join('\n')).not.toContain(CODE);
    expect(JSON.stringify(t.writes)).not.toContain(CODE);
    spies.forEach((s) => s.mockRestore());
  });
  it("another seeker's item, another device, an item that no longer runs: refused before the mailbox is read", async () => {
    const t = setup();
    await expect(t.ask(undefined, { jobSeekerId: 'other' })).rejects.toThrow(NotFoundException);
    await expect(t.ask(undefined, { deviceId: 'other' })).rejects.toThrow(ConflictException);
    const done = setup({ state: 'CANCELLED' });
    await expect(done.ask()).rejects.toThrow(ConflictException);
    expect(t.find).not.toHaveBeenCalled();
    expect(done.find).not.toHaveBeenCalled();
  });
  it('refused with "create accounts" off, and for a page of another site', async () => {
    const off = setup({ createAccounts: false });
    await expect(off.ask()).rejects.toThrow(ForbiddenException);
    const t = setup();
    await expect(t.ask({ url: 'https://bank.example.org/login', since: since() })).rejects.toThrow(ForbiddenException);
    expect(off.find).not.toHaveBeenCalled();
    expect(t.find).not.toHaveBeenCalled();
  });
  it('a site the run was led to counts as its page', async () => {
    const t = setup();
    (t.sessions as any).sessions.set(ITEM, { hosts: ['careers.acme.com'] });
    expect(await t.ask({ url: 'https://login.acme.com/verify', since: since() })).toMatchObject({ status: 'found' });
  });
  it('looks back 15 minutes at most; a bad body is a 400', async () => {
    const t = setup();
    await t.ask({ url: 'https://acme.wd3.myworkdayjobs.com/verify', since: '2020-01-01T00:00:00.000Z' });
    expect(Date.now() - t.find.mock.calls[0][1].since.getTime()).toBeLessThan(16 * 60_000);
    await expect(t.ask({ url: 'nope', since: since() })).rejects.toThrow('Invalid request');
    await expect(t.ask({ url: 'https://x.test' })).rejects.toThrow('Invalid request');
  });
});
