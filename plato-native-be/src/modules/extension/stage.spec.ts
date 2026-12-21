import { heldBy, stageOf, waitingOf } from './stage';

const item = (state: string, x: object = {}) => ({ state, ...x });

describe('heldBy', () => {
  const t = { resume_choice: 'tailored' };
  it('waits for the CV being made, then for the OK when the round is on hold', () => {
    const making = item('PENDING', { ...t, resume_state: 'tailoring' });
    const ready = item('PENDING', { ...t, resume_state: 'ready' });
    expect(heldBy(making, { hold: true }, false)).toBe('tailoring');
    expect(heldBy(ready, { hold: true }, false)).toBe('review');
    expect(heldBy(ready, { hold: true }, true)).toBeNull();
    expect(heldBy(ready, { hold: false }, false)).toBeNull();
  });
  it('never holds the profile CV, an older row, a failed build or a job already started', () => {
    expect(
      heldBy(
        item('PENDING', { resume_choice: 'profile' }),
        { hold: true },
        false,
      ),
    ).toBeNull();
    expect(heldBy(item('PENDING'), { hold: true }, false)).toBeNull();
    expect(heldBy(item('PENDING', t), { hold: false }, false)).toBeNull();
    expect(
      heldBy(item('PENDING', { ...t, resume_state: 'failed' }), null, false),
    ).toBeNull();
    expect(
      heldBy(
        item('REVIEW', { ...t, resume_state: 'ready' }),
        { hold: true },
        false,
      ),
    ).toBeNull();
  });
});

describe('stageOf', () => {
  it('a question asked mid-run needs the seeker though the state stays REVIEW', () => {
    expect(stageOf(item('REVIEW')).stage).toBe('working');
    expect(
      stageOf(item('REVIEW', { waiting: { kind: 'ask', text: 'Notice?' } }))
        .stage,
    ).toBe('needs');
    expect(stageOf(item('VERIFY')).stage).toBe('needs');
    expect(stageOf(item('SUBMITTED_ATTESTED')).stage).toBe('sent');
  });
  it('the bar only moves forward along one application', () => {
    const t = { resume_choice: 'tailored' };
    const path = [
      stageOf(item('PENDING', { ...t, resume_state: 'waiting' }), 'tailoring'),
      stageOf(
        item('PENDING', { ...t, resume_state: 'tailoring' }),
        'tailoring',
      ),
      stageOf(item('PENDING', { ...t, resume_state: 'ready' })),
      ...[
        'CLAIMED',
        'PREPARING',
        'FILLING',
        'AWAITING_SUBMIT',
        'SUBMITTED_CONFIRMED',
      ].map((s) => stageOf(item(s))),
    ].map((s) => s.percent);
    expect(path).toEqual([...path].sort((a, b) => a - b));
  });
});

it('waitingOf: the stored ask first, else the last transition message', () => {
  expect(waitingOf(item('REVIEW'))).toBeNull();
  expect(
    waitingOf(item('NEEDS_USER', { detail: { last: { message: 'Sign in' } } })),
  ).toMatchObject({ kind: 'stop', text: 'Sign in' });
  expect(waitingOf(item('VERIFY'))?.kind).toBe('verify');
});
