import { extensionProgress } from './progress';

const item = (id: string, state: string, extra: any = {}) => ({
  id,
  job_id: 'j' + id,
  state,
  updated_at: new Date(),
  detail: null,
  ...extra,
});

describe('extensionProgress', () => {
  it('buckets states, names the jobs, says whether a linked browser is online', async () => {
    const prisma: any = {
      applyBatchItem: {
        findMany: async () => [
          item('1', 'REVIEW'),
          item('2', 'NEEDS_USER', {
            waiting: {
              kind: 'stop',
              text: 'Needs your answer: Salary',
              looped: true,
            },
          }),
          item('3', 'SUBMITTED_CONFIRMED'),
          item('4', 'PENDING'),
          item('5', 'PENDING'),
          item('6', 'SKIPPED'),
          item('7', 'REVIEW', {
            waiting: { kind: 'ask', text: 'Notice period?' },
          }),
        ],
      },
      job: {
        findMany: async () => [{ id: 'j2', title: 'Dev', company: 'Acme' }],
      },
      jobApplication: { findMany: async () => [{ id: 'a3', job_id: 'j3' }] },
      extensionDevice: {
        findMany: async () => [
          { last_used_at: new Date() },
          { last_used_at: new Date(Date.now() - 3600_000) },
        ],
      },
    };
    const p = await extensionProgress(prisma, 's1');
    // 7 asked mid-batch: nothing is asked until the batch looped every job, so it reads as working (owner, 23 Dec)
    expect(p.counts).toEqual({
      waiting: 2,
      working: 2,
      needsYou: 1,
      submitted: 1,
      failed: 0,
      skipped: 1,
    });
    expect(p.active).toBe(3);
    expect(p.recent.find((r) => r.id === '7')).toMatchObject({
      stage: 'working',
      note: null,
    });
    expect(p.online).toBe(true);
    expect(p.recent.find((r) => r.id === '2')).toMatchObject({
      title: 'Dev',
      company: 'Acme',
      note: 'Plato stopped on a step it can’t do alone. Nothing was sent. Look at the job’s tab, then press Try again on Plato, or skip the job.', // the seeker's words (need-text.ts)
    });
    // Cards link to the application for the same (seeker, job); items without one stay unlinked.
    expect(p.recent.find((r) => r.id === '3')?.application_id).toBe('a3');
    expect(p.recent.find((r) => r.id === '1')?.application_id).toBeNull();
  });

  it('offline when no linked browser spoke recently', async () => {
    const prisma: any = {
      applyBatchItem: { findMany: async () => [] },
      job: { findMany: async () => [] },
      extensionDevice: {
        findMany: async () => [
          { last_used_at: new Date(Date.now() - 600_000) },
        ],
      },
    };
    expect(await extensionProgress(prisma, 's1')).toMatchObject({
      online: false,
      linked: true,
      active: 0,
    });
  });
});
