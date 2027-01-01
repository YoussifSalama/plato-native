import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import { createPublicKey, type JsonWebKey } from 'crypto';

// "Continue with Google" through Firebase Authentication: the browser signs in with Google and hands over
// Firebase's ID token. It is checked here against Google's public keys, so the server needs the project id only.
export const KEYS =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const KEYS_TTL_MS = 60 * 60_000;
// The sign-in itself must be this fresh: an old token picked up somewhere opens nothing.
const MAX_AGE_S = 10 * 60;

type Jwk = JsonWebKey & { kid: string };
let cache: { at: number; keys: Jwk[] } | null = null;

async function publicKey(kid: string) {
  const known = cache?.keys.find((k) => k.kid === kid);
  // An unknown key id (they rotate) reads the list again, at most once a minute.
  const age = Date.now() - (cache?.at ?? 0);
  if (!cache || age > KEYS_TTL_MS || (!known && age > 60_000)) {
    const res = await fetch(KEYS, {
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (res?.ok)
      cache = {
        at: Date.now(),
        keys: ((await res.json()) as { keys: Jwk[] }).keys,
      };
    else if (!known)
      throw new ServiceUnavailableException(
        "Google sign-in isn't answering right now. Try again in a minute.",
      );
  }
  const jwk = cache?.keys.find((k) => k.kid === kid);
  return (
    jwk &&
    createPublicKey({ key: jwk, format: 'jwk' })
      .export({ type: 'spki', format: 'pem' })
      .toString()
  );
}

export interface GoogleIdentity {
  email: string;
  name: string;
}

interface Claims {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  auth_time?: number;
  firebase?: { sign_in_provider?: string };
}

const refused = () =>
  new UnauthorizedException('Google sign-in failed. Try again.');

export async function verifyGoogleToken(
  jwt: JwtService,
  token: string,
): Promise<GoogleIdentity> {
  const project = process.env.FIREBASE_PROJECT_ID;
  if (!project)
    throw new ServiceUnavailableException("Google sign-in isn't available yet");
  let kid: unknown;
  try {
    kid = (
      JSON.parse(
        Buffer.from(token.split('.')[0], 'base64url').toString('utf8'),
      ) as { kid?: unknown }
    ).kid;
  } catch {
    throw refused();
  }
  const key = typeof kid === 'string' ? await publicKey(kid) : undefined;
  if (!key) throw refused();
  let c: Claims;
  try {
    c = await jwt.verifyAsync<Claims>(token, {
      secret: key, // wins over this app's own JWT secret
      algorithms: ['RS256'],
      audience: project,
      issuer: `https://securetoken.google.com/${project}`,
    });
  } catch {
    throw refused();
  }
  if (
    !c.sub ||
    !c.email ||
    c.email_verified !== true ||
    c.firebase?.sign_in_provider !== 'google.com' ||
    !c.auth_time ||
    Date.now() / 1000 - c.auth_time > MAX_AGE_S
  )
    throw refused();
  return { email: c.email.trim().toLowerCase(), name: c.name?.trim() ?? '' };
}
