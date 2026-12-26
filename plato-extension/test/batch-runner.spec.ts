import { describe, expect, it } from 'vitest';
import { loopedNow, startable, webAnswersOf } from '../src/core/batch-runner';
import type { ApiItem, ItemState } from '../src/core/types';

// The line (owner, 26 Dec): every job queued on Plato runs, oldest first; nothing waits for a press in the panel.
const item = (id: string, state: ItemState, over: Partial<ApiItem> = {}): ApiItem => ({ id, batch_id: 'b', job_id: 'j' + id, provider: 'fx', state, attempt_id: state === 'PENDING' ? null : 'a', seq: 0, lease_expires_at: null, detail: null, verify_reason: null, job: { title: 'Engineer ' + id, company: 'Acme', url: 'https://fx.test/' + id }, ...over });
const opts = () => ({ tried: new Set<string>(), webTried: new Set<string>(), used: new Map<string, string>(), ok: (i: ApiItem) => !i.held, busy: () => false });
const LONG_AGO = '2026-10-01T09:00:00.000Z';

describe('startable: the line', () => {
  it('a job queued on Plato long ago starts like one queued now: no freshness rule, no Start press', () => {
    const old = item('1', 'PENDING', { batch: { label: null, created_at: LONG_AGO } });
    const now = item('2', 'PENDING', { batch: { label: null, created_at: new Date().toISOString() } });
    expect(startable([old, now], opts()).map((i) => i.id)).toEqual(['1', '2']); // oldest first: the server lists them in queue order
  });

  it('not: started or running here, tried already, a CV still being made or waiting for the OK, or waiting for the seeker on Plato', () => {
    const o = { ...opts(), busy: (id: string) => id === 'busy' };
    o.tried.add('tried');
    const items = [
      item('ok', 'PENDING'),
      item('busy', 'PENDING'),
      item('tried', 'PENDING'),
      item('cv', 'PENDING', { held: 'tailoring' }),
      item('review', 'PENDING', { held: 'review' }),
      item('waits', 'PENDING', { waits: true }), // Needs you on Plato: its answers start it, never a fresh start that drops them
      item('running', 'FILLING'),
    ];
    expect(startable(items, o).map((i) => i.id)).toEqual(['ok']);
  });

  it('answers given on Plato start a job again (once per set of answers), even one this panel tried before', () => {
    const o = opts();
    o.tried.add('7');
    const answered = item('7', 'PENDING', { web_answer: { answers: [{ id: 'n1', label: 'Notice period?', value: '1 month' }], at: 't1' } });
    expect(startable([answered], o).map((i) => i.id)).toEqual(['7']);
    expect(webAnswersOf(answered, o.used)?.answers).toEqual([{ id: 'n1', label: 'Notice period?', value: '1 month' }]); // the first turn is seeker_answer with these
    expect(startable([answered], { ...o, webTried: new Set(['7:t1']) })).toEqual([]); // one try per set of answers
    expect(webAnswersOf(answered, new Map([['7', 't1']]))).toBeNull(); // used already
    expect(webAnswersOf({ ...answered, web_answer: { answers: [], go: true, at: 't3' } }, o.used)).toMatchObject({ go: true }); // Try again on Plato starts it too
    expect(webAnswersOf({ ...answered, web_answer: { answers: [], skip: true, at: 't2' } }, o.used)).toBeNull(); // a skip is no answer
  });
});

describe('loopedNow: what waits for the seeker shows on Plato once the line is through', () => {
  const items = [item('a', 'NEEDS_USER'), item('b', 'AWAITING_SUBMIT'), item('v', 'VERIFY'), item('p', 'PENDING'), item('f', 'FILLING')];
  const waiting = new Set(['a', 'b', 'v', 'p']);
  it('nothing while a job is in line or running here', () => {
    expect(loopedNow(items, { inLine: 1, running: 0, waiting })).toEqual([]);
    expect(loopedNow(items, { inLine: 0, running: 2, waiting })).toEqual([]);
  });
  it('then every job this panel holds that waits for the seeker (VERIFY always shows by itself)', () => {
    expect(loopedNow(items, { inLine: 0, running: 0, waiting })).toEqual(['a', 'b']);
  });
});
