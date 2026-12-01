import { BOARDS } from '../discovery/adapters/boards.adapter';

// Every platform a search can call: 23 on Apify (21 boards, LinkedIn, company career sites)
// and 8 free ones. Keys are JobSource names, the same the search's switches use.
export interface PlatformDef {
  key: string;
  label: string;
  actorId: string | null; // null = free, no Apify
}

const LABELS: Record<string, string> = {
  LINKEDIN: 'LinkedIn',
  CAREER_SITE: 'Company career sites',
  INDEED: 'Indeed',
  GOOGLE_JOBS: 'Google Jobs',
  ZIPRECRUITER: 'ZipRecruiter',
  GLASSDOOR: 'Glassdoor',
  TALENT: 'Talent.com',
  JOBBANK: 'Job Bank Canada',
  JOBILLICO: 'Jobillico',
  DICE: 'Dice',
  HANDSHAKE: 'Handshake',
  BUILTIN: 'Built In',
  WUZZUF: 'Wuzzuf',
  BAYT: 'Bayt',
  NAUKRIGULF: 'NaukriGulf',
  GULFTALENT: 'GulfTalent',
  WEWORKREMOTELY: 'We Work Remotely',
  WORKINGNOMADS: 'Working Nomads',
  WELLFOUND: 'Wellfound',
  ARC: 'Arc.dev',
  DYNAMITEJOBS: 'Dynamite Jobs',
  JOBGETHER: 'Jobgether',
  NODESK: 'NoDesk',
  GREENHOUSE: 'Greenhouse',
  LEVER: 'Lever',
  ASHBY: 'Ashby',
  WORKABLE: 'Workable',
  REMOTIVE: 'Remotive',
  HIMALAYAS: 'Himalayas',
  REMOTEOK: 'Remote OK',
  JOBICY: 'Jobicy',
};

export const LINKEDIN_ACTOR = 'curious_coder~linkedin-jobs-scraper';
export const CAREER_SITE_ACTOR = 'fantastic-jobs~career-site-job-listing-api';
const FREE = [
  'GREENHOUSE',
  'LEVER',
  'ASHBY',
  'WORKABLE',
  'REMOTIVE',
  'HIMALAYAS',
  'REMOTEOK',
  'JOBICY',
];

export const PLATFORMS: PlatformDef[] = [
  { key: 'LINKEDIN', label: LABELS.LINKEDIN, actorId: LINKEDIN_ACTOR },
  { key: 'CAREER_SITE', label: LABELS.CAREER_SITE, actorId: CAREER_SITE_ACTOR },
  ...BOARDS.map((b) => ({
    key: b.source,
    label: LABELS[b.source] ?? b.source,
    actorId: b.actorId,
  })),
  ...FREE.map((key) => ({ key, label: LABELS[key], actorId: null })),
];

export const platformByKey = new Map(PLATFORMS.map((p) => [p.key, p]));

export const platformByActor = new Map(
  PLATFORMS.filter((p) => p.actorId).map((p) => [p.actorId!, p]),
);
