/* eslint-disable */
import { ExtensionBatchService, HISTORY_CAP, withHistory } from './batch.service';
import { limiter } from './extension-auth.guard';
import { PROVIDER_POLICY } from './provider-policy';
import { questionKey } from './round-questions';
import { fakePrisma, model } from './testing/fake-prisma';
import { probeListing } from '../discovery/job-freshness.service';

// No network in tests: every posting answers "don't know" unless a test says otherwise.
jest.mock('../discovery/job-freshness.service', () => ({
  ...jest.requireActual('../discovery/job-freshness.service'),
  probeListing: jest.fn(async () => null),
}));

// No credits system in tests, unless one sets the balance.
let tokens: { balance: number; each: number } | null = null;
jest.mock('./apply-tokens', () => ({ requireApplyTokens: jest.fn(), applyTokens: jest.fn(async () => tokens) }));

const A = { deviceId: 'dev-A', jobSeekerId: 'seeker1', scopes: [] };
const B = { deviceId: 'dev-B', jobSeekerId: 'seeker1', scopes: [] };
const OTHER = { deviceId: 'dev-C', jobSeekerId: 'seeker2', scopes: [] };

const makeBus = () => ({ publish: jest.fn() });
const setup = () => {
  const prisma = fakePrisma();
  const bus = makeBus();
  const events = { publish: jest.fn() };
  const svc = new ExtensionBatchService(prisma as any, bus as any, events as any);
  // Fixture provider: the real gate keeps everything BLOCKED (tested below).
  svc.policy = () => 'FILL_ONLY';
  return { prisma, svc, bus, events };
};
const jobId = (n: number) => String(n).padStart(24, '1');
const addJob = (prisma: any, n = 1, source = 'WORKABLE') =>
  prisma.job.create({
    data: { id: undefined, source, apply_url: null, url: 'https://x.test/' + n },
  }).then((j: any) => (j.id = jobId(n), j));
const item = async (prisma: any, svc: any, n = 1) => {
  const job = await addJob(prisma, n);
  const r = await svc.createBatch('seeker1', [job.id]);
  return r.items[0];
};
const app = (prisma: any, id = jobId(1)) =>
  prisma.jobApplication.rows.find((a: any) => a.job_id === id);
const drive = async (svc: any, p: any, it: any, steps: [string, any?][]) => {
  let seq = 0;
  let last;
  for (const [to, detail] of steps)
    last = await svc.transition(p, it.id, { attempt_id: it.attempt_id, seq: ++seq, to, detail });
  return last;
};
const upToReview: [string, any?][] = [['PREPARING'], ['FILLING'], ['REVIEW']];
const armed: [string, any?][] = [...upToReview, ['AWAITING_SUBMIT']];
const expireLease = (prisma: any, id: string) => {
  prisma.applyBatchItem.rows.find((r: any) => r.id === id).lease_expires_at = new Date(Date.now() - 1);
};

beforeEach(() => limiter['hits'].clear());

describe('provider gate', () => {
  it('a BLOCKED provider: no batch, and no claim, with the real policy', async () => {
    PROVIDER_POLICY.workable = 'BLOCKED'; // every registered provider is enabled now: block one to test the gate
    const prisma = fakePrisma();
    const svc = new ExtensionBatchService(prisma as any, makeBus() as any, { publish: jest.fn() } as any); // real policy
    const job = await addJob(prisma);
    const r = await svc.createBatch('seeker1', [job.id]);
    expect(r).toMatchObject({ batch_id: null, rejected: [{ reason: 'provider_blocked' }] });
    expect(prisma.applyBatchItem.rows).toHaveLength(0);
    // even a hand-made item can't be claimed
    const it = await prisma.applyBatchItem.create({
      data: { batch_id: 'b', job_seeker_id: 'seeker1', job_id: job.id, provider: 'workable' },
    });
    await expect(svc.claim(A, it.id)).rejects.toThrow('blocked');
    expect(prisma.jobApplication.rows).toHaveLength(0);
    PROVIDER_POLICY.workable = 'FILL_ONLY';
  });

  it('rejects unknown jobs, jobs with no web link and duplicates at creation; any site with a link is accepted', async () => {
    const { prisma, svc } = setup();
    const ok = await addJob(prisma, 1);
    const feed = await addJob(prisma, 4, 'REMOTIVE'); // a feed board's listing page: the engine walks it to the form
    const gated = await prisma.job.create({ data: { source: 'BUILTIN', apply_url: null, url: 'not a link' } }).then((j: any) => (j.id = jobId(2), j));
    await prisma.jobApplication.create({
      data: { job_seeker_id: 'seeker1', job_id: jobId(3), status: 'SUBMITTED' },
    });
    const sub = await addJob(prisma, 3);
    const r = await svc.createBatch('seeker1', [ok.id, feed.id, gated.id, sub.id, jobId(9)]);
    expect(r.items.map((i: any) => [i.job_id, i.provider])).toEqual([[ok.id, 'workable'], [feed.id, 'generic']]);
    expect(Object.fromEntries(r.rejected.map((x: any) => [x.job_id, x.reason]))).toEqual({
      [gated.id]: 'no_provider',
      [sub.id]: 'applied',
      [jobId(9)]: 'unknown_job',
    });
    // same job again while its item is live
    expect((await svc.createBatch('seeker1', [ok.id])).rejected[0].reason).toBe('duplicate');
  });
});

