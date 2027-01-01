/* eslint-disable @typescript-eslint/require-await, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- in-memory fakes */
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));

import { Prisma } from '@prisma/client';
import { EmailSyncService } from './email-sync.service';
import { MailAuthError, type MailMessage } from './email.types';
import { MailScopeError } from './mail-http';
import { MailboxService } from './mailbox.service';
import { newState } from './oauth-state';
import { decryptToken, encryptToken } from './token-crypto';
import { VerificationService } from './verification.service';

beforeAll(() => (process.env.EMAIL_TOKEN_KEY = 'ab'.repeat(32)));
afterAll(() => delete process.env.EMAIL_TOKEN_KEY);

const letter: MailMessage = {
  id: 'm1',
  fromName: 'Acme HR',
  fromAddress: 'hr@acme.com',
  subject: 'Interview invitation: Nurse',
  receivedAt: new Date(),
  body: 'We invite you to an interview.',
  links: ['https://meet.google.com/abc'],
};

function setup(inbox: MailMessage[] = []) {
  const db = {
    conn: null as Record<string, any> | null,
    mails: [] as any[],
    outcomes: [] as any[],
  };
  const prisma = {
    emailConnection: {
      findUnique: async () => db.conn && { ...db.conn },
      upsert: async ({ create, update }: any) =>
        (db.conn = db.conn
          ? { ...db.conn, ...update }
          : { id: 'c1', ...create }),
      updateMany: async ({ where, data }: any) => {
        if (
          db.conn &&
          Object.entries(where).every(([k, v]) => db.conn![k] === v)
        )
          Object.assign(db.conn, data);
      },
      deleteMany: async () => (db.conn = null),
      count: async () => (db.conn ? 1 : 0),
    },
    jobApplication: {
      findFirst: async () => null,
      findMany: async () => [
        {
          id: 'a1',
          submitted_at: new Date(0),
          created_at: new Date(0),
          job: {
            title: 'Nurse',
            company: 'Acme',
            company_url: 'https://acme.com',
            org_domain: null,
          },
        },
      ],
      updateMany: async (q: any) => db.outcomes.push(q),
    },
    applicationEmail: {
      findMany: async () => [],
      create: async ({ data }: any) => {
        if (db.mails.some((m) => m.message_id === data.message_id))
          throw new Prisma.PrismaClientKnownRequestError('dup', {
            code: 'P2002',
            clientVersion: '6',
          });
        db.mails.push({ id: `e${db.mails.length}`, ...data });
        return db.mails.at(-1);
      },
    },
  };
  const gmail = {
    provider: 'gmail',
    ready: () => true,
    exchange: jest.fn(async () => ({
      accessToken: 'at',
      refreshToken: 'rt',
      expiresAt: new Date(Date.now() + 3_600_000),
    })),
    refresh: jest.fn(async () => ({
      accessToken: 'at2',
      expiresAt: new Date(Date.now() + 3_600_000),
    })),
    address: jest.fn(async () => 'mona@gmail.com'),
    headers: jest.fn(async () => inbox),
    read: jest.fn(async (_t: string, id: string) =>
      inbox.find((m) => m.id === id)!,
    ),
    revoke: jest.fn(async () => undefined),
  };
  const outlook = { provider: 'outlook', ready: () => false };
  const mailbox = new MailboxService(
    prisma as never,
    gmail as never,
    outlook as never,
  );
  const bus = { publish: jest.fn() };
  return {
    db,
    gmail,
    mailbox,
    bus,
    sync: new EmailSyncService(prisma as never, mailbox, bus as never),
    verify: new VerificationService(prisma as never, mailbox),
  };
}
const connect = (s: ReturnType<typeof setup>) =>
  s.mailbox.finish('s1', 'code', newState('s1', 'gmail').state);

