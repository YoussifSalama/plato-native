import { resolveCountry } from './countries';
import { steady } from '../ai/steady';
import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import { metered } from '../usage/usage';

// A search looks for the job that was asked for, under the names employers give it ("Accountant" is also posted as
// "General Accountant"; a "Software Engineer" who shipped React and NestJS as Full Stack, Frontend or Backend
// Developer). Other work the seeker has done is offered beside the results and searched only when they pick it
// (owner, 21 Dec 2026). Any profession, any language.

export const MAX_TITLES = 8;

export interface TitleEvidence {
  // What the seeker (or the chat agent) asked to search for.
  requested: string[];
  // Desired roles saved in preferences.
  preferenceRoles: string[];
  skills: string[];
  seniority: string | null;
  yearsExperience: string | null;
  experiences: {
    title: string;
    technologies: string[];
    description: string | null;
    start: string | null;
    end: string | null;
  }[];
}

export interface PlannedTitle {
  title: string;
  // Shown to the seeker: which part of their background supports it.
  reason: string;
}

// "Lead Generation", "Staff Accountant", "Associate Director" name the job, not a level: kept.
const SENIORITY =
  /^(senior|sr\.?|junior|jr\.?|mid[- ]?level|mid|lead(?!\s+gen)|principal|staff(?!\s+(accountant|nurse|auditor|writer))|associate(?!\s+(director|professor|attorney))|intern|trainee)\s+(?=\S+\s+\S)/i;
// What follows " - " is cut only when it is a place, a work mode or a contract kind ("Engineer - Remote");
// "Senior Manager - Finance" keeps "Finance".
const NOT_TITLE =
  /^(remote|hybrid|on-?site|onsite|contract|full[- ]?time|part[- ]?time|temporary|freelance|\d+|[a-z ]+,\s*[a-z ]+)$/i;

// "Sr. Full-Stack  Developer (Remote)" -> "Full-Stack Developer". Seniority is
// dropped on purpose: ranking against the profile handles level, and a
// level-free title catches postings worded either way.
export function cleanTitle(raw: string): string {
  return raw
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s+[|@,]\s+.*$/, '')
    .replace(/\s+[-–]\s+(.*)$/, (_, rest: string) =>
      NOT_TITLE.test(rest.trim()) || resolveCountry(rest) ? '' : ` ${rest}`,
    )
    .replace(/\s+/g, ' ')
    .trim()
    .replace(SENIORITY, '')
    .trim();
}

// Letters of any script: with a-z alone every Arabic title had the same empty key, and all but one were dropped.
const key = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, '');

// Requested titles always lead and always survive the cap.
export function mergeTitles(...groups: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of groups.flat()) {
    const title = cleanTitle(raw);
    if (title.length < 2 || title.length > 60) continue;
    if (seen.has(key(title))) continue;
    seen.add(key(title));
    out.push(title);
  }
  return out.slice(0, MAX_TITLES);
}

export interface TitlePlan {
  /** Searched: what was asked for, under its other names. */
  titles: PlannedTitle[];
  /** Offered: other work they have done. */
  others: PlannedTitle[];
}

export const MAX_OTHERS = 5;

/** What the search is for: the titles asked, else the target roles, else the latest job. */
const askedOf = (e: TitleEvidence) =>
  [
    e.requested,
    e.preferenceRoles,
    e.experiences.slice(0, 1).map((x) => x.title),
  ]
    .map((g) => mergeTitles(g))
    .find((g) => g.length) ?? [];

const reasonFor = (e: TitleEvidence, title: string) => {
  const has = (g: string[]) =>
    mergeTitles(g).some((t) => key(t) === key(title));
  return has(e.requested)
    ? 'You asked for it'
    : has(e.preferenceRoles)
      ? 'One of your target roles'
      : 'A role you have held';
};

// No model needed: what they asked for is searched; the rest of what they want and have been is offered.
export function fallbackPlan(e: TitleEvidence): TitlePlan {
  const asked = askedOf(e);
  const taken = new Set(asked.map(key));
  const plan = (title: string) => ({ title, reason: reasonFor(e, title) });
  return {
    titles: asked.map(plan),
    others: mergeTitles(
      e.preferenceRoles,
      e.experiences.map((x) => x.title),
    )
      .filter((t) => !taken.has(key(t)))
      .slice(0, MAX_OTHERS)
      .map(plan),
  };
}

