import type { Prisma } from '@prisma/client';
import type { JobSeekerSnapshot } from '../discovery/job-seeker-snapshot';
import { titleHas, titleWords } from '../discovery/match-text';
import type { Linked } from '../occupation/occupation.service';
import type { OccupationService } from '../occupation/occupation.service';
import { groupOf } from '../occupation/occupations';

// Followed companies send only the seeker's own work (owner, 22 Dec): the occupation of what they look for, the
// same one the search finds first (module 1). Shared by the alert matcher, the Following page, the Jobs page's
// Following tab and Home, so every count is what the alerts send.

/**
 * The work they look for: occupation codes, the titles' names (as asked and in plain English), and the single
 * occupations of the jobs on their CV (which work inside a wished general group is theirs).
 */
export interface Work {
  codes: string[];
  names: string[];
  past?: string[];
}
export const NO_WORK: Work = { codes: [], names: [] };

/** What they look for: the titles they wished for (preferences), else their latest job (the search's rule). */
export const wantedTitles = (
  s: Pick<JobSeekerSnapshot, 'roles' | 'experiences'>,
) =>
  s.roles.length
    ? s.roles
    : s.experiences
        .slice(0, 1)
        .map((e) => e.title)
        .filter(Boolean);

/** Titles read by OccupationService as one Work. */
export const workOf = (linked: Map<string, Linked>): Work => ({
  codes: [
    ...new Set(
      [...linked.values()].map((l) => l.code).filter((c): c is string => !!c),
    ),
  ],
  names: [
    ...new Set(
      [...linked.entries()].flatMap(([t, l]) => [t, l.plain]).filter(Boolean),
    ),
  ],
});

/** Their work, each title read once (cached). No codes: no title to go on, nothing is sent. */
export async function wantedWork(
  occupations: OccupationService | undefined,
  snapshot: Pick<JobSeekerSnapshot, 'roles' | 'experiences'>,
): Promise<Work> {
  const titles = wantedTitles(snapshot);
  if (!occupations || !titles.length) return NO_WORK;
  const [work, past] = await Promise.all([
    occupations.of(titles).then(workOf),
    occupations.knownCodes(
      snapshot.experiences.map((e) => e.title).filter(Boolean),
    ),
  ]);
  return { ...work, past: past.filter((c) => !isGroup(c)) };
}

// A title read only as its general group ("English Teacher" as school teachers, 2330) says too little: like the
// search (module 1), a job of that group (or read as the group alone) is the same work only when its title holds the
// title's words, or when its occupation is one the seeker held (CV: "Full Stack Developer" in "Software Engineer").
function isGroup(c: string) {
  return c === groupOf(c);
}
const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Is this job the work they look for? */
export const sameOccupation = (
  work: Work,
  job: { occupation?: string | null; title: string },
) =>
  !!job.occupation &&
  work.codes.some((c) =>
    !isGroup(c)
      ? c === job.occupation
      : job.occupation!.startsWith(c) &&
        (!!work.past?.includes(job.occupation!) ||
          work.names.some((n) => titleHas(n, job.title))),
  );

// The CV's occupations inside a wished group.
const pastIn = (work: Work, group: string) =>
  (work.past ?? []).filter((p) => p.startsWith(group));

// Each name as the words a job title must hold (names with no word left are dropped: they would match anything).
const wordSets = (work: Work) =>
  work.names.map(titleWords).filter((w) => w.length > 0);

/** The same rule as a database condition. */
export const occupationWhere = (work: Work): Prisma.JobWhereInput => {
  const words = wordSets(work);
  return {
    OR: work.codes.flatMap((c): Prisma.JobWhereInput[] =>
      !isGroup(c)
        ? [{ occupation: c }]
        : words.length || pastIn(work, c).length
          ? [
              {
                AND: [
                  { occupation: { startsWith: c } },
                  {
                    OR: [
                      ...words.map((ws) => ({
                        AND: ws.map((w) => ({
                          title: { contains: w, mode: 'insensitive' as const },
                        })),
                      })),
                      ...pastIn(work, c).map((p) => ({ occupation: p })),
                    ],
                  },
                ],
              },
            ]
          : [],
    ),
  };
};

/** The same rule as a raw Mongo filter (aggregations); never empty, so Mongo accepts it. */
export const occupationMatch = (work: Work) => {
  const words = wordSets(work);
  const or = work.codes.flatMap((c): Record<string, unknown>[] =>
    !isGroup(c)
      ? [{ occupation: c }]
      : words.length || pastIn(work, c).length
        ? [
            {
              $and: [
                { occupation: { $regex: `^${c}` } },
                {
                  $or: [
                    ...words.map((ws) => ({
                      $and: ws.map((w) => ({
                        title: { $regex: escapeRx(w), $options: 'i' },
                      })),
                    })),
                    ...pastIn(work, c).map((p) => ({ occupation: p })),
                  ],
                },
              ],
            },
          ]
        : [],
  );
  return or.length ? { $or: or } : { occupation: { $in: [] as string[] } };
};
