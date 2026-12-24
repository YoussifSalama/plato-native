import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { ExtensionPrincipal, ExtensionService } from './extension.service';
import { ExtensionScope, RateLimiter } from './extension-token';
import {
  blockedError,
  sessionState,
  userOfSeeker,
} from '../auth/session-state';

export interface ExtensionRequest extends Request {
  extension: ExtensionPrincipal;
}

const SCOPES_KEY = 'extension:scopes';
/** Every token route MUST declare its scopes; `@ExtensionScopes()` = none needed. */
export const ExtensionScopes = (...scopes: ExtensionScope[]) =>
  SetMetadata(SCOPES_KEY, scopes);

/** The one route group that is not behind a guard: the pairing code is the credential. */
export const EXTENSION_PUBLIC_KEY = 'extension:public';
export const ExtensionPublic = () => SetMetadata(EXTENSION_PUBLIC_KEY, true);

/** The one origin allowed to use extension routes. Unset = everything denied. */
/** The extension origins the API trusts: EXTENSION_ORIGIN, one or several (comma-separated: the unpacked dev build's id and the Web Store's id). */
export const extensionOrigins = (): string[] =>
  (process.env.EXTENSION_ORIGIN ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
export const extensionOrigin = () => extensionOrigins()[0] ?? null;
export const isExtensionOrigin = (origin: string | undefined) =>
  !!origin && extensionOrigins().includes(origin);

// Per device, every token route together. 600/min (was 120, set before parallel batches): 10 jobs at once
// each poll, heartbeat, take model turns and report; at 120 they were refused mid-form (24 Dec). Per-route and
// per-item limits in the handlers stay as they are.
export const TOKEN_LIMIT = { limit: 600, windowMs: 60_000 };
export const limiter = new RateLimiter('extension');

export class TooManyRequests extends HttpException {
  constructor(readonly retryAfterSec: number) {
    super('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
  }
}

/**
 * Counts a hit on the extension limiter. Over the limit: a 429 whose Retry-After header says
 * in how many seconds this window resets (fixed windows: the extension waits that long, then
 * sends the same request again; nothing was done yet, so a repeat is safe).
 */
export async function hitOrThrow(
  key: string,
  limit: number,
  windowMs: number,
  res?: Response,
) {
  if (await limiter.hit(key, limit, windowMs)) return;
  throw await tooManyRequests(key, windowMs, res);
}

/** The 429 for a key already over its limit, Retry-After set on the response when there is one. */
export async function tooManyRequests(
  key: string,
  windowMs: number,
  res?: Response,
) {
  const sec = await limiter.retryAfterSec(key, windowMs);
  res?.setHeader('Retry-After', String(sec));
  return new TooManyRequests(sec);
}

@Injectable()
export class ExtensionAuthGuard implements CanActivate {
  constructor(
    private readonly extension: ExtensionService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ExtensionRequest>();

    // Fail closed: no declared scopes, no access.
    const scopes = this.reflector.get<ExtensionScope[] | undefined>(
      SCOPES_KEY,
      context.getHandler(),
    );
    if (!scopes) throw new ForbiddenException('Route has no declared scope');

    // Defense in depth (CORS is browser-side only; the token is the credential). A missing Origin passes: once the
    // user grants the any-site permission (Start batch), Chrome stops sending Origin on the extension's GETs.
    // EXTENSION_ORIGIN unset still denies everything.
    const origin = req.headers.origin;
    if (origin ? !isExtensionOrigin(origin) : !extensionOrigins().length)
      throw new ForbiddenException('Origin not allowed');

    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer '))
      throw new UnauthorizedException('Not authenticated');
    const principal = await this.extension.authenticate(header.slice(7));
    if (!principal) throw new UnauthorizedException('Invalid or expired token');
    // a blocked seeker's linked browsers are refused like their web sessions
    const userId = await userOfSeeker(principal.jobSeekerId);
    if (userId && (await sessionState(userId))?.blocked) throw blockedError();

    await hitOrThrow(
      `tok:${principal.deviceId}`,
      TOKEN_LIMIT.limit,
      TOKEN_LIMIT.windowMs,
      context.switchToHttp().getResponse<Response>(),
    );

    if (!scopes.every((s) => principal.scopes.includes(s)))
      throw new ForbiddenException('Missing scope');

    req.extension = principal;
    // every cost recorded during this request (Claude steps, CV, tailored resume) is the seeker's (UsageContextInterceptor)
    if (userId)
      (req as ExtensionRequest & { meteredUserId?: string }).meteredUserId =
        userId;
    return true;
  }
}
