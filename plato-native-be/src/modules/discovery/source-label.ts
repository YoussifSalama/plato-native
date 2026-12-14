// Where a job comes from, in words a seeker may see. The job index is fed by a data vendor whose name is never
// shown (owner, 14 Dec 2026): a company career-site job shows its hiring system ("Workday", "Greenhouse") or
// "Company site"; a LinkedIn job shows "LinkedIn".

// The index's ats_source values (the vendor's names) → the hiring system's own name. Anything not listed is
// "Company site".
const ATS: Record<string, string> = {
  greenhouse: 'Greenhouse',
  'lever.co': 'Lever',
  lever: 'Lever',
  workable: 'Workable',
  workday: 'Workday',
  jazzhr: 'JazzHR',
  zoho: 'Zoho Recruit',
  ashby: 'Ashby',
  successfactors: 'SuccessFactors',
  teamtailor: 'Teamtailor',
  manatal: 'Manatal',
  smartrecruiters: 'SmartRecruiters',
  oraclecloud: 'Oracle',
  icims: 'iCIMS',
  bamboohr: 'BambooHR',
  recruitee: 'Recruitee',
  factorial: 'Factorial',
  phenompeople: 'Phenom',
  'join.com': 'JOIN',
  personio: 'Personio',
  rippling: 'Rippling',
  dayforce: 'Dayforce',
  taleo: 'Taleo',
  breezy: 'Breezy HR',
  adp: 'ADP',
  eightfold: 'Eightfold',
  avature: 'Avature',
  freshteam: 'Freshteam',
  paycor: 'Paycor',
  comeet: 'Comeet',
  paycom: 'Paycom',
  softgarden: 'softgarden',
  digitalrecruiters: 'DigitalRecruiters',
  dover: 'Dover',
  ultipro: 'UKG',
  pinpoint: 'Pinpoint',
  careerplug: 'CareerPlug',
  trakstar: 'Trakstar',
  csod: 'Cornerstone',
};

// Rows from before the index (and the 7 pasted links): their board by name.
const SOURCE: Record<string, string> = {
  LINKEDIN: 'LinkedIn',
  GREENHOUSE: 'Greenhouse',
  LEVER: 'Lever',
  ASHBY: 'Ashby',
  WORKABLE: 'Workable',
  MANUAL: 'Your link',
  INDEED: 'Indeed',
  GOOGLE_JOBS: 'Google Jobs',
  ZIPRECRUITER: 'ZipRecruiter',
  GLASSDOOR: 'Glassdoor',
  WUZZUF: 'Wuzzuf',
  BAYT: 'Bayt',
  REMOTIVE: 'Remotive',
  JOBICY: 'Jobicy',
  REMOTEOK: 'Remote OK',
  HIMALAYAS: 'Himalayas',
  JOOBLE: 'Jooble',
  ADZUNA: 'Adzuna',
};

export const COMPANY_SITE = 'Company site';

/** The seeker-facing name of where this job is posted. Never the index vendor's name. */
export function sourceLabel(job: {
  source: string;
  ats_source?: string | null;
}): string {
  if (job.source === 'FANTASTIC_JOBS' || job.source === 'CAREER_SITE') {
    const ats = (job.ats_source ?? '').trim().toLowerCase();
    return ATS[ats] ?? COMPANY_SITE;
  }
  return SOURCE[job.source] ?? COMPANY_SITE;
}
