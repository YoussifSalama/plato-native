import { expect, it } from 'vitest';
import { skippedText } from '../src/panel/skipped';

it('every job left out of a round is named with its reason', () => {
  const known = { a: { title: 'Senior Frontend Developer' }, b: { title: 'Backend Engineer' }, c: { title: 'IoT Engineer' } };
  expect(
    skippedText(
      [
        { job_id: 'a', reason: 'closed' },
        { job_id: 'b', reason: 'applied' },
        { job_id: 'c', reason: 'closed' },
        { job_id: 'z', reason: 'something_new' },
      ],
      known,
    ),
  ).toBe('4 skipped: 2 taken down by the company (Senior Frontend Developer, IoT Engineer); 1 already sent (Backend Engineer); 1 not available (a job).');
});
