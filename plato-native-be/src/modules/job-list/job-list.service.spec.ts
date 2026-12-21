/* eslint-disable @typescript-eslint/no-unsafe-member-access -- mocked Prisma */
import { JobListService } from './job-list.service';

// /jobs/<threadId> for a search that is not the seeker's (another seeker's, deleted, never run): no jobs.
// It used to list every one of the seeker's matches, as if no search were picked.
describe('JobListService.list with a search id', () => {
  const make = (runIds: string[]) => {
    const discovery = {
      runIdsForThread: jest.fn().mockResolvedValue(runIds),
      getMatches: jest.fn().mockResolvedValue({ total: 7, items: [] }),
    };
    return {
      discovery,
      svc: new JobListService(
        discovery as never,
        {} as never,
        { mayBeClosed: () => Promise.resolve(new Set()) } as never,
      ),
    };
  };

  it('lists nothing for a search with no runs of this seeker', async () => {
    const { discovery, svc } = make([]);
    await expect(svc.list('s1', { threadId: 'other' })).resolves.toEqual({
      total: 0,
      items: [],
    });
    expect(discovery.runIdsForThread).toHaveBeenCalledWith('s1', 'other');
    expect(discovery.getMatches).not.toHaveBeenCalled();
  });

  it("lists the search's own matches otherwise", async () => {
    const { discovery, svc } = make(['r1']);
    await expect(svc.list('s1', { threadId: 'mine' })).resolves.toEqual({
      total: 7,
      items: [],
    });
    expect(discovery.getMatches.mock.calls[0][1].filters.runIds).toEqual([
      'r1',
    ]);
  });

  it('keeps closed jobs (tagged) in one search and in Saved, not in All jobs', async () => {
    const { discovery, svc } = make(['r1']);
    await svc.list('s1', { threadId: 'mine' });
    await svc.list('s1', { tab: 'saved' });
    await svc.list('s1', {});
    expect(
      discovery.getMatches.mock.calls.map((c) => c[1].filters.withClosed),
    ).toEqual([true, true, false]);
  });
});