// Models like to echo "You asked for it" onto titles nobody asked for.
function honestReason(reason: string | undefined): string | undefined {
  const cleaned = reason
    ?.replace(/^you asked for it\s*(and|plus|,|;|:|-|–)?\s*/i, '')
    .trim();
  return cleaned ? cleaned[0].toUpperCase() + cleaned.slice(1) : undefined;
}

const planned = z.array(z.object({ title: z.string(), reason: z.string() }));
const planSchema = z.object({ titles: planned, others: planned });

const INSTRUCTIONS = `You plan the job titles a job search should use for one person, of any profession.
You receive \`asked\` (the job the search is for) and the evidence of what they can do: past roles with technologies and descriptions, skills, target roles, seniority.

Return two lists.
titles: 3 to 8 titles that find the asked job, closest first.
- Every asked title first, as written. When it is not in English, follow it with its usual English title.
- Then the other names employers post the same work under: accountant -> General Accountant, Financial Accountant; nurse -> Registered Nurse, Staff Nurse; driver -> Delivery Driver, Van Driver; sales representative -> Sales Executive, Account Executive; HR specialist -> HR Generalist, HR Officer.
- When the asked title is broad, the kinds of it their history or skills really show: a Software Engineer with React and Node -> Full Stack Developer, Backend Developer, Frontend Developer, Node.js Developer; an accountant with payroll and payables work -> Payroll Accountant, Accounts Payable Accountant.
- Nothing that is another job, even when they have done it.
others: up to 5 other jobs their history or skills really support, that are not the asked job (an English teacher who also worked in customer service -> Customer Service Representative). Empty when there are none.

Both lists:
- Titles are what EMPLOYERS WRITE ON JOB POSTINGS, never skills ("React"), never sentences. No seniority words (Senior, Junior, Lead), places or company names.
- No trivial respellings ("Fullstack" next to "Full Stack").
- No management titles unless they asked for one or have held one.
- reason: at most 12 words to the person, naming the concrete evidence ("3 years React at Acme", "Payroll and payables at Acme"); for another name of the asked job, "Another name for <asked title>". Write "You asked for it" only for asked titles.`;

// Returns the plan; falls back to the deterministic one on any model failure, so a search never blocks on this step.
export async function planTitles(
  model: string,
  evidence: TitleEvidence,
  timeoutMs = 15_000,
): Promise<TitlePlan> {
  const fallback = fallbackPlan(evidence);
  const asked = fallback.titles.map((t) => t.title);
  try {
    const agent = new Agent({
      name: 'Search Title Planner',
      instructions: INSTRUCTIONS,
      model,
      ...steady(model),
      outputType: planSchema,
    });
    const input = JSON.stringify({
      asked,
      targetRoles: evidence.preferenceRoles,
      seniority: evidence.seniority,
      yearsExperience: evidence.yearsExperience,
      experiences: evidence.experiences.slice(0, 12).map((x) => ({
        ...x,
        description: x.description?.slice(0, 500) ?? null,
      })),
      skills: evidence.skills.slice(0, 60),
    });
    const result = await Promise.race([
      run(agent, input).then((r) => metered('discovery.titles', model, r)),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('title planning timed out')),
          timeoutMs,
        ),
      ),
    ]);
    const out = result.finalOutput ?? { titles: [], others: [] };
    const known = [...fallback.titles, ...fallback.others];
    const withReason = (list: { title: string; reason: string }[]) => {
      const said = new Map(
        list.map((p) => [key(cleanTitle(p.title)), p.reason.trim()]),
      );
      return (title: string): PlannedTitle => ({
        title,
        reason:
          known.find((f) => key(f.title) === key(title))?.reason ??
          honestReason(said.get(key(title))) ??
          'Fits your background',
      });
    };
    const titles = mergeTitles(
      asked,
      out.titles.map((p) => p.title),
    );
    if (!titles.length) return fallback;
    const taken = new Set(titles.map(key));
    return {
      titles: titles.map(withReason(out.titles)),
      others: mergeTitles(out.others.map((p) => p.title))
        .filter((t) => !taken.has(key(t)))
        .slice(0, MAX_OTHERS)
        .map(withReason(out.others)),
    };
  } catch {
    return fallback;
  }
}
