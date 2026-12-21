import { TfIdf, WordTokenizer, stopwords } from 'natural';
import dataset from './skills-dataset.json';
import { skillsIn } from './terms';

// ENGINE 2: JD Analyzer. The whole posting, never cut. Code finds the skills (dictionary), what is a
// must and what is a plus, the OR groups ("one of Python, Node") and up to 15 keywords: skills only,
// ordered by must/plus and TF-IDF against other postings, minus a blacklist. A small model may only
// reorder those keywords and add OR groups the posting states (review.ts); it cannot add a word.

export interface Requirement {
  any_of: string[]; // one skill, or an OR group: any one of them satisfies it
  line: string; // the posting line it comes from
}
export interface JdAnalysis {
  title: string; // exactly as posted
  company: string;
  role: string | null; // the role words in the title ("Full Stack Developer"), for title matching
  must_have: Requirement[];
  nice_to_have: Requirement[];
  top_keywords: string[]; // 12-15, most important first
  or_groups: string[][];
  company_specific: string | null; // one line about the company or role from the posting itself
  terms?: string[]; // the skills the posting names in its own words (posting-terms.ts), any profession
}

// A line that marks its skills as a plus, not a must.
const NICE =
  /\b(plus|nice[- ]to[- ]have|preferred|bonus|advantage|desirable|ideally|optional)\b/i;
// A heading after which every skill is optional (Workday's "Optional Skills" list, "Nice to have").
const NICE_HEADING =
  /^(optional skills|nice[- ]to[- ]have|preferred (skills|qualifications)|bonus( points)?)\b/i;
