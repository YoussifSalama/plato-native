import { Prisma } from '@prisma/client';
import { PlanRequestsService } from './plan-requests.service';
import { PlansService } from './plans.service';

type Row = Record<string, unknown>;
const matches = (r: Row, where: Row) =>
  Object.entries(where).every(([k, v]) =>
    v && typeof v === 'object' && 'gte' in v
      ? (r[k] as Date) >= (v as { gte: Date }).gte
      : r[k] === v,
  );

function fakeDb() {
  const rows: Row[] = [];
  let n = 0;
  const db = {
    user: {
      findUnique: jest.fn(() => Promise.resolve({ email: 'a@example.test' })),
    },
    planRequest: {
      findFirst: jest.fn(({ where }: { where: Row }) =>
        Promise.resolve(
          rows.filter((r) => matches(r, where)).reverse()[0] ?? null,
        ),
      ),
      findMany: jest.fn(({ where }: { where: Row }) =>
        Promise.resolve(rows.filter((r) => matches(r, where)).reverse()),
      ),
      create: jest.fn(({ data }: { data: Row }) => {
        const row = {
          id: (++n).toString(16).padStart(24, '0'),
          status: 'open',
          created_at: new Date(),
          ...data,
        };
        rows.push(row);
        return Promise.resolve(row);
      }),
      updateMany: jest.fn(({ where, data }: { where: Row; data: Row }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return Promise.resolve({ count: hit.length });
      }),
    },
  };
  return { db, rows };
}

describe('PlanRequestsService (Upgrade / Buy while payment is closed)', () => {
  const mail = { send: jest.fn(() => Promise.resolve(true)) };
  beforeEach(() => {
    mail.send.mockClear();
    process.env.SUPER_ADMIN_EMAIL = 'team@example.test, two@example.test';
  });
  afterAll(() => delete process.env.SUPER_ADMIN_EMAIL);

  it('records a request with what it was, and emails every super admin once', async () => {
    const { db } = fakeDb();
    const s = new PlanRequestsService(db as never, mail as never);
    const a = await s.open('u1', { plan: 'pro' });
    expect(a.duplicate).toBe(false);
    expect(a.request).toMatchObject({
      kind: 'plan',
      key: 'pro',
      label: 'Pro',
      tokens: 7000,
      priceUsd: 19,
    });
    expect(mail.send).toHaveBeenCalledTimes(2);
    expect(
      mail.send.mock.calls.map((c: unknown[]) => (c[0] as { to: string }).to),
    ).toEqual(['team@example.test', 'two@example.test']);
  });

  it('asking again for the same item returns the open request: no second row, no second email', async () => {
    const { db, rows } = fakeDb();
    const s = new PlanRequestsService(db as never, mail as never);
    const a = await s.open('u1', { pack: 'small' });
    const b = await s.open('u1', { pack: 'small' });
    expect(b).toEqual({ request: a.request, duplicate: true });
    expect(rows).toHaveLength(1);
    expect(mail.send).toHaveBeenCalledTimes(2);
  });

  it('a request for another plan replaces the open plan request; packs stay', async () => {
    const { db } = fakeDb();
    const s = new PlanRequestsService(db as never, mail as never);
    await s.open('u1', { plan: 'pro' });
    await s.open('u1', { pack: 'small' });
    await s.open('u1', { plan: 'max' });
    const { items } = await s.list('u1');
    expect(items.map((i) => i.key).sort()).toEqual(['max', 'small']);
  });

  it('Undo closes only the seeker’s own open request', async () => {
    const { db } = fakeDb();
    const s = new PlanRequestsService(db as never, mail as never);
    const { request } = await s.open('u1', { plan: 'pro' });
    await expect(s.cancel('u2', request.id)).rejects.toThrow('No such request');
    await expect(s.cancel('u1', 'nonsense')).rejects.toThrow('No such request');
    await expect(s.cancel('u1', request.id)).resolves.toEqual({ ok: true });
    expect((await s.list('u1')).items).toEqual([]);
    // asking again after Undo is a new request
    expect((await s.open('u1', { plan: 'pro' })).duplicate).toBe(false);
  });

  it('the team setting it up closes it; a request older than two weeks no longer counts as open', async () => {
    const { db, rows } = fakeDb();
    const s = new PlanRequestsService(db as never, mail as never);
    await s.open('u1', { plan: 'pro' });
    await s.fulfil('u1', { plan: 'pro' });
    expect(rows[0].status).toBe('done');
    await s.open('u1', { pack: 'large' });
    rows[1].created_at = new Date(Date.now() - 15 * 86_400_000);
    expect((await s.list('u1')).items).toEqual([]);
  });

  it('a mail failure never loses the request', async () => {
    const { db, rows } = fakeDb();
    const s = new PlanRequestsService(
      db as never,
      { send: jest.fn(() => Promise.reject(new Error('down'))) } as never,
    );
    await expect(s.open('u1', { plan: 'max' })).resolves.toMatchObject({
      duplicate: false,
    });
    expect(rows).toHaveLength(1);
  });
});

describe('PlansService.seed (the defaults become rows once)', () => {
  const db = (keys: string[], dupOn?: string) => {
    const created: Row[] = [];
    return {
      created,
      prisma: {
        plan: {
          findMany: jest.fn(() =>
            Promise.resolve(keys.map((key) => ({ key }))),
          ),
          create: jest.fn(({ data }: { data: Row }) => {
            if (data.key === dupOn)
              return Promise.reject(
                new Prisma.PrismaClientKnownRequestError('dup', {
                  code: 'P2002',
                  clientVersion: 'x',
                }),
              );
            created.push(data);
            return Promise.resolve(data);
          }),
          upsert: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
          delete: jest.fn(),
          deleteMany: jest.fn(),
        },
      },
    };
  };

  it('an empty collection gets every default plan and pack, with the card text', async () => {
    const d = db([]);
    expect(await new PlansService(d.prisma as never).seed()).toBe(7);
    expect(d.created.map((r) => r.key)).toEqual([
      'free',
      'starter',
      'pro',
      'max',
      'small',
      'medium',
      'large',
    ]);
    expect(d.created[2]).toMatchObject({
      kind: 'plan',
      label: 'Pro',
      tokens: 7000,
      price_usd: 19,
      price_quarter_usd: 48,
      price_year_usd: null,
      badge: 'Most popular',
    });
  });

  it('only adds missing keys; an old row gets only a 3-month price, and only if it never had one and its monthly price is the default', async () => {
    const d = db(['free', 'starter', 'pro', 'max', 'small'], 'large');
    expect(await new PlansService(d.prisma as never).seed()).toBe(1);
    expect(d.created.map((r) => r.key)).toEqual(['medium']);
    for (const m of ['upsert', 'update', 'delete', 'deleteMany'] as const)
      expect(d.prisma.plan[m]).not.toHaveBeenCalled();
    expect(d.prisma.plan.updateMany).toHaveBeenCalledWith({
      where: {
        key: 'pro',
        price_usd: 19,
        price_quarter_usd: { isSet: false },
      },
      data: { price_quarter_usd: 48 },
    });
  });
});
