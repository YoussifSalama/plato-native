// Every platform a search can call: all free public endpoints and feeds. Keys are JobSource
// names, the same the search's switches use.
export interface PlatformDef {
  key: string;
  label: string;
}

export const PLATFORMS: PlatformDef[] = [
  { key: 'GREENHOUSE', label: 'Greenhouse' },
  { key: 'LEVER', label: 'Lever' },
  { key: 'ASHBY', label: 'Ashby' },
  { key: 'WORKABLE', label: 'Workable' },
  { key: 'REMOTIVE', label: 'Remotive' },
  { key: 'HIMALAYAS', label: 'Himalayas' },
  { key: 'REMOTEOK', label: 'Remote OK' },
  { key: 'JOBICY', label: 'Jobicy' },
];

export const platformByKey = new Map(PLATFORMS.map((p) => [p.key, p]));
