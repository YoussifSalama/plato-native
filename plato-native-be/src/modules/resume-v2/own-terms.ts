import dataset from './skills-dataset.json';
import { sectionOf } from './truth-extractor';

// The skills a CV lists itself, in its own words: the items of its Skills section, whatever the profession.

export const BLACKLIST = new Set(
  dataset.keyword_blacklist.map((k) => k.toLowerCase()),
);
/** Said by everyone, shown by nothing: never a skill of a CV or a posting. */
export const SOFT =
  /\b(communicat\w*|team ?(work\w*|player|spirit)|problem[- ]solv\w*|time management|hard[- ]?work\w*|(fast|quick) learner|multi-?task\w*|under pressure|attention to detail|detail[- ]oriented|creativ\w*|self[- ](motivated|starter)|adaptab\w*|flexib\w*|punctual\w*|interpersonal|positive attitude|work ethic)\b/i;

export function ownTerms(cvText: string): string[] {
  const out: string[] = [];
  let on = false;
  for (const raw of cvText.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const section = sectionOf(line);
    if (section) {
      on = section === 'skills';
      continue;
    }
    if (!on) continue;
    // "Accounting: IFRS, month-end close" -> the items, without the label.
    for (const item of line
      .replace(/^[^:,]{2,40}:\s*/, '')
      .split(/\s*[,;|•▪●·/]\s*|\s+[–—-]\s+|\t+/)) {
      const t = item
        .replace(/^[-*–]\s*/, '')
        .replace(/\s*\([^)]*\)?/g, '')
        .replace(/[.:]+$/, '')
        .trim();
      if (
        t.length > 1 &&
        t.split(' ').length <= 4 &&
        /\p{L}/u.test(t) &&
        !SOFT.test(t) &&
        !BLACKLIST.has(t.toLowerCase())
      )
        out.push(t);
    }
  }
  return [...new Set(out)].slice(0, 40);
}
