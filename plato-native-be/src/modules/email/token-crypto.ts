import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from 'crypto';

/** EMAIL_TOKEN_KEY as 32 bytes (hex or base64), or null when it is not that. */
export function tokenKey(raw = process.env.EMAIL_TOKEN_KEY): Buffer | null {
  const v = (raw ?? '').trim();
  if (/^[0-9a-f]{64}$/i.test(v)) return Buffer.from(v, 'hex');
  if (!/^[A-Za-z0-9+/_-]{43}=?$/.test(v)) return null;
  const b = Buffer.from(v, 'base64');
  return b.length === 32 ? b : null;
}

const key = () => {
  const k = tokenKey();
  if (!k) throw new Error('EMAIL_TOKEN_KEY is not set');
  return k;
};

// v1.<iv>.<tag>.<data>, AES-256-GCM
export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [
    'v1',
    ...[iv, c.getAuthTag(), data].map((b) => b.toString('base64url')),
  ].join('.');
}

export function decryptToken(stored: string): string {
  const [version, iv, tag, data] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || !data)
    throw new Error('Unreadable mailbox token');
  const d = createDecipheriv(
    'aes-256-gcm',
    key(),
    Buffer.from(iv, 'base64url'),
    { authTagLength: 16 },
  );
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    d.update(Buffer.from(data, 'base64url')),
    d.final(),
  ]).toString('utf8');
}

/** A value only this server can make, for one purpose. */
export const sign = (purpose: string, value: string) =>
  createHmac('sha256', key()).update(`${purpose}:${value}`).digest('base64url');
