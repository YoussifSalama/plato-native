import { ApplicationsBoardService } from './applications-board.service';
import { fakePrisma, model } from '../extension/testing/fake-prisma';

const S = 's1';
const setup = async () => {
  const prisma: any = { ...fakePrisma(), careerResume: model() };
  const batch = await prisma.applyBatch.create({
    data: { job_seeker_id: S, hold: true },
  });
  const job = (n: number) =>
    prisma.job.create({ data: { title: `Role ${n}`, company: `Co ${n}` } });
  const add = async (n: number, state: string, x: object = {}) => {
    const j = await job(n);
    return prisma.applyBatchItem.create({
      data: {
        job_seeker_id: S,
        batch_id: batch.id,
        job_id: j.id,
        state,
        updated_at: new Date(),
        ...x,
      },
    });
  };
  const app = async (n: number, status: string, x: object = {}) => {
    const j = await job(n);
    return prisma.jobApplication.create({
      data: { job_seeker_id: S, job_id: j.id, status, ...x },
    });
  };
  return { prisma, add, app, svc: new ApplicationsBoardService(prisma) };
};

it('every job is in one column only, queued web jobs included, and a retried one leaves "did not go through"', async () => {
  const { add, app, svc, prisma } = await setup();
  await add(1, 'PENDING');
  const asking = await add(2, 'REVIEW', {
    waiting: { kind: 'ask', text: 'Notice period?', questions: [] },
  });
  await prisma.jobApplication.create({
    data: {
      job_seeker_id: S,
      job_id: asking.job_id,
      status: 'EXTENSION_ACTIVE',
    },
  });
  await app(3, 'SUBMITTED', { submitted_at: new Date() });
  const failed = await app(4, 'FAILED', { error: 'Closed' });
  await app(5, 'NEEDS_INPUT', { needs_input: { message: 'Your phone?' } });
  let b = await svc.board(S, 10);
  expect([b.progress, b.needs, b.sent, b.failed].map((g) => g.total)).toEqual([
    1, 2, 1, 1,
  ]);
  // the seeker's words, never the run's own (need-text.ts)
  expect(b.needs.items.map((i) => i.need?.text).sort()).toEqual([
    'The form asks something Plato can’t answer from your profile. Answer it on Plato and Plato finishes the form.',
    'Your phone?',
  ]);
  expect(b.failed.items[0]).toMatchObject({ title: 'Role 4', error: 'Closed' });
  await add(9, 'PENDING', { job_id: failed.job_id }); // tried again
  b = await svc.board(S, 10);
  expect([b.progress.total, b.failed.total]).toEqual([2, 0]);
});

it('live: one round with its counts, its CVs, and the ones waiting for the OK', async () => {
  const { add, svc, prisma } = await setup();
  const t = { resume_choice: 'tailored' };
  await add(1, 'SUBMITTED_CONFIRMED', { ...t, resume_state: 'ready' });
  await add(2, 'FILLING', { ...t, resume_state: 'ready' });
  const ready = await add(3, 'PENDING', { ...t, resume_state: 'ready' });
  await add(4, 'PENDING', { ...t, resume_state: 'tailoring' });
  let r = await svc.live(S, 0, 10);
  expect(r).toMatchObject({
    running: true,
    hold: true,
    counts: { total: 4, sent: 1, working: 1, ready: 1, tailoring: 1 },
    cvs: { total: 4, ready: 3, to_check: 1 },
  });
  expect(r.items[0].stage).toBe('working');
  await prisma.careerResume.create({
    data: { job_seeker_id: S, job_id: ready.job_id, approved: true },
  });
  r = await svc.live(S, 0, 10);
  expect(r.cvs.to_check).toBe(0);
});

it('live: `job` asks for the page that job is on, `only` keeps the CVs Plato made', async () => {
  const { add, svc } = await setup();
  for (const n of [1, 2, 3])
    await add(n, 'PENDING', {
      resume_choice: 'tailored',
      resume_state: 'ready',
    });
  const last = await add(4, 'PENDING', {
    resume_choice: 'tailored',
    resume_state: 'ready',
  });
  await add(5, 'PENDING', { resume_choice: 'profile' });
  const r = await svc.live(S, 0, 2, 'cvs', last.job_id);
  expect(r).toMatchObject({ skip: 2 });
  expect(r.items.map((i) => i.job_id)).toContain(last.job_id);
  const all = await svc.live(S, 0, 10, 'cvs');
  expect(all.items).toHaveLength(4);
});

it('row: one application as the list shows it, with its open run; another seeker’s is not found', async () => {
  const { prisma, add, app, svc } = await setup();
  const sent = await app(1, 'SUBMITTED', { submitted_at: new Date() });
  expect(await svc.row(S, sent.id)).toMatchObject({
    stage: 'sent',
    title: 'Role 1',
  });
  const run = await add(2, 'REVIEW', {
    waiting: { kind: 'ask', text: 'Notice period?', questions: [] },
  });
  const open = await prisma.jobApplication.create({
    data: { job_seeker_id: S, job_id: run.job_id, status: 'EXTENSION_ACTIVE' },
  });
  expect(await svc.row(S, open.id)).toMatchObject({
    stage: 'needs',
    item_id: run.id,
    need: { kind: 'ask', text: 'The form asks something Plato can’t answer from your profile. Answer it on Plato and Plato finishes the form.' },
  });
  expect(await svc.row('someone-else', sent.id)).toBeNull();
});