describe('claim and the duplicate lock', () => {
  it('claim takes the lock: EXTENSION_ACTIVE, engine EXTENSION, lease, attempt', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    expect(c).toMatchObject({ state: 'CLAIMED', seq: 0 });
    expect(c.attempt_id).toBeTruthy();
    expect(app(prisma)).toMatchObject({ status: 'EXTENSION_ACTIVE', engine: 'EXTENSION' });
  });

  it('two devices racing: exactly one wins', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const res = await Promise.allSettled([svc.claim(A, it.id), svc.claim(B, it.id)]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(res.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(prisma.jobApplication.rows).toHaveLength(1);
  });

  it('two items for one job (two batches) racing: one lock, loser skipped', async () => {
    const { prisma, svc } = setup();
    const job = await addJob(prisma);
    const i1 = await prisma.applyBatchItem.create({ data: { batch_id: 'b1', job_seeker_id: 'seeker1', job_id: job.id, provider: 'workable' } });
    const i2 = await prisma.applyBatchItem.create({ data: { batch_id: 'b2', job_seeker_id: 'seeker1', job_id: job.id, provider: 'workable' } });
    const res = await Promise.allSettled([svc.claim(A, i1.id), svc.claim(B, i2.id)]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(prisma.jobApplication.rows).toHaveLength(1);
    const states = [i1, i2].map((i) => i.state).sort();
    expect(states).toContain('SKIPPED');
  });

  it.each(['QUEUED', 'IN_PROGRESS', 'NEEDS_INPUT', 'NEEDS_USER_VERIFICATION', 'SUBMITTED', 'EXTENSION_ACTIVE'])(
    'job already %s: refused, row untouched',
    async (status) => {
      const { prisma, svc } = setup();
      const it = await item(prisma, svc);
      await prisma.jobApplication.create({ data: { job_seeker_id: 'seeker1', job_id: jobId(1), status } });
      await expect(svc.claim(A, it.id)).rejects.toThrow('already has an application');
      expect(it.state).toBe('PENDING');
      expect(app(prisma).status).toBe(status);
    },
  );

  it('a SENT job is refused unless the seeker asks to apply again; cancelling restores "sent"', async () => {
    const { prisma, svc } = setup();
    const job = await addJob(prisma);
    await prisma.jobApplication.create({ data: { job_seeker_id: 'seeker1', job_id: job.id, status: 'SUBMITTED' } });
    expect((await svc.createBatch('seeker1', [job.id])).rejected[0].reason).toBe('applied');
    const r = await svc.createBatch('seeker1', [job.id], undefined, undefined, true);
    expect(r.items).toHaveLength(1);
    const c = await svc.claim(A, r.items[0].id);
    expect(app(prisma).status).toBe('EXTENSION_ACTIVE');
    await svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 1, to: 'CANCELLED' });
    expect(app(prisma).status).toBe('SUBMITTED');
    // a job Plato is working on right now is never doubled, even with apply-again
    await prisma.jobApplication.create({ data: { job_seeker_id: 'seeker1', job_id: jobId(2), status: 'EXTENSION_ACTIVE' } });
    const busy = await addJob(prisma, 2);
    expect((await svc.createBatch('seeker1', [busy.id], undefined, undefined, true)).rejected[0].reason).toBe('duplicate');
  });

  it('a FAILED application can be retried; cancelling restores it', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    await prisma.jobApplication.create({ data: { job_seeker_id: 'seeker1', job_id: jobId(1), status: 'FAILED', failure_kind: 'site_error' } });
    const c = await svc.claim(A, it.id);
    expect(app(prisma).status).toBe('EXTENSION_ACTIVE');
    await svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 1, to: 'CANCELLED' });
    expect(app(prisma)).toMatchObject({ status: 'FAILED', engine: null });
  });

  it("another seeker's item is invisible", async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    await expect(svc.claim(OTHER, it.id)).rejects.toThrow('not found');
  });
});

describe('list', () => {
  it('includes the job title, company and url for the panel', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    prisma.job.rows[0].title = 'Dev';
    prisma.job.rows[0].company = 'Acme';
    const [row] = await svc.list(A);
    expect(row.id).toBe(it.id);
    expect(row.job).toEqual({ title: 'Dev', company: 'Acme', logo: null, icon: null, url: 'https://x.test/1', apply_url: null, where: { country: null, currency: null } });
    // the company tile: the index's logo, and the website's icon behind it
    Object.assign(prisma.job.rows[0], { org_logo: 'https://cdn.acme.test/l.png', org_domain: 'acme.test' });
    expect((await svc.list(A))[0].job).toMatchObject({ logo: 'https://cdn.acme.test/l.png', icon: expect.stringContaining('domain=acme.test') });
  });
});

