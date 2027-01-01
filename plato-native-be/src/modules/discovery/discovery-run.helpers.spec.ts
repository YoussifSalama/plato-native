import { JobSource } from '@prisma/client';
import {
  allSourcesFailed,
  applyAtsResult,
  applyFeedsResult,
  fitPercent,
  initialProgress,
  matchLabel,
  toMatchPercent,
} from './discovery-run.helpers';
import { mergeDiscoveryQuery } from './query-merge';
import { DiscoveryService } from './discovery.service';

// ESM-only packages this Jest setup does not load; startRun's guard needs none of them
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { DiscoveryQuery, NormalizedJob } from './adapters/types';

const base: DiscoveryQuery = {
  titles: ['Backend Engineer'],
  locations: ['Cairo, Egypt'],
  countries: ['EG'],
  remoteTypes: ['remote'],
  jobTypes: ['full_time'],
  industries: [],
  yearsExperience: '3-5',
  willingToRelocate: false,
  visaSponsorshipRequired: false,
};

const job = (source: JobSource): NormalizedJob =>
  ({ source, external_id: 'x', title: 't', company: 'c', url: 'u' }) as never;

describe('mergeDiscoveryQuery', () => {
  it('lets chat overrides win and dedupes', () => {
    const q = mergeDiscoveryQuery(base, {
      titles: ['Full Stack Developer', 'Backend Engineer', 'Backend Engineer'],
    });
    expect(q.titles).toEqual(['Full Stack Developer', 'Backend Engineer']);
    expect(q.locations).toEqual(base.locations);
  });

  it('treats empty arrays as not specified', () => {
    expect(mergeDiscoveryQuery(base, { titles: [] }).titles).toEqual(
      base.titles,
    );
  });
});

describe('run progress reducers', () => {
  it('fans the ATS result out into workable + lever counts', () => {
    const p = applyAtsResult(initialProgress(), {
      status: 'fulfilled',
      value: [job('WORKABLE'), job('LEVER'), job('LEVER')],
    });
    expect(p.sources.workable).toEqual({ status: 'DONE', fetched: 1 });
    expect(p.sources.lever).toEqual({ status: 'DONE', fetched: 2 });
    expect(p.sources.index.status).toBe('RUNNING');
  });

  it('records failures and detects total failure', () => {
    let p = applyAtsResult(initialProgress(['REMOTIVE']), {
      status: 'rejected',
      reason: new Error('boom'),
    });
    expect(p.sources.lever).toEqual({
      status: 'FAILED',
      fetched: 0,
      error: 'boom',
    });
    expect(allSourcesFailed(p)).toBe(false);
    p = applyFeedsResult(p, { status: 'rejected', reason: 'x' });
    expect(allSourcesFailed(p)).toBe(true);
  });

  it('gives each feed that ran its own card and skips the rest', () => {
    const p0 = initialProgress(['REMOTIVE', 'JOBICY']);
    expect(Object.keys(p0.sources)).toEqual(
      expect.arrayContaining(['remotive', 'jobicy']),
    );
    expect(p0.sources.adzuna).toBeUndefined();
    const p = applyFeedsResult(p0, {
      status: 'fulfilled',
      value: {
        jobs: [job('REMOTIVE'), job('REMOTIVE')],
        failed: { JOBICY: 'blocked' },
      },
    });
    expect(p.sources.remotive).toEqual({ status: 'DONE', fetched: 2 });
    expect(p.sources.jobicy).toEqual({
      status: 'FAILED',
      fetched: 0,
      error: 'blocked',
    });
    expect(p.sources.adzuna).toBeUndefined();
  });
});

describe('toMatchPercent / matchLabel', () => {
  it('normalizes to the best score and clamps', () => {
    expect(toMatchPercent(9.5, 10)).toBe(95);
    expect(toMatchPercent(null, 10)).toBe(0);
    expect(toMatchPercent(5, 0)).toBe(0);
    expect(toMatchPercent(12, 10)).toBe(100);
  });

  it('labels tiers', () => {
    expect(matchLabel(95)).toBe('Excellent match');
    expect(matchLabel(80)).toBe('Strong match');
    expect(matchLabel(40)).toBe('Match');
  });
});

describe('one running search per seeker', () => {
  it('a second start while one runs is a 409 naming the running search, before any AI or write', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValue({ id: 'run1', thread_id: 'th1' });
    const svc = new (
      DiscoveryService as unknown as new (...a: unknown[]) => DiscoveryService
    )({
      discoveryRun: { findFirst, updateMany: () => Promise.resolve() },
    });
    const buildQuery = jest.spyOn(svc, 'buildQuery');
    const err = (await svc
      .startRun('s1', { titles: ['x'] }, 'th2')
      .catch((e: unknown) => e)) as {
      getStatus(): number;
      getResponse(): unknown;
    };
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toMatchObject({
      code: 'search_running',
      runId: 'run1',
      threadId: 'th1',
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { job_seeker_id: 's1', status: 'RUNNING' },
      }),
    );
    expect(buildQuery).not.toHaveBeenCalled();
  });
});

describe('index-only search (outside sources off)', () => {
  it('shows only the index card and fails only when the index fails', () => {
    const p = initialProgress([], false);
    expect(Object.keys(p.sources)).toEqual(['index']);
    expect(allSourcesFailed(p)).toBe(false);
    expect(
      allSourcesFailed({
        ...p,
        sources: { ...p.sources, index: { status: 'FAILED', fetched: 0 } },
      }),
    ).toBe(true);
  });
});

describe('fitPercent / fit labels', () => {
  it('shows the absolute fit; the old relative % only for rows without one', () => {
    expect(fitPercent({ fit_score: 64, match_score: 9.5 }, 10)).toBe(64);
    expect(fitPercent({ fit_score: 0, match_score: 9.5 }, 10)).toBe(0);
    expect(fitPercent({ fit_score: null, match_score: 9.5 }, 10)).toBe(95);
    expect(fitPercent(undefined, 10)).toBe(0);
  });
  it('85 and up excellent, 70 and up strong', () => {
    expect(matchLabel(85)).toBe('Excellent match');
    expect(matchLabel(84)).toBe('Strong match');
    expect(matchLabel(70)).toBe('Strong match');
    expect(matchLabel(69)).toBe('Match');
  });
});
