import { JobRemoteType } from '@prisma/client';

// Work mode from a posting's own text, for the many boards whose fields don't say it
// (2026-12-04: 429 of 503 postings were dropped from a remote search as "unknown").
// Keywords only, no AI: phrases a posting uses to state its setup, not every "remote"/"hybrid"
// ("remote teams", "hybrid cloud" say nothing about where the job is done).
// ponytail: English phrases only; Arabic/French postings stay unknown (kept, shown "unclear").

const HYBRID = [
  /\bhybrid[\s-]+(work|working|role|position|job|schedule|arrangement|set-?up|model|mode|basis|opportunity|policy|workplace|office|remote)\b/,
  /\b(location|workplace(\s*type)?|work\s*(type|mode|model|arrangement|set-?up|style|location)|job\s*type|position\s*type|employment\s*type|work\s*environment)\s*[:\-–]\s*(fully\s+)?hybrid\b/,
  /\bthis\s+(is\s+an?|role\s+is|position\s+is|job\s+is)\s+(an?\s+)?hybrid\b/,
  /\(\s*hybrid\s*\)/,
  /\b\d\s*(-\s*\d\s*)?days?\s*(a|per|\/)\s*week\s*(in|at|from)\s*(the|our)?\s*office\b/,
  /\b\d\s*(-\s*\d\s*)?days?\s*(in|at|from)\s*(the|our)?\s*office\b/,
];

const NOT_REMOTE = [
  /\b(not\s+(a\s+)?remote|no\s+remote|non-?remote|not\s+open\s+to\s+remote)\b/,
  /\bremote\s+(work\s+)?(is\s+)?not\s+(available|possible|an\s+option|offered|supported)\b/,
];

const REMOTE = [
  /\b(fully|100\s*%|completely|entirely|permanently|full[\s-]time|totally)\s+remote(ly)?\b/,
  /\bremote[\s-]+(first|only|friendly|based|position|role|job|opportunity|work|working|contract|contractor|consultant|employee|employment|set-?up|basis)\b/,
  /\bwork(ing)?\s+(from\s+home|remotely|from\s+anywhere)\b/,
  /\bwork[\s-]from[\s-]home\b/,
  /\bwfh\b/,
  /\bhome[\s-]based\b/,
  /\btelecommut/,
  /\b(location|workplace(\s*type)?|work\s*(type|mode|model|arrangement|set-?up|style|location)|job\s*type|position\s*type|employment\s*type|work\s*environment)\s*[:\-–]\s*(fully\s+)?remote\b/,
  /\bthis\s+(is\s+a|role\s+is|position\s+is|job\s+is|opportunity\s+is)\s+(fully\s+|100\s*%\s+)?remote\b/,
  /\(\s*remote\s*\)/,
  /\bremote\s*[-–,(:]\s*(worldwide|global|anywhere|us|usa|uk|emea|mena|europe|gcc|latam|apac)\b/,
];

const ONSITE = [
  /\b(fully|100\s*%|5\s*days?)\s*(on[\s-]?site|in[\s-]office|in\s+the\s+office)\b/,
  /\bon[\s-]?site\s+(role|position|job|work|working|basis|only|opportunity|presence|employment)\b/,
  /\b(work|working|based|located)\s+on[\s-]?site\b/,
  /\boffice[\s-]based\b/,
  /\bin[\s-]office\s+(role|position|job|work|basis)\b/,
  /\bwork(ing)?\s+from\s+(the|our)\s+office\b/,
  /\bwfo\b/,
  /\b(location|workplace(\s*type)?|work\s*(type|mode|model|arrangement|set-?up|style|location)|job\s*type|position\s*type|employment\s*type|work\s*environment)\s*[:\-–]\s*(on[\s-]?site|in[\s-]office|office)\b/,
  /\(\s*on[\s-]?site\s*\)/,
  /\bthis\s+(is\s+an?|role\s+is|position\s+is|job\s+is)\s+(an?\s+)?(on[\s-]?site|office[\s-]based|in[\s-]office)\b/,
];

const any = (res: RegExp[], text: string) => res.some((re) => re.test(text));

// Hybrid first (hybrid posts talk about both home and office), then an explicit "not remote",
// then remote, then on-site. null = the text does not say.
export function workModeFromText(
  text: string | null | undefined,
): JobRemoteType | null {
  if (!text) return null;
  const t = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (any(HYBRID, t)) return JobRemoteType.HYBRID;
  if (any(NOT_REMOTE, t)) return JobRemoteType.ONSITE;
  if (any(REMOTE, t)) return JobRemoteType.REMOTE;
  if (any(ONSITE, t)) return JobRemoteType.ONSITE;
  return null;
}

// The source's own field wins; the description only fills a gap.
export const workModeOf = (job: {
  remote_type: string;
  description?: string | null;
}) =>
  job.remote_type !== JobRemoteType.UNKNOWN
    ? (job.remote_type as JobRemoteType)
    : (workModeFromText(job.description) ?? JobRemoteType.UNKNOWN);