describe('transitions', () => {
  it('walks to SUBMITTED_CONFIRMED with evidence; the application becomes SUBMITTED', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    const done = await drive(svc, A, c, [...armed, ['SUBMITTED_CONFIRMED', { marker: 'Application received' }]]);
    expect(done.state).toBe('SUBMITTED_CONFIRMED');
    expect(app(prisma)).toMatchObject({ status: 'SUBMITTED', engine: 'EXTENSION' });
    expect(app(prisma).evidence).toMatchObject({ confirmed_by: 'page_marker', marker: 'Application received' });
  });

  it('tells the open web app live: every step on the apply stream, one bell when sent', async () => {
    const { prisma, svc, bus, events } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    await drive(svc, A, c, [...armed, ['SUBMITTED_CONFIRMED', { marker: 'Application received' }]]);
    const steps = events.publish.mock.calls.map((x: any) => [x[1].status, x[1].step]);
    expect(steps[0]).toEqual(['IN_PROGRESS', 'filling']);
    expect(steps.at(-1)).toEqual(['SUBMITTED', 'submitted']);
    expect(bus.publish).toHaveBeenCalledTimes(1);
    expect(bus.publish.mock.calls[0][1]).toMatchObject({ status: 'SUBMITTED', title: 'Application sent' });
  });

  it('keeps every transition in detail.history (capped) without changing detail.last', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    await drive(svc, A, c, [...armed, ['SUBMITTED_CONFIRMED', { marker: 'Thanks!' }]]);
    const detail = (prisma.applyBatchItem.rows.find((r: any) => r.id === it.id) as any).detail;
    expect(detail.history.map((h: any) => `${h.from}>${h.to}`)).toEqual([
      'CLAIMED>PREPARING', 'PREPARING>FILLING', 'FILLING>REVIEW', 'REVIEW>AWAITING_SUBMIT', 'AWAITING_SUBMIT>SUBMITTED_CONFIRMED',
    ]);
    expect(detail.history[4]).toMatchObject({ marker: 'Thanks!', at: detail.last.at });
    expect(detail.last).toMatchObject({ seq: 5, to: 'SUBMITTED_CONFIRMED', marker: 'Thanks!' });
    const full = Array.from({ length: HISTORY_CAP }, (_, i) => ({ at: String(i), from: 'A', to: 'B' }));
    const capped = withHistory({ history: full }, { at: 'new', from: 'B', to: 'C' });
    expect(capped).toHaveLength(HISTORY_CAP);
    expect(capped[0].at).toBe('1');
    expect(capped[HISTORY_CAP - 1].at).toBe('new');
  });

  it('never armed while the v3 session records a field holding a placeholder', async () => {
    const { prisma, svc } = setup();
    const job = await addJob(prisma);
    const b = await svc.createBatch('seeker1', [job.id]);
    const c = await svc.claim(A, b.items[0].id);
    await drive(svc, A, c, upToReview);
    await prisma.applySession.create({ data: { item_id: c.id, job_seeker_id: 'seeker1', data: {}, placeholders: ['Notice period'] } });
    await expect(svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 4, to: 'AWAITING_SUBMIT' })).rejects.toThrow('placeholder_on_form: Notice period');
    prisma.applySession.rows[0].placeholders = [];
    svc.v3Lock = () => ['Notice period']; // the live session is ahead of the row and wins
    await expect(svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 4, to: 'AWAITING_SUBMIT' })).rejects.toThrow('placeholder_on_form');
    svc.v3Lock = () => undefined;
    expect(await svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 4, to: 'AWAITING_SUBMIT' })).toMatchObject({ state: 'AWAITING_SUBMIT' });
    await svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 5, to: 'SUBMITTED_CONFIRMED', detail: { marker: 'Thanks' } });
    expect(prisma.applySession.rows).toHaveLength(0); // the conversation goes with the application
  });

  it('fails closed: a v3 item (it has a review) with no live and no saved session is not armed', async () => {
    const { prisma, svc } = setup();
    const b = await svc.createBatch('seeker1', [(await addJob(prisma)).id]);
    const c = await svc.claim(A, b.items[0].id);
    await drive(svc, A, c, upToReview);
    await svc.saveReview(c.id, { fields: [], complete: true, hold: false } as any);
    await expect(svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 4, to: 'AWAITING_SUBMIT' })).rejects.toThrow('placeholder_on_form');
    svc.v3Lock = () => []; // its live session has nothing open
    expect(await svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 4, to: 'AWAITING_SUBMIT' })).toMatchObject({ state: 'AWAITING_SUBMIT' });
  });

  it('the review before Submit survives the transitions and goes onto the application', async () => {
    const { prisma, svc } = setup();
    const job = await addJob(prisma);
    const b = await svc.createBatch('seeker1', [job.id], undefined, undefined, undefined, 'auto');
    expect(await svc.submitModeOf(b.batch_id!)).toBe('auto');
    const c = await svc.claim(A, b.items[0].id);
    await drive(svc, A, c, upToReview);
    const review = { fields: [{ label: 'Email', value: 'a@b.c', source: 'cv', verified: true, status: 'ok', sensitive: false }], complete: true, hold: false, approvedBy: 'auto', approvedAt: 'now' } as any;
    await svc.saveReview(c.id, review);
    await prisma.applySession.create({ data: { item_id: c.id, job_seeker_id: 'seeker1', data: {}, placeholders: [] } });
    await svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 4, to: 'AWAITING_SUBMIT' });
    await svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 5, to: 'SUBMITTED_CONFIRMED', detail: { marker: 'Thanks' } });
    expect(app(prisma).evidence).toMatchObject({ confirmed_by: 'page_marker', review });
    const plain = await svc.createBatch('seeker1', [(await addJob(prisma, 2)).id]);
    expect(await svc.submitModeOf(plain.batch_id!)).toBeNull(); // made without a mode and no seeker row: the seeker's setting decides
  });

  it('each batch keeps the Submit choice made with its Apply; one made without a choice takes the seeker\'s last one', async () => {
    const { prisma, svc } = setup();
    let last: 'auto' | 'review' = 'review';
    (prisma as any).jobSeeker = { findUnique: async () => ({ extension_settings: { submitMode: last } }) };
    const chosen = await svc.createBatch('seeker1', [(await addJob(prisma, 1)).id], undefined, undefined, undefined, 'auto');
    expect(prisma.applyBatch.rows.find((b: any) => b.id === chosen.batch_id)).toMatchObject({ submit_mode: 'auto' }); // the modal's choice, over the last one
    last = 'auto';
    const none = await svc.createBatch('seeker1', [(await addJob(prisma, 2)).id]);
    expect(await svc.submitModeOf(none.batch_id!)).toBe('auto'); // the chat's "tailor these": the last choice, frozen on the batch
    last = 'review'; // a later Apply with "Let me check each one"
    expect(await svc.submitModeOf(chosen.batch_id!)).toBe('auto');
    expect(await svc.submitModeOf(none.batch_id!)).toBe('auto');
    const rows = await svc.list(A);
    expect(rows.map((r: any) => r.batch?.submit_mode)).toEqual(['auto', 'auto']); // the extension reads the batch's own mode
  });

  it('a new attempt without a review drops the earlier attempt\'s list from the application', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    app(prisma).evidence = { review: { fields: [{ label: 'Old', value: 'x' }] }, proofCapturedAt: 't', screenshotKey: 'k' };
    await drive(svc, A, c, [...armed, ['SUBMITTED_CONFIRMED', { marker: 'Thanks' }]]);
    expect(app(prisma).evidence.review).toBeUndefined();
    expect(app(prisma).evidence).toMatchObject({ screenshotKey: 'k', confirmed_by: 'page_marker' });
  });

  it('attestation is recorded separately from machine confirmation', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    await drive(svc, A, c, [...armed, ['SUBMITTED_ATTESTED']]);
    expect(app(prisma).evidence).toMatchObject({ confirmed_by: 'user_attestation', marker: null });
  });

  it('machine confirmation without evidence is refused', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    await drive(svc, A, c, armed);
    await expect(svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 5, to: 'SUBMITTED_CONFIRMED' })).rejects.toThrow('evidence');
    expect(app(prisma).status).toBe('EXTENSION_ACTIVE');
  });

  it('rejects illegal moves, skipped/old seq, stale attempt, wrong device', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    const t = (over: object, p = A) => svc.transition(p, c.id, { attempt_id: c.attempt_id, seq: 1, to: 'PREPARING', ...over } as any);
    await expect(t({ to: 'AWAITING_SUBMIT' })).rejects.toThrow('Cannot move');
    await expect(t({ seq: 3 })).rejects.toThrow('Out of order');
    await expect(t({ attempt_id: 'old' })).rejects.toThrow('Stale');
    await expect(t({}, B)).rejects.toThrow('another device');
    await expect(t({})).resolves.toMatchObject({ state: 'PREPARING', seq: 1 });
    await expect(t({ seq: 0 })).rejects.toThrow('Out of order');
  });

  it('replay of an applied transition is idempotent; a different one is not', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    const body = { attempt_id: c.attempt_id, seq: 1, to: 'PREPARING' } as any;
    const first = await svc.transition(A, c.id, body);
    expect(await svc.transition(A, c.id, body)).toEqual(first);
    await expect(svc.transition(A, c.id, { ...body, to: 'FAILED' })).rejects.toThrow('Out of order');
  });

  it('replaying a terminal transition repairs an application row that missed it', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    await drive(svc, A, c, [...armed, ['SUBMITTED_ATTESTED']]);
    app(prisma).status = 'EXTENSION_ACTIVE'; // crash between item write and mirror
    await svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 5, to: 'SUBMITTED_ATTESTED' });
    expect(app(prisma).status).toBe('SUBMITTED');
  });

  it('FAILED and SKIPPED are mirrored; the job can be tried again later', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    await drive(svc, A, c, [['PREPARING'], ['FAILED', { failure_kind: 'blocked_by_site', message: 'CAPTCHA wall' }]]);
    expect(app(prisma)).toMatchObject({ status: 'FAILED', failure_kind: 'blocked_by_site', error: 'CAPTCHA wall' });
  });

  it("a posting the browser found closed is closed for everyone, on the page's own words only", async () => {
    for (const [message, shut] of [
      ['No longer accepting applications', true],
      ['This job is not open in your country', false],
    ] as const) {
      const { prisma, svc } = setup();
      const c = await svc.claim(A, (await item(prisma, svc)).id);
      await drive(svc, A, c, [['PREPARING'], ['SKIPPED', { reason: 'closed', message }]]);
      expect(!!prisma.job.rows.find((j: any) => j.id === c.job_id)?.expired_at).toBe(shut);
    }
  });

  it('once armed, nothing can fail or skip it, and only Stop before Submit can cancel it', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    await drive(svc, A, c, armed);
    for (const to of ['FAILED', 'SKIPPED', 'REVIEW', 'FILLING'])
      await expect(svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 5, to } as any)).rejects.toThrow('Cannot move');
    await expect(svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 5, to: 'CANCELLED' })).rejects.toThrow('only Stop before Submit');
  });

  it('Stop on an armed job never pressed: cancelled, the application row released, the job can be applied to again', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    await drive(svc, A, c, armed);
    await svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 5, to: 'CANCELLED', detail: { reason: 'stopped_before_submit' } });
    expect(app(prisma)).toBeUndefined(); // created by this attempt -> deleted, so it no longer shows "In your browser"
    const again = await svc.createBatch('seeker1', [jobId(1)]);
    expect(again.items).toHaveLength(1);
  });
});

