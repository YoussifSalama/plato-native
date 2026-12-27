import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { EMAIL_PROVIDERS, type EmailProvider } from './email.types';
import { sign } from './token-crypto';

const TTL_MS = 10 * 60_000;

// The PKCE verifier is made again from the nonce at finish, so it never leaves the server.
const verifierOf = (nonce: string) => sign('pkce', nonce);

export function newState(
  seekerId: string,
  provider: EmailProvider,
  now = Date.now(),
) {
  const nonce = randomBytes(16).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({ s: seekerId, p: provider, n: nonce, e: now + TTL_MS }),
  ).toString('base64url');
  return {
    state: `${body}.${sign('state', body)}`,
    challenge: createHash('sha256')
      .update(verifierOf(nonce))
      .digest('base64url'),
  };
}

/** Null when it is forged, expired, or was started by another seeker (linking someone else's mailbox). */
export function readState(state: string, seekerId: string, now = Date.now()) {
  const [body, mac] = state.split('.');
  if (!body || !mac) return null;
  const want = Buffer.from(sign('state', body));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const v = JSON.parse(Buffer.from(body, 'base64url').toString()) as {
    s: string;
    p: EmailProvider;
    n: string;
    e: number;
  };
  if (v.s !== seekerId || v.e < now || !EMAIL_PROVIDERS.includes(v.p))
    return null;
  return { provider: v.p, verifier: verifierOf(v.n) };
}
