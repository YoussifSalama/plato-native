jest.mock('@nestjs/jwt', () => ({
  JwtService: class {},
  JwtModule: { register: () => ({}) },
})); // ESM-only, not loadable by jest; unused here
import { ApplyEvent, ApplyEventsBus } from '../apply/apply-events.bus';
import { ExtensionBatchService } from './batch.service';
import { QueueService } from './queue.service';

// Real-time sync: every change to the seeker's extension queue goes out on the seeker's live stream at once, so the
// web pages and the extension panel read again without a refresh (owner, 24 Dec: Skip / Remove this batch in the
// panel stayed on the platform until a refresh).
const ID = 'a'.repeat(24);
const listen = (bus: ApplyEventsBus, seeker = 's1') => {
  const got: ApplyEvent[] = [];
  bus.stream(seeker).subscribe((e) => got.push(e));
  return got;
};

describe('queue changes are published to the seeker', () => {
  it('clearing the queue ("Remove this batch") publishes', async () => {
    const bus = new ApplyEventsBus();
    const got = listen(bus);
    const prisma: any = {
      applyBatchItem: { updateMany: async () => ({ count: 9 }) },
    };
    await new ExtensionBatchService(
      prisma,
      { publish: jest.fn() } as any,
      bus,
    ).clearPending('s1');
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ step: 'queue', state: 'CANCELLED' });
  });

  it('nothing cleared: nothing published; another seeker hears nothing', async () => {
    const bus = new ApplyEventsBus();
    const mine = listen(bus);
    const other = listen(bus, 's2');
    const prisma: any = {
      applyBatchItem: { updateMany: async () => ({ count: 0 }) },
    };
    await new ExtensionBatchService(
      prisma,
      { publish: jest.fn() } as any,
      bus,
    ).clearPending('s1');
    expect(mine).toHaveLength(0);
    expect(other).toHaveLength(0);
  });

  it('dropping waiting jobs (Skip on a queued job, Remove them) publishes', async () => {
    const bus = new ApplyEventsBus();
    const got = listen(bus);
    const prisma: any = {
      applyBatchItem: {
        findMany: async () => [{ id: ID, job_id: 'j1' }],
        updateMany: async () => ({ count: 1 }),
      },
      job: {
        findMany: async () => [{ id: 'j1', company: 'Acme', title: 'A' }],
      },
      jobSeekerJobMatch: { findMany: async () => [] },
    };
    const svc = new QueueService(
      prisma,
      { referenceScore: async () => 10 } as any,
      bus,
    );
    await svc.drop('s1', { itemIds: [ID] });
    expect(got.map((e) => e.state)).toEqual(['CANCELLED']);
  });

  it('a web release publishes for the extension panel', async () => {
    const bus = new ApplyEventsBus();
    const got = listen(bus);
    const prisma: any = {
      applyBatchItem: {
        findFirst: async () => ({
          id: ID,
          state: 'PENDING',
          job_seeker_id: 's1',
          job_id: 'j1',
        }),
        updateMany: async () => ({ count: 1 }),
      },
      applySession: { deleteMany: async () => ({ count: 0 }) },
    };
    await new ExtensionBatchService(
      prisma,
      { publish: jest.fn() } as any,
      bus,
    ).release('s1', ID);
    expect(got).toEqual([
      expect.objectContaining({
        step: 'queue',
        itemId: ID,
        state: 'CANCELLED',
      }),
    ]);
  });

  it('a started job cancelled in the panel publishes even though its application row is gone', async () => {
    const bus = new ApplyEventsBus();
    const got = listen(bus);
    const prisma: any = {
      jobApplication: {
        deleteMany: async () => ({ count: 1 }), // the lock row it created is removed first
        findUnique: async () => null,
      },
    };
    const svc = new ExtensionBatchService(
      prisma,
      { publish: jest.fn() } as any,
      bus,
    );
    await (svc as any).mirror(
      {
        id: ID,
        job_seeker_id: 's1',
        job_id: 'j1',
        detail: { lock: { created: true } },
      },
      'CANCELLED',
      'REVIEW',
    );
    expect(got).toEqual([
      expect.objectContaining({
        step: 'queue',
        itemId: ID,
        state: 'CANCELLED',
      }),
    ]);
  });

  it('answers given on the web publish for the browser holding the job', async () => {
    const bus = new ApplyEventsBus();
    const got = listen(bus);
    const prisma: any = {
      applyBatchItem: {
        findFirst: async () => ({
          id: ID,
          state: 'NEEDS_USER',
          waiting: {
            kind: 'ask',
 text: 'One question',
            questions: [{ id: 'q1', label: 'Notice period' }],
          },
        }),
        update: async () => ({}),
      },
      job: { findUnique: async () => ({ title: 'Engineer', company: 'Acme', org_domain: null, raw: null }) },
    };
    await new ExtensionBatchService(
      prisma,
      { publish: jest.fn() } as any,
      bus,
    ).answerFromWeb('s1', ID, [{ id: 'q1', value: '30 days' }]);
    expect(got).toEqual([
      expect.objectContaining({ step: 'queue', itemId: ID }),
    ]);
  });
});

describe('the extension stream (/extension/v1/events)', () => {
  it('sends a heartbeat every 25 s and ends once the browser is revoked', async () => {
    jest.useFakeTimers();
    const { ExtensionApiController, EVENTS_HEARTBEAT_MS } =
      await import('./extension.controllers');
    const bus = new ApplyEventsBus();
    let live = true;
    const service = {
      authenticate: async () => (live ? { deviceId: 'd1' } : null),
    };
    const args: unknown[] = Array(13).fill(undefined);
    args[0] = service;
    args[12] = bus;
    const ctl = new (ExtensionApiController as any)(...args);
    const got: any[] = [];
    let done = false;
    ctl
      .events({
        headers: { authorization: 'Bearer tok' },
        extension: { jobSeekerId: 's1', deviceId: 'd1', scopes: [] },
      })
      .subscribe({
        next: (e: any) => got.push(e.data),
        complete: () => (done = true),
      });
    bus.queueChanged('s1', 'i1', 'CANCELLED');
    await jest.advanceTimersByTimeAsync(EVENTS_HEARTBEAT_MS);
    expect(got.map((e) => e.step)).toEqual(['queue', 'heartbeat']);
    live = false; // unlinked on the web
    await jest.advanceTimersByTimeAsync(EVENTS_HEARTBEAT_MS);
    expect(done).toBe(true);
    bus.queueChanged('s1', 'i2', 'CANCELLED');
    expect(got).toHaveLength(2); // it hears nothing after that
    jest.useRealTimers();
  });
});
