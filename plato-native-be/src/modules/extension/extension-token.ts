import { createHash, randomBytes, randomInt } from 'crypto';

// Opaque bearer token: 256 random bits. Only its SHA-256 is stored.
export const TOKEN_RE = /^plx_[A-Za-z0-9_-]{43}$/;
export const newToken = () => `plx_${randomBytes(32).toString('base64url')}`;
export const sha256 = (s: string) =>
  createHash('sha256').update(s).digest('hex');

// 8 chars, no 0/O/1/I; shown as ABCD-EFGH.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newPairingCode = () =>
  Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(
    '',
  );
export const formatCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;
export const normalizeCode = (c: string) =>
  c.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const SCOPES = [
  'apply:read',
  'apply:write',
  'answers:draft',
  'resume:read',
] as const;
export type ExtensionScope = (typeof SCOPES)[number];

export const MAX_DEVICES = 5;
export const PAIRING_TTL_MS = 10 * 60_000; // "Works once, for 10 minutes." (onboarding 1c)
export const ABSOLUTE_TTL_MS = 30 * 86_400_000;
export const IDLE_TTL_MS = 14 * 86_400_000;

// Every limiter registers itself by name, so the admin panel can list and clear keys.
export const rateLimiters = new Map<string, RateLimiter>();

export type LimitEntry = { key: string; hits: number; resetAt: Date };

/**
 * Where the counters live when the API runs: shared by every API process (Mongo), so a
 * limit holds however many instances run. Without one (unit tests), each limiter counts
 * in memory.
 */
export interface RateLimitStore {
  hit(limiter: string, key: string, windowMs: number): Promise<number>;
  count(limiter: string, key: string): Promise<number>;
  reset(limiter: string, keys: string[]): Promise<void>;
  /** When the key's live window ends; null when it has none. */
  resetAt?(limiter: string, key: string): Promise<Date | null>;
  entries(limiter?: string): Promise<(LimitEntry & { limiter: string })[]>;
}

let store: RateLimitStore | null = null;
let onStoreError: (e: unknown) => void = () => {};
/** Set at boot by RateLimitStoreService; null puts every limiter back in memory. */
export function useRateLimitStore(
  s: RateLimitStore | null,
  onError: (e: unknown) => void = () => {},
) {
  store = s;
  onStoreError = onError;
}

/**
 * Fixed-window counter. Counts in the shared store; if the store fails (database down),
 * it falls back to this process's memory, so a limit still applies and requests still work.
 */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  readonly name: string;

  constructor(name = 'limiter') {
    let n = name;
    for (let i = 2; rateLimiters.has(n); i++) n = `${name}-${i}`;
    this.name = n;
    rateLimiters.set(n, this);
  }

  /** Counts a hit; false once `limit` is exceeded inside the window. */
  async hit(key: string, limit: number, windowMs: number, now = Date.now()) {
    if (store)
      try {
        return (await store.hit(this.name, key, windowMs)) <= limit;
      } catch (e) {
        onStoreError(e);
      }
    return this.hitLocal(key, limit, windowMs, now);
  }

  private hitLocal(key: string, limit: number, windowMs: number, now: number) {
    if (this.hits.size > 10_000)
      for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
    const cur = this.hits.get(key);
    if (!cur || cur.reset <= now) {
      this.hits.set(key, { n: 1, reset: now + windowMs });
      return true;
    }
    cur.n++;
    return cur.n <= limit;
  }

  async reset(key: string) {
    this.hits.delete(key);
    if (store)
      try {
        await store.reset(this.name, [key]);
      } catch (e) {
        onStoreError(e);
      }
  }

  /**
   * Whole seconds until the key's window ends (at least 1), for a 429's Retry-After.
   * Unknown (no live window) = the full window.
   */
  async retryAfterSec(key: string, windowMs: number, now = Date.now()) {
    let reset: number | undefined;
    if (store?.resetAt)
      try {
        reset = (await store.resetAt(this.name, key))?.getTime();
      } catch (e) {
        onStoreError(e);
      }
    const local = this.hits.get(key)?.reset;
    if (reset === undefined && local !== undefined && local > now)
      reset = local;
    return Math.max(1, Math.ceil(((reset ?? now + windowMs) - now) / 1000));
  }

  async count(key: string, now = Date.now()) {
    if (store)
      try {
        return await store.count(this.name, key);
      } catch (e) {
        onStoreError(e);
      }
    const cur = this.hits.get(key);
    return cur && cur.reset > now ? cur.n : 0;
  }

  /** Live keys: what the admin panel lists. */
  async entries(now = Date.now()): Promise<LimitEntry[]> {
    const local = [...this.hits]
      .filter(([, v]) => v.reset > now)
      .map(([key, v]) => ({ key, hits: v.n, resetAt: new Date(v.reset) }));
    if (!store) return local;
    try {
      return mergeEntries(await store.entries(this.name), local);
    } catch (e) {
      onStoreError(e);
      return local;
    }
  }
}

// keys counted in memory while the store was down still show (and clear) in the panel
const mergeEntries = (shared: LimitEntry[], local: LimitEntry[]) => {
  const seen = new Set(shared.map((e) => e.key));
  return [
    ...shared.map(({ key, hits, resetAt }) => ({ key, hits, resetAt })),
    ...local.filter((e) => !seen.has(e.key)),
  ];
};

/** The admin panel's own sign-in limits: only the super admin sees or clears them. */
export const isAdminLimiter = (name: string) => name.startsWith('admin-');

/** Every live key of every limiter, optionally only keys containing `q`. */
export async function listRateLimits(q?: string, now = Date.now()) {
  const needle = q?.trim().toLowerCase();
  const all = await Promise.all(
    [...rateLimiters.values()].map(async (l) =>
      (await l.entries(now)).map((e) => ({ limiter: l.name, ...e })),
    ),
  );
  return all
    .flat()
    .filter((e) => !needle || e.key.toLowerCase().includes(needle));
}

/**
 * Clears every key that names one of `ids` (a user id, seeker id, device id, email
 * or IP) as one of its parts: "login:a@b.c:1.2.3.4" is tied to the email and the IP.
 */
export async function clearRateLimitsFor(ids: string[], now = Date.now()) {
  const wanted = ids.filter(Boolean).map((s) => s.toLowerCase());
  let cleared = 0;
  for (const l of rateLimiters.values()) {
    // a seeker's support action never lifts the admin panel's sign-in limits
    if (isAdminLimiter(l.name)) continue;
    for (const { key } of await l.entries(now)) {
      const k = key.toLowerCase();
      if (wanted.some((t) => k.endsWith(`:${t}`) || k.includes(`:${t}:`))) {
        await l.reset(key);
        cleared++;
      }
    }
  }
  return cleared;
}
