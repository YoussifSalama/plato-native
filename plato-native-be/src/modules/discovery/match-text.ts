import { Prisma } from '@prisma/client';
import { ROLE_SUFFIX } from './adapters/local-index.adapter';

// The results search box: every word must appear somewhere in the job (title,
// company, place or description), in any order and any case. "react cairo"
// finds a React job in Cairo; the whole phrase never has to appear as typed.
// ponytail: regex scan per word, fine for one seeker's few thousand matches; a Mongo text index if it gets slow.
const FIELDS = ['title', 'company', 'location', 'description'] as const;

export function textWhere(q: string | undefined): Prisma.JobWhereInput[] {
  const words = (q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
  return words.map((w) => ({
    OR: FIELDS.map((f) => ({ [f]: { contains: w, mode: 'insensitive' } })),
  }));
}

// One searched title as the words a job title must hold, the stem the search itself uses ("Frontend Engineer" ->
// frontend; "Data Scientist" -> data, scientist), so a title's group holds what that title found (owner, 30 Nov).
export function titleWords(title: string): string[] {
  const t = title.trim();
  const stem = t.replace(ROLE_SUFFIX, '').trim() || t;
  return stem
    .toLowerCase()
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 6);
}
export const titleWhere = (
  title: string | undefined,
): Prisma.JobWhereInput[] =>
  title
    ? titleWords(title).map((w) => ({
        title: { contains: w, mode: 'insensitive' },
      }))
    : [];
// Any order, and "frontend" finds "Front End" (2026-12-04 audit: board titles were matched in exact word order).
export const titleHas = (title: string, jobTitle: string) => {
  const j = jobTitle.toLowerCase();
  const joined = j.replace(/[\s-]+/g, '');
  return titleWords(title).every((w) => j.includes(w) || joined.includes(w));
};
