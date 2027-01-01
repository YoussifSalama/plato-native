jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
import {
  DAY,
  interviewDue,
  pick,
  refOf,
  timeWords,
  type Waiting,
  words,
} from './reminder-rules';
import { RemindersService } from './reminders.service';

const now = new Date('2027-01-05T10:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * DAY);
const w = (kind: Waiting['kind'], ref: string): Waiting => ({
  kind,
  ref,
  what: `Accountant at ${ref}`,
});
const told = (days: number, ...list: Waiting[]) => ({
  refs: list.map(refOf),
  created_at: ago(days),
});

describe('which reminder goes out', () => {
  it('an application waiting for the seeker comes before a saved job', () => {
    expect(pick([w('saved', 'a'), w('needs', 'b')], [], now)?.kind).toBe(
      'needs',
    );
  });

  it('the same kind rests three days, and the next kind takes its turn', () => {
    const all = [w('needs', 'b'), w('saved', 'a')];
    expect(pick(all, [told(1, w('needs', 'b'))], now)?.kind).toBe('saved');
    expect(pick(all, [told(4, w('needs', 'b'))], now)?.kind).toBe('needs');
  });

  it('nothing is reminded about a third time, and a new thing still is', () => {
    const twice = [told(4, w('needs', 'b')), told(8, w('needs', 'b'))];
    expect(pick([w('needs', 'b')], twice, now)).toBeNull();
    expect(pick([w('needs', 'b'), w('needs', 'c')], twice, now)?.due).toEqual([
      w('needs', 'c'),
    ]);
  });

  it('names what waits', () => {
    expect(words('needs', [w('needs', 'X')]).body).toContain('Accountant at X');
    expect(
      words(
        'saved',
        ['A', 'B', 'C', 'D'].map((r) => w('saved', r)),
      ).body,
    ).toContain('Accountant at A, Accountant at B and 2 more');
  });
});

describe('interviews', () => {
  it.each([
    [0.5, 'soon'],
    [1.5, null],
    [20, 'day'],
    [30, null],
    [-1, null],
  ])('%s hours away: %s', (hours, want) => {
    expect(interviewDue(new Date(now.getTime() + hours * 3_600_000), now)).toBe(
      want,
    );
  });

  it('says the time where the job is', () => {
    expect(timeWords(new Date('2027-01-05T13:00:00Z'), 'Asia/Riyadh')).toMatch(
      /Tue,? 5 Jan.* 4:00\s?pm \(Riyadh time\)/i,
    );
  });
});

describe('RemindersService', () => {
  const none = { findMany: () => Promise.resolve([]) };
  const make = (over: object) => {
    const tell = jest.fn<Promise<boolean>, [string, { key: string }]>(() =>
      Promise.resolve(true),
    );
    const prisma = {
      applyBatchItem: none,
      jobApplication: none,
      jobSeeker: none,
      jobSeekerJobMatch: none,
      job: none,
      applicationEmail: none,
      seekerNotice: none,
      ...over,
    };
    return {
      s: new RemindersService(prisma as never, { tell } as never),
      tell,
    };
  };
  const job = { id: 'j', title: 'Nurse', company: 'Acme', country_codes: [] };
  const item = (waiting: object, web_answer: object | null = null) => ({
    id: 'i',
    job_id: 'j',
    job_seeker_id: 's',
    state: 'NEEDS_USER',
    waiting,
    web_answer,
  });

  it('reminds about a job the batch left for the seeker, once a day', async () => {
    const items = [item({ kind: 'ask', text: 'q', looped: true })];
    const { s, tell } = make({
      applyBatchItem: { findMany: () => Promise.resolve(items) },
      job: { findMany: () => Promise.resolve([job]) },
    });
    await s.daily(now);
    expect(tell).toHaveBeenCalledWith(
      's',
      expect.objectContaining({
        key: 'reminder:2027-01-05',
        refs: ['needs:i'],
      }),
    );
  });

  it('stays quiet about a job still in its batch, or one already answered', async () => {
    const items = [
      item({ kind: 'ask', text: 'q' }),
      item({ kind: 'ask', text: 'q', looped: true }, { at: 'x', answers: [] }),
    ];
    const { s, tell } = make({
      applyBatchItem: { findMany: () => Promise.resolve(items) },
      job: { findMany: () => Promise.resolve([job]) },
    });
    await s.daily(now);
    expect(tell).not.toHaveBeenCalled();
  });

  it('an interview that moved is a new reminder', async () => {
    let at = new Date(now.getTime() + 20 * 3_600_000);
    const { s, tell } = make({
      jobApplication: {
        findMany: () =>
          Promise.resolve([
            { id: 'a', job_seeker_id: 's', interview_at: at, job },
          ]),
      },
    });
    await s.interviews(now);
    at = new Date(now.getTime() + 22 * 3_600_000);
    await s.interviews(now);
    const keys = tell.mock.calls.map((c) => c[1].key);
    expect(new Set(keys).size).toBe(2);
  });
});
