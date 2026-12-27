import { htmlToText } from '../ingest/fantastic.mapper';
import { MailAuthError, type MailTokens } from './email.types';

const TIMEOUT_MS = 15_000;

/** The provider answered with an error. Carries the status only: bodies can hold private mail or tokens. */
export class MailHttpError extends Error {
  constructor(readonly status: number) {
    super(`mail provider answered ${status}`);
  }
}
/** Signed in, but without letting Plato read mail. The message is for the seeker. */
export class MailScopeError extends Error {}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function getJson<T>(
  url: string,
  accessToken: string,
  headers: Record<string, string> = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      headers: { ...headers, Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return (await res.json()) as T;
    if (res.status !== 429 || attempt === 3)
      throw new MailHttpError(res.status);
    await wait(1000 * attempt);
  }
}

/** The token endpoint, same answer shape at Google and Microsoft. */
export async function postToken(
  url: string,
  form: Record<string, string>,
  scope: RegExp,
): Promise<MailTokens> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const j = (await res.json().catch(() => ({}))) as {
    error?: string;
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    scope?: string;
  };
  if (j.error === 'invalid_grant' || j.error === 'interaction_required')
    throw new MailAuthError('The mailbox needs to be connected again');
  if (!res.ok || !j.access_token) throw new MailHttpError(res.status);
  // Google lets people untick a permission on its own page.
  if (form.grant_type === 'authorization_code' && !scope.test(j.scope ?? ''))
    throw new MailScopeError(
      'Plato was not given permission to read your email. Connect again and leave that box ticked.',
    );
  return {
    accessToken: j.access_token,
    expiresAt: new Date(Date.now() + (Number(j.expires_in) || 3600) * 1000),
    ...(j.refresh_token && { refreshToken: j.refresh_token }),
  };
}

/** Runs fn over the list, a few at a time, keeping the order. */
export async function mapLimit<A, B>(
  list: A[],
  limit: number,
  fn: (a: A) => Promise<B>,
): Promise<B[]> {
  const out: B[] = new Array<B>(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (next < list.length) {
        const i = next++;
        out[i] = await fn(list[i]);
      }
    }),
  );
  return out;
}

/** "Mona Ali <mona@acme.com>" */
export function parseFrom(raw: string) {
  const m = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(raw);
  const name = m?.[1].replace(/^"|"$/g, '').replace(/\\(.)/g, '$1').trim();
  return {
    fromName: name || null,
    fromAddress: (m?.[2] ?? raw).trim().toLowerCase(),
  };
}

/** Plain text and links of an email, from its text part, its HTML part, or both. */
export function readBody(text: string, html: string) {
  const h = html.slice(0, 500_000);
  const found = [
    ...[...h.matchAll(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)].map((m) =>
      (m[1] ?? m[2]).replace(/&amp;/gi, '&').trim(),
    ),
    ...[...text.matchAll(/https?:\/\/[^\s<>"'\])]+/gi)].map((m) =>
      m[0].replace(/[.,;:!?]+$/, ''),
    ),
  ];
  return {
    body: (text.trim() || htmlToText(h)).replace(/\r\n/g, '\n'),
    links: [...new Set(found.filter((l) => /^https?:\/\//i.test(l)))],
  };
}