describe('lease, heartbeat and recovery', () => {
  it('lease lost before the page was armed releases item and lock; old attempt is dead', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    await drive(svc, A, c, [['PREPARING'], ['FILLING']]);
    expireLease(prisma, it.id);
    const list = await svc.list(A);
    expect(list[0]).toMatchObject({ state: 'PENDING', attempt_id: null });
    expect(app(prisma)).toBeUndefined(); // created by this attempt -> deleted
    await expect(svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 3, to: 'REVIEW' })).rejects.toThrow('Stale');
    const again = await svc.claim(B, it.id);
    expect(again.attempt_id).not.toBe(c.attempt_id);
  });

  it('a skip from the web (release) drops the saved v3 conversation too', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    await prisma.applySession.create({ data: { item_id: it.id, job_seeker_id: 'seeker1', data: {}, placeholders: [] } });
    await svc.release('seeker1', it.id);
    expect(prisma.applySession.rows).toHaveLength(0);
  });

  it('a job never claimed (no attempt_id field, as Mongo stores it) can be released from the web', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const row = prisma.applyBatchItem.rows.find((r: { id: string }) => r.id === it.id) as Record<string, unknown>;
    delete row.attempt_id;
    const read = prisma.applyBatchItem.findFirst; // Prisma reads a missing optional field back as null
    prisma.applyBatchItem.findFirst = async (a: unknown) => { const r = await read(a); return r && { attempt_id: null, ...r }; };
    await expect(svc.release('seeker1', it.id)).resolves.toEqual({ released: true });
    expect(row.state).toBe('CANCELLED');
  });

  it('release restores the prior application status, not a delete', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    await prisma.jobApplication.create({ data: { job_seeker_id: 'seeker1', job_id: jobId(1), status: 'SKIPPED' } });
    await svc.claim(A, it.id);
    expireLease(prisma, it.id);
    await svc.recover('seeker1');
    expect(app(prisma)).toMatchObject({ status: 'SKIPPED', engine: null });
  });

  it('lease lost after arming goes to VERIFY and KEEPS the lock; never back to PENDING', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    await drive(svc, A, c, armed);
    expireLease(prisma, it.id);
    const [v] = await svc.list(A);
    expect(v).toMatchObject({ state: 'VERIFY', verify_reason: 'lease_expired_after_ready' });
    expect(app(prisma).status).toBe('EXTENSION_ACTIVE');
    // nobody can claim the same job meanwhile
    const dup = await prisma.applyBatchItem.create({ data: { batch_id: 'b9', job_seeker_id: 'seeker1', job_id: jobId(1), provider: 'workable' } });
    await expect(svc.claim(B, dup.id)).rejects.toThrow('already has an application');
    // the recovery job is idempotent
    await svc.recover('seeker1');
    expect((await svc.list(A)).find((i: any) => i.id === it.id)!.state).toBe('VERIFY');
  });

  it('VERIFY is settled by a person: attested (any paired device) or not submitted', async () => {
    for (const [to, detail, status] of [
      ['SUBMITTED_ATTESTED', undefined, 'SUBMITTED'],
      ['SUBMITTED_CONFIRMED', { marker: 'Thanks for applying' }, 'SUBMITTED'],
      ['FAILED', { failure_kind: 'not_submitted' }, 'FAILED'],
    ] as const) {
      const { prisma, svc } = setup();
      const it = await item(prisma, svc);
      const c = await svc.claim(A, it.id);
      await drive(svc, A, c, armed);
      expireLease(prisma, it.id);
      await svc.recover('seeker1');
      await svc.transition(B, it.id, { attempt_id: c.attempt_id, seq: 5, to, detail } as any);
      expect(app(prisma).status).toBe(status);
    }
  });

  it('Check the page finds the form still filled: back to Submit once, only with that reason (live test 2 Dec 2026)', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    await drive(svc, A, c, armed);
    await svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 5, to: 'VERIFY', detail: { reason: 'easy_apply_unconfirmed' } });
    await expect(svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 6, to: 'AWAITING_SUBMIT' })).rejects.toThrow('Check the page');
    const back = await svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 6, to: 'AWAITING_SUBMIT', detail: { reason: 'recheck_page' } });
    expect(back).toMatchObject({ state: 'AWAITING_SUBMIT' });
    await svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 7, to: 'VERIFY', detail: { reason: 'easy_apply_unconfirmed' } });
    await expect(svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 8, to: 'AWAITING_SUBMIT', detail: { reason: 'recheck_page' } })).rejects.toThrow('Already checked once');
  });

  it('VERIFY cannot be cancelled, skipped or released from the web', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    await drive(svc, A, c, armed);
    await expect(svc.release('seeker1', it.id)).rejects.toThrow('settle it in the extension');
    await svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 5, to: 'VERIFY', detail: { reason: 'page_closed' } });
    for (const to of ['CANCELLED', 'SKIPPED'])
      await expect(svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 6, to } as any)).rejects.toThrow('Cannot move');
    await expect(svc.release('seeker1', it.id)).rejects.toThrow('settle it in the extension');
    expect(app(prisma).status).toBe('EXTENSION_ACTIVE');
  });

  it('VERIFY needs a reason', async () => {
    const { prisma, svc } = setup();
    const c = await svc.claim(A, (await item(prisma, svc)).id);
    await drive(svc, A, c, armed);
    await expect(svc.transition(A, c.id, { attempt_id: c.attempt_id, seq: 5, to: 'VERIFY' })).rejects.toThrow('reason');
  });

  it('heartbeat extends the lease (also when armed, so VERIFY does not fire); wrong attempt or device is refused', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    await drive(svc, A, c, armed);
    expireLease(prisma, it.id);
    await svc.heartbeat(A, it.id, c.attempt_id);
    await svc.recover('seeker1');
    expect(prisma.applyBatchItem.rows[0].state).toBe('AWAITING_SUBMIT');
    await expect(svc.heartbeat(A, it.id, 'old')).rejects.toThrow('Not the active attempt');
    await expect(svc.heartbeat(B, it.id, c.attempt_id)).rejects.toThrow('Not the active attempt');
  });

  it('heartbeat is rate limited per item', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    const c = await svc.claim(A, it.id);
    for (let i = 0; i < 6; i++) await svc.heartbeat(A, it.id, c.attempt_id);
    await expect(svc.heartbeat(A, it.id, c.attempt_id)).rejects.toThrow('Too many');
  });

  it('web release before arming frees the job; terminal items are untouched by recovery', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    await svc.claim(A, it.id);
    await svc.release('seeker1', it.id);
    expect(prisma.applyBatchItem.rows[0].state).toBe('CANCELLED');
    expect(app(prisma)).toBeUndefined();
    await svc.recover('seeker1');
    expect(prisma.applyBatchItem.rows[0].state).toBe('CANCELLED');
  });

  it('candidate data only for the device holding a live attempt', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    await expect(svc.assertWorking(A, it.id)).rejects.toThrow('Not the active attempt');
    await svc.claim(A, it.id);
    await expect(svc.assertWorking(A, it.id)).resolves.toBeDefined();
    await expect(svc.assertWorking(B, it.id)).rejects.toThrow('Not the active attempt');
  });
});