describe('connecting a mailbox', () => {
  it("refuses another seeker's state before talking to the provider", async () => {
    const s = setup();
    await expect(
      s.mailbox.finish('s2', 'code', newState('s1', 'gmail').state),
    ).rejects.toMatchObject({ status: 400 });
    expect(s.gmail.exchange).not.toHaveBeenCalled();
    expect(s.db.conn).toBeNull();
  });

  it('stores nothing when mail permission was not given', async () => {
    const s = setup();
    s.gmail.exchange.mockRejectedValueOnce(
      new MailScopeError('leave that box ticked'),
    );
    await expect(connect(s)).rejects.toMatchObject({
      status: 400,
      message: 'leave that box ticked',
    });
    expect(s.db.conn).toBeNull();
  });

  it('keeps tokens encrypted, never answers with them, and ends only a different mailbox', async () => {
    const s = setup();
    const status = await connect(s);
    expect(status.connection).toMatchObject({
      address: 'mona@gmail.com',
      status: 'active',
    });
    expect(JSON.stringify(status)).not.toContain('token');
    expect(s.db.conn!.refresh_token).not.toBe('rt');
    expect(decryptToken(s.db.conn!.refresh_token)).toBe('rt');
    await connect(s);
    expect(s.gmail.revoke).not.toHaveBeenCalled();
    s.gmail.address.mockResolvedValueOnce('new@gmail.com');
    await connect(s);
    expect(s.gmail.revoke).toHaveBeenCalledWith('rt');
    expect((await s.mailbox.disconnect('s1')).connection).toBeNull();
  });

  it('a refused refresh token asks the seeker to reconnect', async () => {
    const s = setup([letter]);
    await connect(s);
    s.db.conn!.access_token = null;
    s.gmail.refresh.mockRejectedValueOnce(new MailAuthError());
    await s.sync.syncSeeker('s1');
    expect((await s.mailbox.status('s1')).connection!.status).toBe('reconnect');
  });
});

describe('finding replies', () => {
  it('saves a reply once, tells the seeker once, and only marks an unset or viewed outcome', async () => {
    const s = setup([letter]);
    await connect(s);
    await s.sync.syncSeeker('s1');
    await s.sync.syncSeeker('s1');
    expect(s.db.mails).toHaveLength(1);
    expect(s.db.mails[0]).toMatchObject({
      kind: 'interview',
      application_id: 'a1',
      meeting_url: 'https://meet.google.com/abc',
    });
    expect(s.bus.publish).toHaveBeenCalledTimes(1);
    // the meeting link is kept on the application, then the outcome is marked
    expect(s.db.outcomes).toHaveLength(2);
    expect(s.db.outcomes[0].data).toEqual({
      interview_url: 'https://meet.google.com/abc',
    });
    expect(s.db.outcomes[1].data.outcome).toBe('INTERVIEW');
    expect(s.db.outcomes[1].where.OR).toEqual([
      { outcome: null },
      { outcome: { isSet: false } },
      { outcome: 'VIEWED' },
    ]);
  });

  it('never opens mail that cannot be about an application', async () => {
    const s = setup([
      {
        ...letter,
        fromAddress: 'x@shop.com',
        fromName: 'Shop',
        subject: 'Sale',
      },
      { ...letter, id: 'm2', subject: 'Your verification code' },
    ]);
    await connect(s);
    await s.sync.syncSeeker('s1');
    expect(s.gmail.read).not.toHaveBeenCalled();
    expect(s.db.mails).toEqual([]);
  });
});

describe('the code a run waits on', () => {
  const p = {
    pageUrl: 'https://careers.acme.com/apply',
    company: 'Acme',
    since: new Date(0),
  };
  it('not connected, waiting, found; looks 15 minutes back at most and stores nothing', async () => {
    const code = {
      ...letter,
      subject: 'Your verification code',
      body: 'Your code is 482913',
    };
    const s = setup([]);
    expect(await s.verify.find('s1', p)).toEqual({ status: 'not_connected' });
    await connect(s);
    expect(await s.verify.find('s1', p)).toEqual({ status: 'waiting' });
    const f = setup([code]);
    await connect(f);
    expect(await f.verify.find('s1', p)).toEqual({
      status: 'found',
      code: '482913',
    });
    const { after } = (f.gmail.headers.mock.calls as any)[0][1];
    expect(Date.now() - after.getTime()).toBeLessThan(15 * 60_000 + 5000);
    expect(f.db.mails).toEqual([]);
  });
  it('an old key or an outage is "waiting", never an error', async () => {
    const s = setup([]);
    await connect(s);
    s.db.conn!.access_token = encryptToken('x');
    s.gmail.headers.mockRejectedValueOnce(new Error('down'));
    expect(await s.verify.find('s1', p)).toEqual({ status: 'waiting' });
  });
});
