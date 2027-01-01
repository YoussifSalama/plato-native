import { generateKeyPairSync } from 'crypto';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const lib = require('jsonwebtoken') as {
  sign: (c: object, key: unknown, o: object) => string;
  verify: (t: string, key: string, o: object) => unknown;
};
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
import { AuthService } from './auth.service';
import { verifyGoogleToken } from './google-token';

// The same library JwtService runs on, so the real checks are what is tested.
const jwt = {
  verifyAsync: (t: string, { secret, ...o }: { secret: string }) =>
    new Promise((ok) => ok(lib.verify(t, secret, o))),
  signAsync: () => Promise.resolve('session'),
} as never;
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const now = () => Math.floor(Date.now() / 1000);
const token = (over: object = {}, key = google.privateKey, aud = 'plato') =>
  lib.sign(
    {
      sub: 'u1',
      email: 'Mona@Example.com',
      email_verified: true,
      name: 'Mona Ali',
      auth_time: now(),
      firebase: { sign_in_provider: 'google.com' },
      ...over,
    },
    key,
    {
      algorithm: 'RS256',
      keyid: 'k1',
      audience: aud,
      issuer: 'https://securetoken.google.com/plato',
      expiresIn: 3600,
    },
  );

beforeAll(() => {
  process.env.FIREBASE_PROJECT_ID = 'plato';
  jest.spyOn(global, 'fetch').mockImplementation(() =>
    Promise.resolve(
      Response.json({
        keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: 'k1' }],
      }),
    ),
  );
});
afterAll(() => {
  delete process.env.FIREBASE_PROJECT_ID;
  jest.restoreAllMocks();
});

describe('verifyGoogleToken', () => {
  it('reads the address and name of a real token', async () => {
    expect(await verifyGoogleToken(jwt, token())).toEqual({
      email: 'mona@example.com',
      name: 'Mona Ali',
    });
  });

  it.each([
    ['another key', () => token({}, stranger.privateKey)],
    ['another project', () => token({}, google.privateKey, 'other')],
    ['an unverified address', () => token({ email_verified: false })],
    [
      'another sign-in method',
      () => token({ firebase: { sign_in_provider: 'password' } }),
    ],
    ['an old sign-in', () => token({ auth_time: now() - 3600 })],
    ['not a token', () => 'x'.repeat(120)],
  ])('refuses %s', async (_, make) => {
    await expect(verifyGoogleToken(jwt, make())).rejects.toThrow(
      'Google sign-in failed',
    );
  });
});

describe('AuthService.google', () => {
  const make = (user: object | null) => {
    const create = jest.fn((d: object) => Promise.resolve({ id: 'new', ...d }));
    const svc = new AuthService(
      { findByEmail: () => Promise.resolve(user), create } as never,
      jwt,
      { user: { findFirst: () => Promise.resolve(null) } } as never,
    );
    return { svc, create };
  };

  it('asks for the phone first, then makes the account with a confirmed email', async () => {
    const { svc, create } = make(null);
    expect(await svc.google({ id_token: token() })).toEqual({
      needs_phone: true,
      email: 'mona@example.com',
      name: 'Mona Ali',
    });
    expect(create).not.toHaveBeenCalled();
    const r = await svc.google({ id_token: token(), phone: '+201005550401' });
    expect(r).toMatchObject({ token: 'session', created: true });
    expect(create.mock.calls[0][0]).toMatchObject({
      email: 'mona@example.com',
      no_password: true,
      email_verified_at: expect.any(Date) as Date,
    });
  });

  it('signs in to the account with that email, flags an unproven one, refuses a blocked one', async () => {
    const u = { id: 'u', email: 'mona@example.com' };
    expect(
      await make({ ...u, email_verified_at: new Date() }).svc.google({
        id_token: token(),
      }),
    ).toMatchObject({ token: 'session', unproven: false });
    expect(await make(u).svc.google({ id_token: token() })).toMatchObject({
      unproven: true,
    });
    await expect(
      make({ ...u, blocked_at: new Date() }).svc.google({ id_token: token() }),
    ).rejects.toThrow();
  });
});