describe('"Was it sent?" answered on the web', () => {
  it('settles only an application that waits for it', async () => {
    const { prisma, svc } = setup();
    const it1 = await item(prisma, svc);
    await expect(svc.settleFromWeb('seeker1', it1.id, true)).rejects.toThrow('not waiting');
    const c = await svc.claim(A, it1.id);
    await drive(svc, A, c, armed);
    await svc.transition(A, it1.id, { attempt_id: c.attempt_id, seq: armed.length + 1, to: 'VERIFY', detail: { reason: 'user_unsure' } });
    expect(await svc.settleFromWeb('seeker1', it1.id, true)).toMatchObject({ state: 'SUBMITTED_ATTESTED' });
    // the web is not a browser: writing 'web' into the device id made Mongo refuse the whole update
    expect(prisma.applyBatchItem.rows.find((r: any) => r.id === it1.id)?.device_id).toBe(A.deviceId);
    await expect(svc.settleFromWeb('seeker1', it1.id, false)).rejects.toThrow('not waiting');
  });
});

describe('VERIFY: the seeker is told once per attempt', () => {
  const toVerify = async (svc: any, prisma: any, p = A) => {
    const it = await item(prisma, svc);
    const c = await svc.claim(p, it.id);
    await drive(svc, p, c, armed);
    return { it, c };
  };

  it('entering VERIFY marks the application and notifies exactly once, whatever replays', async () => {
    const { prisma, svc, bus } = setup();
    const { it, c } = await toVerify(svc, prisma);
    const send = () => svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 5, to: 'VERIFY', detail: { reason: 'user_unsure' } });
    await send();
    expect(app(prisma)).toMatchObject({ status: 'EXTENSION_ACTIVE', verify_attempt: c.attempt_id, needs_input: { reason: 'verify_submission' } });
    expect(bus.publish).toHaveBeenCalledTimes(1);
    const [seeker, n] = bus.publish.mock.calls[0];
    expect(seeker).toBe('seeker1');
    expect(n).toMatchObject({ kind: 'application', status: 'VERIFY', tone: 'warning', id: `app:${app(prisma).id}:VERIFY:${c.attempt_id}` });
    await send(); // client retry of the same transition
    await svc.recover('seeker1'); // reconciliation sweeps
    await svc.list(A);
    expect(bus.publish).toHaveBeenCalledTimes(1);
  });

  it('lease loss after arming also tells the seeker, once, even across repeated sweeps', async () => {
    const { prisma, svc, bus } = setup();
    const { it } = await toVerify(svc, prisma);
    expireLease(prisma, it.id);
    await svc.list(A);
    await svc.list(A);
    await svc.recover('seeker1');
    expect(bus.publish).toHaveBeenCalledTimes(1);
    expect(app(prisma).needs_input).toMatchObject({ reason: 'verify_submission' });
  });

  it('settling clears the flag; a new attempt that lands in VERIFY is a new notification', async () => {
    const { prisma, svc, bus } = setup();
    const { it, c } = await toVerify(svc, prisma);
    await svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 5, to: 'VERIFY', detail: { reason: 'x' } });
    await svc.transition(B, it.id, { attempt_id: c.attempt_id, seq: 6, to: 'FAILED', detail: { failure_kind: 'not_submitted' } });
    expect(app(prisma)).toMatchObject({ status: 'FAILED', needs_input: null, verify_attempt: null });
    // retry: new claim, arm, VERIFY again
    const c2 = await svc.claim(A, (await prisma.applyBatchItem.create({ data: { batch_id: 'b2', job_seeker_id: 'seeker1', job_id: jobId(1), provider: 'workable' } })).id);
    expect(app(prisma).verify_attempt).toBeNull();
    await drive(svc, A, c2, armed);
    await svc.transition(A, c2.id, { attempt_id: c2.attempt_id, seq: 5, to: 'VERIFY', detail: { reason: 'y' } });
    expect(bus.publish).toHaveBeenCalledTimes(2);
    const ids = bus.publish.mock.calls.map((x: any) => x[1].id);
    expect(new Set(ids).size).toBe(2);
  });

  it('attesting from VERIFY clears needs_input and sends nothing more', async () => {
    const { prisma, svc, bus } = setup();
    const { it, c } = await toVerify(svc, prisma);
    await svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 5, to: 'VERIFY', detail: { reason: 'x' } });
    await svc.transition(B, it.id, { attempt_id: c.attempt_id, seq: 6, to: 'SUBMITTED_ATTESTED' });
    expect(app(prisma)).toMatchObject({ status: 'SUBMITTED', needs_input: null });
    expect(bus.publish).toHaveBeenCalledTimes(1);
  });

  it('DTO shows the reason the client gave', async () => {
    const { prisma, svc } = setup();
    const { it, c } = await toVerify(svc, prisma);
    await svc.transition(A, it.id, { attempt_id: c.attempt_id, seq: 5, to: 'VERIFY', detail: { reason: 'page_closed' } });
    expect((await svc.list(A)).find((i: any) => i.id === it.id)!.verify_reason).toBe('page_closed');
  });
});

