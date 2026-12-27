import { createHash } from 'crypto';
import { newState, readState } from './oauth-state';
import { decryptToken, encryptToken, tokenKey } from './token-crypto';

beforeAll(() => (process.env.EMAIL_TOKEN_KEY = 'ab'.repeat(32)));
afterAll(() => delete process.env.EMAIL_TOKEN_KEY);

describe('mailbox tokens and sign-in state', () => {
  it('encrypts with a new IV each time and refuses a changed value', () => {
    const a = encryptToken('secret');
    expect(a).not.toBe(encryptToken('secret'));
    expect(a).not.toContain('secret');
    expect(decryptToken(a)).toBe('secret');
    const parts = a.split('.');
    parts[3] = Buffer.from('forged').toString('base64url');
    expect(() => decryptToken(parts.join('.'))).toThrow();
    expect(tokenKey('short')).toBeNull();
  });

  it('works for the seeker who started it, for ten minutes', () => {
    const { state, challenge } = newState('s1', 'gmail', 1000);
    const st = readState(state, 's1', 2000)!;
    expect(st.provider).toBe('gmail');
    expect(createHash('sha256').update(st.verifier).digest('base64url')).toBe(
      challenge,
    );
    expect(state).not.toContain(st.verifier);
    expect(readState(state, 's2', 2000)).toBeNull();
    expect(readState(state, 's1', 1000 + 11 * 60_000)).toBeNull();
    expect(readState(`${state}x`, 's1', 2000)).toBeNull();
    expect(readState('junk', 's1')).toBeNull();
  });
});
