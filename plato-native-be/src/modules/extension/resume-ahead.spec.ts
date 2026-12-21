import { ResumeAheadService } from './resume-ahead.service';
import { fakePrisma, model } from './testing/fake-prisma';

const setup = (build: (jobId: string) => Promise<unknown>) => {
  const prisma: any = { ...fakePrisma(), careerResume: model() };
  prisma.job.findUniqueOrThrow = prisma.job.findUnique;
  const add = (n: number, x: object = {}) =>
    prisma.applyBatchItem.create({
      data: {
        job_seeker_id: 's1',
        job_id: `j${n}`,
        resume_choice: 'tailored',
        resume_state: 'waiting',
        ...x,
      },
    });
  const forSeekerJob = jest.fn((_s: string, jobId: string) => build(jobId));
  return {
    prisma,
    add,
    forSeekerJob,
    svc: new ResumeAheadService(prisma, { forSeekerJob } as any),
  };
};
const states = (prisma: any) =>
  prisma.applyBatchItem.rows.map((r: any) => r.resume_state);

it('makes each waiting CV once, at most three at a time, even when kicked twice', async () => {
  let now = 0;
  let most = 0;
  const { prisma, add, svc, forSeekerJob } = setup(async () => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 2));
    now--;
    return { status: 'built' };
  });
  for (let n = 1; n <= 7; n++) await add(n);
  await Promise.all([svc.kick('s1'), svc.kick('s1')]);
  expect(forSeekerJob).toHaveBeenCalledTimes(7);
  expect(most).toBe(3);
  expect(new Set(states(prisma))).toEqual(new Set(['ready']));
});

it('a failed build frees the job, a saved CV is reused, and a cut-off one is picked up again', async () => {
  const { prisma, add, svc, forSeekerJob } = setup(async (id) => {
    if (id === 'j1') throw new Error('model down');
    return { status: 'built' };
  });
  await add(1);
  await add(2);
  await add(3, { resume_state: 'tailoring' }); // the server restarted in the middle of it
  await add(4, { state: 'CANCELLED' });
  await prisma.careerResume.create({
    data: { job_seeker_id: 's1', job_id: 'j2', approved: true },
  });
  await svc.kick('s1');
  expect(states(prisma)).toEqual(['failed', 'ready', 'ready', 'waiting']);
  expect(forSeekerJob.mock.calls.map((c) => c[1]).sort()).toEqual(['j1', 'j3']);
});
