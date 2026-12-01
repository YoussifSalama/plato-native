import { outcomeOf } from './apply-history';

it('each job row says how many rounds it was in and how the last ended', () => {
  const r = (...states: string[]) => states.map((state) => ({ state }));
  expect(outcomeOf([], null)).toEqual({ tries: 0, outcome: null });
  expect(outcomeOf(r('FAILED', 'CANCELLED'), 'SKIPPED')).toEqual({ tries: 2, outcome: 'cancelled' });
  expect(outcomeOf(r('CANCELLED', 'FAILED'), 'FAILED')).toEqual({ tries: 2, outcome: 'failed' });
  expect(outcomeOf(r('FAILED', 'FILLING'), 'EXTENSION_ACTIVE')).toEqual({ tries: 2, outcome: 'in_progress' });
  // the application row is the record of a send: applied wins, whatever the rounds say
  expect(outcomeOf(r('FAILED', 'SUBMITTED_ATTESTED'), 'SUBMITTED')).toEqual({ tries: 2, outcome: 'applied' });
  // sent by the old server worker, no rounds: still one try, applied
  expect(outcomeOf([], 'SUBMITTED')).toEqual({ tries: 1, outcome: 'applied' });
  expect(outcomeOf([], 'FAILED')).toEqual({ tries: 1, outcome: 'failed' });
});