describe('a job held by an unlinked browser', () => {
  it('goes back to the queue so the browser linked now can take it, and is marked as not mine meanwhile', async () => {
    const { prisma, svc } = setup();
    const it = await item(prisma, svc);
    await svc.claim(A, it.id); // dev-A holds it, lease still valid
    const listB = await svc.list(B);
    expect(listB.find((x: any) => x.id === it.id)).toMatchObject({ state: 'CLAIMED', mine: false }); // A is still linked: B must not take it
    await prisma.extensionDevice.create({ data: { id: 'dev-A', job_seeker_id: 'seeker1', revoked_at: new Date(), expires_at: new Date(Date.now() + 1e9), idle_expires_at: new Date(Date.now() + 1e9) } });
    const after = await svc.list(B);
    expect(after.find((x: any) => x.id === it.id)).toMatchObject({ state: 'PENDING', mine: true });
  });
});

describe('createBatch: resume choices from the web review screen', () => {
  it('each item starts with the choice made per job, so the extension does not ask again', async () => {
    const { prisma, svc } = setup();
    const a = await addJob(prisma, 21);
    const b = await addJob(prisma, 22);
    await svc.createBatch('seeker1', [a.id, b.id], undefined, { [a.id]: 'tailored', [b.id]: 'profile' });
    const rows = await prisma.applyBatchItem.findMany({ where: {} });
    const choice = (id: string) => rows.find((r: any) => r.job_id === id)?.resume_choice;
    expect(choice(a.id)).toBe('tailored');
    expect(choice(b.id)).toBe('profile');
  });
});

it('a posting the company took down never reaches the queue and leaves the index', async () => {
  const { prisma, svc } = setup();
  const open = await addJob(prisma, 1);
  const gone = await addJob(prisma, 2);
  (probeListing as jest.Mock).mockImplementation(async (url: string) => url.endsWith('/2'));
  const r = await svc.createBatch('seeker1', [open.id, gone.id]);
  expect(r.items.map((i: any) => i.job_id)).toEqual([open.id]);
  expect(r.rejected).toEqual([{ job_id: gone.id, reason: 'closed' }]);
  expect(prisma.job.rows.find((j: any) => j.id === gone.id)?.expired_at).toBeInstanceOf(Date);
  (probeListing as jest.Mock).mockImplementation(async () => null);
});

describe('a round on hold, and CVs made ahead', () => {
  const tailored = async () => {
    const t = setup();
    (t.prisma as any).jobSeeker = { findUnique: async () => ({ extension_settings: { resumeMode: 'tailored', resumeReview: true } }) };
    (t.prisma as any).careerResume = model();
    const it = await item(t.prisma, t.svc);
    const row = t.prisma.applyBatchItem.rows[0]!;
    return { ...t, it, row };
  };
  it('the seeker setting decides the CV and the hold; the job waits for its CV, then for the OK, then goes', async () => {
    const { prisma, svc, it: i, row } = await tailored();
    expect(row).toMatchObject({ resume_choice: 'tailored', resume_state: 'waiting' });
    expect(prisma.applyBatch.rows[0]).toMatchObject({ hold: true });
    await expect(svc.claim(A, i.id)).rejects.toThrow('still being made');
    row.resume_state = 'ready';
    expect((await svc.list(A))[0]).toMatchObject({ held: 'review' });
    await expect(svc.claim(A, i.id)).rejects.toThrow('OK on its CV');
    await (prisma as any).careerResume.create({ data: { job_seeker_id: 'seeker1', job_id: i.job_id, approved: true } });
    expect((await svc.claim(A, i.id)).state).toBe('CLAIMED');
  });
  it('"Keep sending" and "Use my original" both let a job go without the OK', async () => {
    const a = await tailored();
    a.row.resume_state = 'ready';
    await a.svc.setHold('seeker1', false);
    expect((await a.svc.claim(A, a.it.id)).state).toBe('CLAIMED');
    const b = await tailored();
    b.row.resume_state = 'ready';
    await b.svc.chooseResume('seeker1', b.it.id, 'profile');
    expect((await b.svc.claim(A, b.it.id)).state).toBe('CLAIMED');
    await expect(b.svc.chooseResume('seeker1', b.it.id, 'tailored')).rejects.toThrow('already started');
  });
});

describe('questions answered on the web', () => {
  const asking = async () => {
    const t = setup();
    const it = await item(t.prisma, t.svc);
    const c = await t.svc.claim(A, it.id);
    await drive(t.svc, A, c, upToReview);
    await t.svc.setWaiting(it.id, { kind: 'ask', text: 'One question', questions: [{ id: 'notice', label: 'Notice period?', type: 'text' }, { id: 'extra', label: 'Anything else?', type: 'text', required: false }] });
    return { ...t, it };
  };
  it('keeps the question over the panel line, takes the answer, and stops asking when the run carries on', async () => {
    const { svc, it: i, prisma } = await asking();
    await svc.recordStop(A, i.id, { reason: 'questions', message: 'Needs your answer' });
    expect((prisma.applyBatchItem.rows[0] as any).waiting.kind).toBe('ask');
    expect(await svc.answerFromWeb('seeker1', i.id, [{ id: 'notice', value: ' 1 month ' }])).toEqual([{ id: 'notice', label: 'Notice period?', value: '1 month' }]);
    expect((await svc.list(A))[0]).toMatchObject({ web_answer: { answers: [{ id: 'notice' }] } });
    await svc.setWaiting(i.id, null); // a start: the run has not used them yet
    const [kept] = await svc.list(A);
    expect(kept.web_answer).toMatchObject({ answers: [{ id: 'notice' }] });
    await svc.usedWebAnswer(A, i.id, (kept.web_answer as any).at); // the panel handed them to the run
    expect((await svc.list(A))[0].web_answer).toBeNull();
    await expect(svc.answerFromWeb('seeker1', i.id, [{ id: 'notice', value: 'x' }])).rejects.toThrow('not waiting');
  });
  it('refuses a missing required answer and another seeker', async () => {
    const { svc, it: i } = await asking();
    await expect(svc.answerFromWeb('seeker1', i.id, [{ id: 'extra', value: 'hi' }])).rejects.toThrow('Notice period?');
    await expect(svc.answerFromWeb('seeker2', i.id, [{ id: 'notice', value: 'x' }])).rejects.toThrow('not found');
  });
});

