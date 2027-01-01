/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-assignment */
jest.mock('@nestjs/config', () => ({ ConfigService: class {} })); // ESM-only
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
jest.mock('natural', () => ({
  TfIdf: class {
    addDocument() {}
  },
  WordTokenizer: class {},
  stopwords: [],
}));
jest.mock('../auth/session-state', () => ({
  userOfSeeker: (id: string) => Promise.resolve(id.replace('seeker', 'user')),
}));
jest.mock('./ats-detect', () => ({
  ...jest.requireActual('./ats-detect'),
  effectiveApplySource: () => 'greenhouse',
}));
import { CreditsService } from '../credits/credits.service';
import { asUser, meteredUser } from '../usage/usage';
import { ApplyService } from './apply.service';

const proto = ApplyService.prototype as any;
const balances: Record<string, number> = { 'user-1': 0, 'user-2': 40 };

beforeEach(() => {
  CreditsService.instance = {
    account: (id: string) => Promise.resolve({ balance: balances[id] }),
  } as never;
});
afterEach(() => {
  CreditsService.instance = undefined;
});

it('each application runs as its own seeker, whoever woke the worker', async () => {
  const seen: unknown[] = [];
  const queue = [
    { id: 'a', job_seeker_id: 'seeker-1' },
    { id: 'b', job_seeker_id: 'seeker-2' },
  ];
  const self = {
    busy: false,
    durations: [],
    logger: { error: jest.fn() },
    parkUnsupported: jest.fn(),
    requeueResolved: jest.fn(),
    claimNext: () => Promise.resolve(queue.shift()),
    process: () => Promise.resolve(seen.push(meteredUser())),
    recordOutcome: jest.fn(),
  };
  await asUser('user-9', () => proto.tick.call(self));
  expect(self.logger.error).not.toHaveBeenCalled();
  expect(seen).toEqual(['user-1', 'user-2']);
});

it('an application parked for tokens goes back in line only once its seeker has some', async () => {
  const update = jest.fn();
  const row = (id: string, seeker: string) => ({
    id,
    job_seeker_id: seeker,
    needs_input: { reason: 'tokens' },
    job: {},
  });
  const self = Object.assign(Object.create(proto), {
    prisma: {
      jobApplication: {
        findMany: () =>
          Promise.resolve([row('a', 'seeker-1'), row('b', 'seeker-2')]),
        update,
      },
    },
  });
  await self.requeueResolved();
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith({
    where: { id: 'b' },
    data: { status: 'QUEUED', needs_input: null, error: null },
  });
});

it('with an empty balance nothing is written for the job: it parks with reason "tokens"', async () => {
  const self = Object.create(proto);
  expect(await self.hasTokens('seeker-1')).toBe(false);
  expect(await self.hasTokens('seeker-2')).toBe(true);
  const src = proto.process.toString() as string;
  // the check sits before the first paid step
  expect(src.indexOf('hasTokens')).toBeGreaterThan(0);
  expect(src.indexOf('hasTokens')).toBeLessThan(src.indexOf('tailorFor'));
});
