import type { ApiItem } from './types';

// The line (owner, 26 Dec): every job queued on Plato runs, oldest first, as many at once as this computer takes
// (panel/launcher.ts). There is no batch of the panel's own any more, no "sent just now" rule and nothing that waits for
// a press here: the server's queue is the line, and what became of each job is what the server says (the panel shows
// the Applications page's own read). Pure.

type WebTries = { webTried: Set<string>; used: Map<string, string> };
/** Answers (or a Try again) given on Plato that no run here used yet, not a skip: the job goes on. */
export const webAnswersOf = (i: ApiItem, used: Map<string, string>) => ((i.web_answer?.answers?.length || i.web_answer?.go) && !i.web_answer.skip && used.get(i.id) !== i.web_answer.at ? i.web_answer : null);
/** Queued with answers from Plato that no run used and no start tried yet (one try per set of answers). */
const webStartable = (i: ApiItem, o: WebTries) => !!webAnswersOf(i, o.used) && !o.webTried.has(`${i.id}:${i.web_answer!.at}`);

/**
 * The queued jobs that may start now, oldest first (the server lists them in the order they were queued, however long
 * ago). Not: one waiting for the seeker on Plato (its answers start it), one this panel already tried to start (unless
 * answers came since), one being started or run here, one Plato cannot work on (`ok`: its site, its CV still being
 * made or waiting for the seeker's OK).
 */
export function startable(items: ApiItem[], o: WebTries & { tried: Set<string>; ok: (i: ApiItem) => boolean; busy: (id: string) => boolean }): ApiItem[] {
  return items.filter((i) => i.state === 'PENDING' && !i.waits && !o.busy(i.id) && o.ok(i) && (!o.tried.has(i.id) || webStartable(i, o)));
}

/**
 * Jobs this panel holds that wait for the seeker, to be told to the server as looped once the line is through (nothing
 * in line, nothing running here): only then does Plato show them under Needs you (owner, 23 Dec: nothing is asked while
 * jobs are still being filled). `waiting`: the item ids whose run stopped for the seeker here.
 */
export function loopedNow(items: ApiItem[], o: { inLine: number; running: number; waiting: Set<string> }): string[] {
  if (o.inLine || o.running) return [];
  return items.filter((i) => o.waiting.has(i.id) && i.state !== 'PENDING' && i.state !== 'VERIFY').map((i) => i.id);
}