describe('a stopped job, acted on from Plato (owner, 24 Dec)', () => {
  const stoppedOn = async (reason = 'server-error', message = 'Plato could not start on this page.') => {
    const t = setup();
    const it = await item(t.prisma, t.svc);
    await drive(t.svc, A, await t.svc.claim(A, it.id), upToReview);
    await t.svc.setWaiting(it.id, null); // a run started
    await t.svc.recordStop(A, it.id, { reason, message });
    const row = () => t.prisma.applyBatchItem.rows[0] as any;
    return { ...t, it, row };
  };
  it('a cleared stop is really empty, so the next stop writes its reason (Prisma stores { unset: true } as a value)', async () => {
    const { svc, it: i, row } = await stoppedOn();
    expect(row().waiting).toMatchObject({ kind: 'stop', text: 'Plato could not start on this page.' });
    await svc.setWaiting(i.id, null);
    expect([row().waiting, row().web_answer]).toEqual([null, null]);
    // a row written before the fix reads as empty too, and gets its last stop's words once the batch looped
    row().waiting = { unset: true };
    row().web_answer = { unset: true };
    expect((await svc.list(A))[0].web_answer).toBeNull();
    expect(await svc.markLooped(A, [i.id])).toEqual({ looped: 1 });
    expect(row().waiting).toMatchObject({ kind: 'stop', text: 'Plato could not start on this page.', looped: true });
  });
  it('"Try again" goes to the browser once; the next run clears it', async () => {
    const { svc, it: i, row } = await stoppedOn('captcha', 'The site asks for a human check.');
    await expect(svc.continueFromWeb('seeker2', i.id)).rejects.toThrow('not found');
    await expect(svc.continueFromWeb('seeker1', i.id, true)).rejects.toThrow('not waiting'); // nothing was checked: never a Submit
    await svc.continueFromWeb('seeker1', i.id);
    const wa = (await svc.list(A))[0].web_answer!;
    expect(wa).toMatchObject({ answers: [], go: true });
    expect(wa.submit).toBeUndefined();
    await svc.usedWebAnswer(A, i.id, wa.at);
    expect([row().waiting, row().web_answer]).toEqual([null, null]);
    await expect(svc.continueFromWeb('seeker1', i.id)).rejects.toThrow('not waiting');
  });
  it('"Send it" only for a form whose answers wait to be checked; questions and VERIFY have their own way', async () => {
    const { svc, it: i, row } = await stoppedOn();
    await svc.setWaiting(i.id, { kind: 'review', text: 'Look at the answers.' });
    await expect(svc.continueFromWeb('seeker1', i.id)).rejects.toThrow('not waiting');
    await svc.continueFromWeb('seeker1', i.id, true);
    expect(row().web_answer).toMatchObject({ go: true, submit: true });
    for (const w of [{ kind: 'ask' as const, text: 'Notice?' }]) {
      await svc.setWaiting(i.id, w);
      await expect(svc.continueFromWeb('seeker1', i.id)).rejects.toThrow('not waiting');
    }
  });
});