it('nothing is asked mid-batch: with the browser working, a question shows only once its batch looped every job', async () => {
  const { add, svc, prisma } = await setup();
  await prisma.extensionDevice.create({
    data: { job_seeker_id: S, revoked_at: null, last_used_at: new Date() },
  });
  const asking = await add(1, 'REVIEW', {
    waiting: { kind: 'ask', text: 'Notice period?', questions: [] },
  });
  await add(2, 'VERIFY');
  let b = await svc.board(S, 10);
  expect(b.progress.items.map((i) => [i.title, i.step])).toEqual([
    ['Role 1', 'Filling the form'],
  ]);
  expect(b.needs.items.map((i) => i.title)).toEqual(['Role 2']); // "was it sent?" is not a question of the batch
  asking.waiting = { ...asking.waiting, looped: true };
  b = await svc.board(S, 10);
  // asked once on top of the page (round/questions), not again as its own card; the progress column lets it go
  expect(b.needs.items.map((i) => i.title)).toEqual(['Role 2']);
  expect(b.progress.total).toBe(0);
  expect((await svc.live(S, 0, 10)).counts).toMatchObject({
    needs: 2,
    working: 0,
  });
});

it('a skipped job has its own group: "Skip" leaves only a cancelled item; retried, it leaves; sent, it never shows there', async () => {
  const { add, app, svc } = await setup();
  const skip = await add(1, 'CANCELLED', { updated_at: new Date(2) });
  await add(1, 'CANCELLED', { job_id: skip.job_id, updated_at: new Date(1) }); // skipped twice: one row
  await app(2, 'SKIPPED', { error: 'Closed', updated_at: new Date(3) });
  const sent = await app(3, 'SUBMITTED', { submitted_at: new Date() });
  await add(3, 'CANCELLED', { job_id: sent.job_id });
  let b = await svc.board(S, 10);
  expect(b.skipped.total).toBe(2);
  expect(b.skipped.items.map((i) => [i.title, i.stage, i.error])).toEqual([
    ['Role 2', 'skipped', 'Closed'],
    ['Role 1', 'skipped', 'Skipped before Submit. Nothing was sent.'],
  ]);
  expect(b.failed.total).toBe(0);
  expect((await svc.list(S, 'skipped', 1, 1)).items).toHaveLength(1);
  await add(1, 'PENDING', { job_id: skip.job_id }); // applied again
  b = await svc.board(S, 10);
  expect([b.skipped.total, b.progress.total]).toEqual([1, 1]);
});

it('a stopped job always says why; its browser gone, it still needs the seeker; "Try again" given, it does not ask again', async () => {
  const { add, svc, prisma } = await setup();
  const stop = { kind: 'stop', text: 'The page never loaded.', looped: true };
  const a = await add(1, 'PENDING', { waiting: stop }); // the lease ran out while it waited
  await add(2, 'REVIEW', { waiting: { unset: true }, web_answer: { unset: true } }); // an old row: nothing is asked
  const review = { fields: [{ label: 'City', value: 'Cairo' }] };
  await add(3, 'AWAITING_SUBMIT', { waiting: { kind: 'review', text: 'Look at the answers.', looped: true }, detail: { review } });
  await add(4, 'REVIEW', { waiting: { kind: 'ask', text: 'Notice?', looped: true, questions: [{ id: 'n', label: 'Notice?', type: 'text' }] } });
  let b = await svc.board(S, 10);
  expect(b.needs.items.map((i) => i.need?.text).sort()).toEqual([
    'Plato stopped on a step it can’t do alone. Nothing was sent. Look at the job’s tab, then press Try again on Plato, or skip the job.',
    'The form is filled. Check Plato’s answers on Plato, then Plato sends it.',
  ]);
  expect(b.needs.items.find((i) => i.need?.kind === 'review')?.need).toMatchObject({ review });
  expect((await svc.list(S, 'needs', 0, 10, undefined, true)).total).toBe(3); // the activity panel: the question too
  // the counts are every job that needs the seeker, whichever way the needs group lists them (web: 2 cards + the
  // question box on top; the extension panel, each: all 3), so both say "Needs you 3"
  expect(b.counts.needs).toBe(3);
  const each = await svc.board(S, 10, true);
  expect([each.needs.total, each.counts]).toEqual([3, b.counts]);
  await prisma.applyBatchItem.update({ where: { id: a.id }, data: { web_answer: { answers: [], go: true, at: 't' } } });
  b = await svc.board(S, 10);
  expect(b.needs.items.map((i) => i.need?.kind)).toEqual(['review']);
});

it('every row carries the chip Plato shows and the error code of a server problem (the extension panel shows the same)', async () => {
  const { add, app, svc } = await setup();
  const at = new Date().toISOString();
  await add(1, 'NEEDS_USER', {
    waiting: { kind: 'stop', text: 'raw words SUBMIT_READY', looped: true, at },
    detail: { stops: [{ at, reason: 'server-error', code: 'PL-SRV234', message: 'HTTP 500' }] },
  });
  await app(2, 'FAILED', { failure_kind: 'closed', error: 'The posting is closed.' });
  await app(3, 'FAILED', { error: 'Plato could not finish it. Error code: PL-FAL567' });
  const b = await svc.board(S, 10);
  expect(b.needs.items[0]).toMatchObject({ label: 'Needs you', code: 'PL-SRV234' });
  expect(b.needs.items[0].need?.text).toMatch(/^Plato’s server had a problem.*Error code: PL-SRV234\.$/);
  expect(b.failed.items.map((r) => [r.label, r.code]).sort()).toEqual([
    ["Didn't go through", 'PL-FAL567'],
    ['Posting closed', null],
  ]);
  expect(b.counts).toEqual({ progress: 0, needs: 1, sent: 0, failed: 2, skipped: 0 });
});