const MUST_HEADING =
  /^(required skills|requirements|qualifications|must[- ]have|what you('ll)? (need|bring)|summary|essential)/i;

const ROLE =
  /\b((?:senior|junior|lead|principal|staff|mid(?:-level)?)\s+)?((?:[a-z+.#/-]+\s){0,3}?(?:developer|engineer|architect|designer|analyst|scientist|manager|consultant|administrator|specialist|programmer))\b/i;
const GRADE =
  /\b(senior|sr\.?|junior|jr\.?|lead|principal|staff(?= )|chief|entry[- ]level|mid[- ]level|full[- ]time|part[- ]time|remote|hybrid|urgent(ly)?|hiring|needed|required|fresh(er)?|graduate)(?![a-z])/gi;
/** The role words of a title: "ETIC, Full Stack Developer( Node.js + React), Senior Associate" -> "Full Stack Developer". */
export function roleOf(title: string): string | null {
  const m = title.replace(/\(.*?\)/g, ' ').match(ROLE);
  if (m)
    return m[2]
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\w/, (c) => c.toUpperCase());
  // Every other profession: the title's first part, without its grade ("Senior Accountant - Cairo" -> "Accountant").
  const first = title
    .replace(/\(.*?\)/g, ' ')
    .split(/\s*[,|/]\s*|\s+[-–—]\s+/)
    .map((p) => p.replace(GRADE, ' ').replace(/\s+/g, ' ').trim())
    .find(Boolean);
  return first && first.split(' ').length <= 5
    ? first.replace(/^\w/, (c) => c.toUpperCase())
    : null;
}

/** Lines that are the company describing itself, not the job (left out of keywords). */
const BOILERPLATE =
  /^(at |about |our |we are|who we are|equal opportunity|line of service|industry\/sector|specialism|management level|travel requirements|available for work visa|government clearance|job posting end date|desired languages|degrees\/field|certifications \(if blank)/i;

const tokenizer = new WordTokenizer();
const STOP = new Set([
  ...stopwords,
  'experience',
  'ability',
  'skills',
  'strong',
  'work',
  'working',
  'team',
  'role',
  'job',
  'years',
  'year',
  'good',
  'excellent',
  'knowledge',
  'including',
  'etc',
  'will',
  'must',
  'plus',
  'well',
  'using',
  'related',
  'field',
  'degree',
  'level',
  'within',
  'across',
  'new',
  'also',
  'like',
  'blank',
  'specified',
  'required',
  'preferred',
  'optional',
  'essential',
  'attributes',
  'previous',
  'solid',
  'proficient',
  'fully',
  'especially',
  'existing',
  'one',
  'these',
  'yes',
  'no',
  'not',
]);

/** Content words and two-word phrases of a text, for TF-IDF. */
function terms(text: string): string[] {
  const words = tokenizer
    .tokenize(text.toLowerCase())
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
  const bigrams = words.slice(1).map((w, i) => `${words[i]} ${w}`);
  return [...words, ...bigrams];
}

/** TF-IDF of a skill in this posting against other postings: how much more this job leans on it than jobs
 * in general (orders skills of the same importance). */
export function tfidfOf(
  description: string,
  others: string[],
): (skill: string) => number {
  const tfidf = new TfIdf();
  tfidf.addDocument(terms(description));
  for (const o of others) tfidf.addDocument(terms(o));
  return (skill) => tfidf.tfidf(terms(skill).join(' '), 0);
}

// Never a keyword, whatever the posting says (owner, 17 Dec): degrees, departments, filler.
const BLACKLIST = new Set(
  (dataset as { keyword_blacklist: string[] }).keyword_blacklist.map((k) =>
    k.toLowerCase(),
  ),
);

export function analyzeJd(
  job: { title: string; company: string; description: string },
  others: string[],
): JdAnalysis {
  const lines = job.description
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const must: Requirement[] = [];
  const nice: Requirement[] = [];
  const weight = new Map<string, number>(); // skill -> importance (must 3, plus 1, optional list 0.3)
  const or_groups: string[][] = [];
  const bodyLines: string[] = []; // what TF-IDF reads: not the company's boilerplate, not a list of optional skills
  let mode: 'must' | 'nice' | 'list' = 'must';
  const seen = new Set<string>();
  const push = (
    list: Requirement[],
    any_of: string[],
    line: string,
    w: number,
  ) => {
    for (const s of any_of) weight.set(s, (weight.get(s) ?? 0) + w);
    const key = any_of.join('|');
    if (seen.has(key) || any_of.every((s) => seen.has(s))) return;
    seen.add(key);
    any_of.forEach((s) => seen.add(s));
    list.push({ any_of, line });
  };

  for (const line of lines) {
    if (NICE_HEADING.test(line)) {
      mode = 'list';
      continue;
    }
    if (MUST_HEADING.test(line)) mode = 'must';
    if (BOILERPLATE.test(line)) continue;
    if (mode !== 'list' && line.split(' ').length > 2) bodyLines.push(line); // one-word lines are labels ("Advisory")
    const found = skillsIn(line);
    if (!found.length) continue;
    if (mode === 'list') {
      for (const s of found) push(nice, [s], line, 0.3);
      continue;
    }
    // "React (preferably Next.js)": the bracket is a plus, the rest of the line a must.
    const pref = line.match(/\((?:preferably|ideally|bonus:?)\s+([^)]+)\)/i);
    const prefSkills = pref ? skillsIn(pref[1]) : [];
    const rest = found.filter((s) => !prefSkills.includes(s));
    for (const s of prefSkills) push(nice, [s], line, 1);
    if (!rest.length) continue;
    const isNice = NICE.test(line.replace(pref?.[0] ?? '', ''));
    // "an ERP system such as SAP or Oracle", "CRM (Salesforce or HubSpot)": one requirement, met by any of them.
    const like = line.match(
      /^(.*?)(?:,?\s+(?:such as|like|e\.g\.?,?)|\s*\((?:e\.g\.?,?|such as|like)?(?=[^)]* or ))\s*([^);.]+)/i,
    );
    const kind = like && skillsIn(like[1].split(' ').slice(-4).join(' ')).pop();
    const kinds = kind ? skillsIn(like[2]) : [];
    if (kind && kinds.length && rest.includes(kind)) {
      const any = [
        kind,
        ...kinds.filter((s) => rest.includes(s) && s !== kind),
      ];
      or_groups.push(any);
      push(isNice ? nice : must, any, line, isNice ? 1 : 3);
      rest.splice(0, rest.length, ...rest.filter((s) => !any.includes(s)));
      if (!rest.length) continue;
      for (const s of rest)
        push(isNice ? nice : must, [s], line, isNice ? 1 : 3);
      continue;
    }
    // "one of these languages (Python, Node)", "React or Vue": one requirement, any of them.
    const isOr =
      (/\b(one of|either)\b/i.test(line) && rest.length >= 2) ||
      (/ or /i.test(line) && rest.length === 2);
    if (isOr) {
      or_groups.push(rest);
      push(isNice ? nice : must, rest, line, isNice ? 1 : 3);
    } else
      for (const s of rest)
        push(isNice ? nice : must, [s], line, isNice ? 1 : 3);
  }

  // Keywords: skills only (owner, 17 Dec), musts before pluses before the optional list, and inside one
  // level by TF-IDF against other postings. Up to 15; a posting with fewer skills gets fewer, never filler.
  const role = roleOf(job.title);
  const score = tfidfOf(bodyLines.join('\n'), others);
  const keywords = [...weight.entries()]
    .filter(([s]) => !BLACKLIST.has(s.toLowerCase()))
    .map(([s, w]) => ({ s, level: w >= 3 ? 2 : w >= 1 ? 1 : 0, tf: score(s) }))
    .sort((a, b) => b.level - a.level || b.tf - a.tf)
    .map((x) => x.s);

  // One line about the company or the work itself, from the posting (first non-boilerplate sentence
  // that is not a requirement): for the cover letter's opening.
  const company_specific =
    lines.find(
      (l) =>
        l.length > 60 &&
        !skillsIn(l).length &&
        !MUST_HEADING.test(l) &&
        !/^(bachelor|\d+\+? years)/i.test(l),
    ) ?? null;

  return {
    title: job.title,
    company: job.company,
    role,
    must_have: must,
    nice_to_have: nice,
    top_keywords: keywords.slice(0, 15),
    or_groups,
    company_specific,
  };
}