describe('the finished batch: each question once, one answer for every form that asked it', () => {
  const two = async () => {
    const t = setup();
    const a = await item(t.prisma, t.svc, 1);
    const b = await item(t.prisma, t.svc, 2);
    for (const it of [a, b]) await drive(t.svc, A, await t.svc.claim(A, it.id), upToReview);
    await t.svc.setWaiting(a.id, { kind: 'ask', text: 'Two questions', questions: [{ id: 'n1', label: 'Notice period?', type: 'choice', options: ['2 weeks', '1 month'] }, { id: 'v1', label: 'Need a visa?', type: 'boolean' }] });
    await t.svc.setWaiting(b.id, { kind: 'ask', text: 'One question', questions: [{ id: 'x9', label: 'notice  period', type: 'choice', options: ['1 month', '2 weeks'] }] });
    return { ...t, a, b };
  };
  const row = (prisma: any, id: string) => prisma.applyBatchItem.rows.find((r: any) => r.id === id);
  it('nothing is asked before the batch looped; then each question once, with every form that asked it', async () => {
    const { svc, a, b } = await two();
    expect(await svc.roundQuestions('seeker1', 0, 5)).toMatchObject({ finished: false, questions: { total: 0 } });
    expect(await svc.markLooped(A, [a.id, b.id, 'not-an-id'])).toEqual({ looped: 2 });
    const r = await svc.roundQuestions('seeker1', 0, 5);
    expect(r).toMatchObject({ finished: true, counts: { total: 2, sent: 0, waiting: 2 }, questions: { total: 2 }, site: { total: 0 } });
    expect(r.questions.items[0]).toMatchObject({ label: 'Notice period?', type: 'choice' });
    expect(r.questions.items[0].asked_by.map((x: any) => x.item_id)).toEqual([a.id, b.id]);
    expect((await svc.roundQuestions('seeker1', 1, 1)).questions.items.map((q: any) => q.label)).toEqual(['Need a visa?']); // paged
  });
  it('one job at a time: only the questions its form asked, and every job with how many it has left', async () => {
    const { svc, a, b } = await two();
    await svc.markLooped(A, [a.id, b.id]);
    const one = await svc.roundQuestions('seeker1', 0, 5, b.id);
    expect(one.questions).toMatchObject({ total: 1, items: [{ label: 'Notice period?' }] });
    expect(one.questions.items[0].asked_by.map((x: any) => x.item_id)).toEqual([a.id, b.id]); // the answer still goes to both
    expect(one.jobs.map((j: any) => [j.item_id, j.questions])).toEqual([[a.id, 2], [b.id, 1]]);
    expect((await svc.roundQuestions('seeker1', 0, 5, 'not-an-id')).questions.total).toBe(0);
  });
  it('the web answer goes to both forms: the one with all its answers carries on, the other waits for the rest', async () => {
    const { svc, prisma, a, b } = await two();
    await svc.markLooped(A, [a.id, b.id]);
    const key = (await svc.roundQuestions('seeker1', 0, 5)).questions.items[0].key;
    expect(await svc.answerGroup('seeker1', key, ' 1 month ', true)).toEqual({ label: 'Notice period?', done: [b.id] });
    expect(row(prisma, b.id).web_answer.answers).toEqual([{ id: 'x9', label: 'notice  period', value: '1 month' }]);
    expect(row(prisma, a.id).web_answer).toBeFalsy();
    expect(row(prisma, a.id).waiting.given).toEqual([{ id: 'n1', value: '1 month' }]);
    expect((await svc.roundQuestions('seeker1', 0, 5)).questions.items.map((q: any) => q.label)).toEqual(['Need a visa?']);
    await expect(svc.answerGroup('seeker1', 'no such question', 'x', true)).rejects.toThrow('No form');
  });
  it('a panel answer is kept on the form but not sent to the browser; skip cancels the jobs on the server', async () => {
    const { svc, prisma, a, b } = await two();
    const key = (await svc.markLooped(A, [a.id, b.id]), await svc.roundQuestions('seeker1', 0, 5)).questions.items[0].key;
    expect((await svc.answerGroup('seeker1', key, '2 weeks', false)).done).toEqual([b.id]);
    expect(row(prisma, b.id).web_answer).toBeFalsy();
    expect(row(prisma, b.id).waiting.given).toEqual([{ id: 'x9', value: '2 weeks' }]);
    const visa = (await svc.roundQuestions('seeker1', 0, 5)).questions.items.find((q: any) => q.label === 'Need a visa?')!.key;
    expect(await svc.skipGroup('seeker1', visa)).toEqual({ skipped: 1 });
    expect(row(prisma, a.id).state).toBe('CANCELLED'); // no browser can claim, arm or send it now
    await expect(svc.claim(A, a.id)).rejects.toThrow('CANCELLED');
  });
  it('web answers no run used survive a start and a new claim; used once, they go', async () => {
    const { svc, prisma, a, b } = await two();
    await svc.markLooped(A, [a.id, b.id]);
    const key = (await svc.roundQuestions('seeker1', 0, 5)).questions.items[0].key;
    await svc.answerGroup('seeker1', key, '1 month', true);
    const at = row(prisma, b.id).web_answer.at;
    await svc.setWaiting(b.id, null); // the reloaded panel started the job over
    expect(row(prisma, b.id).web_answer.answers).toHaveLength(1);
    expect((await svc.list(A)).find((i: any) => i.id === a.id)!.given).toEqual([{ id: 'n1', value: '1 month' }]); // the panel skips what the web answered
    expect(await svc.usedWebAnswer(A, b.id, 'another time')).toEqual({ used: false });
    expect(await svc.usedWebAnswer(A, b.id, at)).toEqual({ used: true });
    expect(row(prisma, b.id).web_answer).toBeFalsy();
    expect(row(prisma, b.id).waiting).toBeFalsy();
  });
  it('a work permit or a salary answer holds for one country (and currency) only', () => {
    const visa = { label: 'Are you authorized to work here?', type: 'boolean' };
    expect(questionKey(visa, { country: 'EG' })).not.toBe(questionKey(visa, { country: 'AE' }));
    const pay = { label: 'Expected salary', type: 'text' };
    expect(questionKey(pay, { country: 'EG', currency: 'EGP' })).not.toBe(questionKey(pay, { country: 'EG', currency: 'USD' }));
    for (const label of ['Are you legally allowed to work in this country?', 'Are you eligible to work here?', 'Expected CTC', 'Expected remuneration', 'Monthly package expectation', 'هل تحتاج إلى تأشيرة؟', 'الراتب المتوقع'])
      expect(questionKey({ label, type: 'text' }, { country: 'EG', currency: 'EGP' })).not.toBe(questionKey({ label, type: 'text' }, { country: 'SA', currency: 'SAR' }));
    const notice = { label: 'Notice period?', type: 'text' };
    expect(questionKey(notice, { country: 'EG' })).toBe(questionKey(notice, { country: 'AE' }));
  });
  it('a job waiting on the job site is listed apart, with what it waits for', async () => {
    const t = setup();
    const a = await item(t.prisma, t.svc, 1);
    await drive(t.svc, A, await t.svc.claim(A, a.id), upToReview);
    await t.svc.recordStop(A, a.id, { reason: 'captcha', message: 'The site asks for a human check.' });
    await t.svc.markLooped(A, [a.id]);
    expect((await t.svc.roundQuestions('seeker1', 0, 5)).site).toMatchObject({ total: 1, items: [{ item_id: a.id, kind: 'captcha', text: expect.stringContaining('check that you’re a person') as string }] }); // the plain words, the same as the board's
  });
});

describe('tokens that cover only part of a batch', () => {
  afterEach(() => (tokens = null));
  it('starts nothing until the seeker was told; then only the jobs covered, after the ones already in line', async () => {
    const { prisma, svc } = setup();
    for (const n of [1, 2, 3, 4]) await addJob(prisma, n);
    const ids = [1, 2, 3].map(jobId);
    tokens = { balance: 1300, each: 600 };
    const e: any = await svc.createBatch('seeker1', ids).catch((x: unknown) => x);
    expect(e.getResponse()).toMatchObject({ code: 'tokens_cover_part', jobs: 3, covers: 2, inLine: 0, needed: 1800, balance: 1300 });
    expect([prisma.applyBatch.rows.length, prisma.applyBatchItem.rows.length]).toEqual([0, 0]);

    const go = (list: string[], covered?: boolean) => svc.createBatch('seeker1', list, undefined, undefined, undefined, undefined, undefined, covered);
    const r = await go(ids, true);
    expect(r.items.map((i: any) => i.job_id)).toEqual(ids.slice(0, 2));
    expect(r.rejected).toEqual([{ job_id: ids[2], reason: 'tokens' }]);

    // the two in line spend the rest first
    const e2: any = await go([jobId(4)]).catch((x: unknown) => x);
    expect(e2.getResponse()).toMatchObject({ covers: 0, inLine: 2 });
    expect((await go([jobId(4)], true)).items).toEqual([]);
    tokens = { balance: 1800, each: 600 };
    expect((await go([jobId(4)])).items).toHaveLength(1); // enough: no question
  });
});
