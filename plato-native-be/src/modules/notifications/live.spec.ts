import { NEVER, of } from 'rxjs';
import { live } from './live';

const mockState = jest.fn();
jest.mock('../auth/session-state', () => ({
  sessionState: (id: string): unknown => mockState(id),
}));
const req = { userId: 'u', tokenIssuedAt: Math.floor(Date.now() / 1000) };
const settle = () => new Promise((r) => setTimeout(r, 30));

describe('live stream', () => {
  it('pings at once, so the browser knows it is connected', async () => {
    mockState.mockResolvedValue({ after: 0, blocked: false });
    const got: unknown[] = [];
    const sub = live(req, NEVER).subscribe((m) => got.push(m));
    await settle();
    expect(got).toEqual([{ type: 'ping', data: '1' }]);
    sub.unsubscribe();
  });

  it('ends for a blocked seeker', async () => {
    mockState.mockResolvedValue({ after: 0, blocked: true });
    const done = jest.fn();
    live(req, NEVER).subscribe({ complete: done });
    await settle();
    expect(done).toHaveBeenCalled();
  });

  it('ends with a source that ends', async () => {
    mockState.mockResolvedValue({ after: 0, blocked: false });
    const got: unknown[] = [];
    const done = jest.fn();
    live(req, of({ stage: 'done' }), true).subscribe({
      next: (m) => got.push(m),
      complete: done,
    });
    await settle();
    expect(got).toContainEqual({ data: { stage: 'done' } });
    expect(done).toHaveBeenCalled();
  });
});
