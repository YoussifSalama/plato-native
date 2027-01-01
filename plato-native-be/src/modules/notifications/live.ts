import type { MessageEvent } from '@nestjs/common';
import {
  concatMap,
  endWith,
  filter,
  map,
  merge,
  type Observable,
  share,
  takeUntil,
  takeWhile,
  timer,
} from 'rxjs';
import { sessionState } from '../auth/session-state';

const BEAT_MS = 25_000;
const SESSION_MS = 7 * 24 * 60 * 60_000;

const alive = async (userId: string, issuedAt = 0) => {
  const s = await sessionState(userId).catch(() => undefined);
  if (s === undefined) return true; // the database didn't answer: not a reason to hang up
  return (
    !!s &&
    !s.blocked &&
    issuedAt * 1000 >= s.after &&
    Date.now() - issuedAt * 1000 < SESSION_MS
  );
};

/**
 * A seeker's live stream for the web. A "ping" goes out at once and every 25 s: the browser knows it is connected
 * (headers leave with the first message), a proxy doesn't cut a quiet stream, and the page notices a dead one
 * (lib/live-source.ts). Each ping checks the session again, so a blocked or signed-out tab stops hearing.
 */
export function live<T extends object>(
  req: { userId: string; tokenIssuedAt?: number },
  source: Observable<T>,
  /** The source ends by itself (a search that finished): end with it. */
  finite = false,
): Observable<MessageEvent> {
  const beats = timer(0, BEAT_MS).pipe(
    concatMap(() => alive(req.userId, req.tokenIssuedAt)),
    share(),
  );
  const events = source.pipe(map((data): MessageEvent | null => ({ data })));
  return merge(
    finite ? events.pipe(endWith(null)) : events,
    beats.pipe(
      filter(Boolean),
      map((): MessageEvent => ({ type: 'ping', data: '1' })),
    ),
  ).pipe(
    takeWhile((m): m is MessageEvent => m !== null),
    takeUntil(beats.pipe(filter((ok) => !ok))),
  );
}
