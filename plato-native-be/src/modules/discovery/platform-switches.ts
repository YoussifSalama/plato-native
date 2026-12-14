// Which search platforms are switched off, by JobSource name: "ARC" off everywhere,
// "GOOGLE_JOBS:EG" off in one country. Set by the admin Platforms page (PlatformsService fills
// it at boot and every minute). Until it is filled, DISABLED_BOARDS from the env, as before.
let live: Set<string> | null = null;

export function setPlatformsOff(off: Iterable<string> | null) {
  live = off ? new Set(off) : null;
}

const fromEnv = () =>
  new Set(
    (process.env.DISABLED_BOARDS ?? '')
      .split(',')
      .map((s) => s.replace(/\s+/g, '').toUpperCase())
      .filter(Boolean),
  );

/** The switched-off set: "SOURCE" and "SOURCE:COUNTRY" entries. Read per search. */
export const platformsOff = (): Set<string> => live ?? fromEnv();

/** Is this platform off (everywhere, or in `country` when given)? */
export function platformOff(source: string, country?: string) {
  const off = platformsOff();
  return off.has(source) || (!!country && off.has(`${source}:${country}`));
}

/**
 * Does a search call outside sites (the free public ATS boards and open feeds)? Off unless
 * SEARCH_OUTSIDE_SOURCES=on (owner, 2026-12-14: search and filtering run on our own job index only).
 * When on, the per-platform switches above still decide which of them run.
 */
export const outsideSourcesOn = () =>
  (process.env.SEARCH_OUTSIDE_SOURCES ?? '').trim().toLowerCase() === 'on';
