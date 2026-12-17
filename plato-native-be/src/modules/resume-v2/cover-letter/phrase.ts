// A fact's wording for the letter, in code (0 AI). The fact's own words, never widened: "Acme Fleet
// (...): Built about 70% of the NestJS backend across 10 modules: trips, ..." gives the project
// "Acme Fleet" and "built about 70% of the NestJS backend across 10 modules", never "built Acme Fleet".

export interface FactPhrase {
  project: string | null; // "Acme Fleet" when the fact opens "Acme Fleet, a ... (stack): Built ..."
  full: string; // the whole action, after "I ": "built about 70% of ... back office"
  short: string; // the same, its trailing list or second clause dropped (narrower, never wider)
  scope: string[]; // the words that bound the claim: "about 70%", "part of", ...
}

// A fact that opens with a role, not a verb: "Sole developer of ..." -> "was the sole developer of ...".
const ROLE_OPENER =
  /^(sole|solo|lead|main|primary|principal|co-?founder|founder|owner|maintainer|author|creator|(\w+\s){0,2}(developer|engineer|architect|owner|maintainer|designer))\b/i;
const SCOPE =
  /\b(?:about|around|roughly|nearly|over|almost)?\s*\d+(?:\.\d+)?\s*%|\b(?:part|portion|half|most|some|parts) of\b|\b\d+\s+of\s+(?:the\s+)?\d+\b/gi;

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

export function factPhrase(value: string): FactPhrase {
  const text = value.trim().replace(/\.$/, '');
  // "Project, what it is (stack): Action ..." -> project + action.
  const m = text.match(/^([^:]{3,200}?):\s+(?=[A-Z])([\s\S]+)$/);
  const project = m ? m[1].split(/\s*[,(]/)[0].trim() : null;
  // A name ("Acme Fleet", "Hatly Store"), not a sentence ("Reduced latency"): every word capitalised.
  const okProject =
    project && /^([A-Z0-9][\w.&'-]*\s?){1,5}$/.test(project) ? project : null;
  const action = okProject && m ? m[2] : text;
  // Short: drop a trailing list ("...: trips, requests, ...") and a second clause (", and of ...").
  const short = action
    .split(/:\s/)[0]
    .split(/,\s+and\s+/)[0]
    .trim();
  return {
    project: okProject,
    full: asClause(action),
    short: asClause(short),
    scope: [...action.matchAll(SCOPE)].map((x) => x[0].trim()),
  };
}
