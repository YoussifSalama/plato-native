import { inline, plainOpening, strongVerb } from '../cv/cv.engine';
import { groupOf, proven, skillsIn } from '../terms';

// A fact's wording for the letter, in code (0 AI). The fact's own words, never widened: "Acme Fleet
// (...): Built about 70% of the NestJS backend across 10 modules: trips, ..." gives the project
// "Acme Fleet" and "built about 70% of the NestJS backend across 10 modules", never "built Acme Fleet".

export interface FactPhrase {
  project: string | null; // "Acme Fleet" when the fact opens "Acme Fleet, a ... (stack): Built ..."
  full: string; // the whole action, after "I ": "built about 70% of ... back office"
  short: string; // the same, its trailing list or second clause dropped (narrower, never wider)
  scope: string[]; // the words that bound the claim: "about 70%", "part of", ...
  ref: string; // paragraph 1's short reference: scope + object, no list ("built about 70% of the NestJS backend")
  name: string; // paragraph 3's name for it, no numbers or scope: "the Acme Fleet backend", "the operations dashboard"
  head: string; // the thing it is about: "backend", "dashboard"
  named: boolean; // it built one nameable thing, so "how I built <name>" reads right
}

// A fact that opens with a role, not a verb: "Sole developer of ..." -> "was the sole developer of ...".
const ROLE_OPENER =
  /^(sole|solo|lead|main|primary|principal|co-?founder|founder|owner|maintainer|author|creator|(\w+\s){0,2}(developer|engineer|architect|owner|maintainer|designer))\b/i;
const SCOPE =
  /\b(?:about|around|roughly|nearly|over|almost)?\s*\d+(?:\.\d+)?\s*%|\b(?:part|portion|half|most|some|parts) of\b|\b\d+\s+of\s+(?:the\s+)?\d+\b/gi;

/** The verb of a fact that made something: only then may the letter say "how I built" it. */
const BUILDING =
  /^(re)?(buil[dt]|develop|creat|design|implement|engineer|architect|set up|launch|ship|rebuil)/i;
export const builds = (value: string) =>
  BUILDING.test(actionOf(value)) || ROLE_OPENER.test(actionOf(value));
const actionOf = (value: string) =>
  value.trim().replace(/^[^:]{3,200}?:\s+(?=[A-Z])/, '');
/** The fact reads after "I": it opens with a verb that is not a gerund, or with a role ("Sole developer of"). */
export const sayable = (value: string) => {
  const a = actionOf(value);
  if (ROLE_OPENER.test(a)) return true;
  return (
    plainOpening(a) === a.replace(/^\p{Ll}/u, (c) => c.toUpperCase()) &&
    strongVerb(a) &&
    !/^\w+ing\b/i.test(a)
  );
};

const lowerFirst = (s: string) =>
  // "Built" -> "built"; an acronym or name ("AWS", "NestJS") keeps its case.
  /^[A-Z][a-z]/.test(s) && !/^[A-Z][a-z]+[A-Z]/.test(s.split(/\s/)[0])
    ? s[0].toLowerCase() + s.slice(1)
    : s;

/** "Sole developer of X" -> "was the sole developer of X"; "Built X" -> "built X". */
export const asClause = (action: string) =>
  ROLE_OPENER.test(action)
    ? `was the ${action[0].toLowerCase()}${action.slice(1)}`
    : lowerFirst(action);

// Where a reference stops: the detail after the object ("across 10 modules", "with real-time events").
const DETAIL =
  /\s+(?:across|including|covering|with|using|via|through|spanning|managed|for)\b/i;
const plural = (w: string) =>
  /[^s]s$/i.test(w)
    ? w
    : /(s|x|ch|sh)$/i.test(w)
      ? `${w}es`
      : /[^aeiou]y$/i.test(w)
        ? `${w.slice(0, -1)}ies`
        : `${w}s`;

/**
 * Paragraph 3's skill area for a fact: the fact's own skill that proves the requirement, with what it
 * is about ("NestJS backends", "Next.js dashboards"). Never a skill of the JD title (`avoid`).
 */
export function areaOf(
  value: string,
  requirement: string,
  avoid: string[],
): string {
  const p = factPhrase(value);
  const wants = requirement.split(' / ');
  const own = skillsIn(value).filter((s) => !avoid.includes(s));
  const skill =
    own.find(
      (s) => p.ref.includes(s) && wants.some((w) => proven([s]).has(w)),
    ) ??
    own.find((s) => wants.some((w) => proven([s]).has(w))) ??
    null;
  // Outside the dictionary the skill is the area itself ("wound care"), not a kind of product.
  if (skill && groupOf(skill) === 'Skills') return inline(skill);
  return skill ? `${skill} ${plural(p.head)}` : plural(p.head);
}

export function factPhrase(value: string): FactPhrase {
  const text = value.trim().replace(/\.$/, '');
  // "Project, what it is (stack): Action ..." -> project + action.
  const m = text.match(/^([^:]{3,200}?):\s+(?=[A-Z])([\s\S]+)$/);
  const project = m ? m[1].split(/\s*[,(]/)[0].trim() : null;
  // A name ("Acme Fleet", "Beta Store"), not a sentence ("Reduced latency"): every word capitalised.
  const okProject =
    project && /^([A-Z0-9][\w.&'-]*\s?){1,5}$/.test(project) ? project : null;
  const action = okProject && m ? m[2] : text;
  // Short: drop a trailing list ("...: trips, requests, ...") and a second clause (", and of ...").
  const short = action
    .split(/:\s/)[0]
    .split(/,\s+and\s+/)[0]
    .trim();
  const scope = [...action.matchAll(SCOPE)].map((x) => x[0].trim());
  // The reference: the short version cut before its detail, unless that would drop the scope.
  // ... or before its second clause ("prepared the statements, cutting closing time from ...").
  const stops = [short.search(DETAIL), short.search(/,\s/)].filter(
    (x) => x > 0 && short.slice(0, x).split(/\s+/).length >= 3,
  );
  const at = stops.length ? Math.min(...stops) : -1;
  const ref = asClause(
    at > 0 && scope.every((x) => short.slice(0, at).includes(x))
      ? short.slice(0, at)
      : short,
  );
  // The name: the object (after the last "the"/"a"), without numbers or skills, under the project.
  const object =
    ref.match(/^.*\b(?:the|a|an)\s+([^,]+)$/i)?.[1] ??
    ref.split(/\s+/).slice(-1)[0];
  const words = object.split(/\s+/);
  const head = words[words.length - 1].replace(/[^\w-]/g, '');
  const plain = words.filter((w) => !/\d/.test(w) && !skillsIn(w).length);
  const name = `the ${okProject ? `${okProject} ` : ''}${(plain.length ? plain : [head]).join(' ')}`;
  return {
    project: okProject,
    full: asClause(action),
    short: asClause(short),
    scope,
    ref,
    name,
    head,
    named:
      builds(value) &&
      !skillsIn(head).length &&
      (okProject !== null || /\b(the|a|an)\s+[^,]+$/i.test(ref)) &&
      !/\s(used|by|for|in|with|and|to|under)\s/i.test(object),
  };
}
