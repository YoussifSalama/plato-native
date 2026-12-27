import { skillKey } from './skill-dictionary';

// How people write skills, for every profession: several in one ("Data Governance & Data Quality", "Data Migration and
// Mapping", "Learning Management Systems (LMS)"), or one in another form ("ETL tools", "Solution Designing").
// Read from the grammar of the phrase, never from a list of skills: no profession, name or job is special here.

// "/", "+" and "&" inside a short code are part of its name: CI/CD, TCP/IP, S/4HANA, C++, R&D, P&L, UI/UX.
const SHORT_CODE =
  /(^|[^\p{L}\p{N}])([\p{L}\p{N}](?:[/&+][\p{L}\p{N}]+)+|[\p{L}\p{N}]{1,3}(?:[/&+][\p{L}\p{N}]{1,3})+)(?![\p{L}\p{N}])/gu;
const JOINER =
  /\s*[&,;|،؛•/]\s*(?:(?:and|or)\s+)?|\s+\+\s+|\s+(?:and|or)(?:\/or)?\s+/iu;
// Says the person has the skill, not which one it is. "Knowledge" needs its "of": knowledge management is a skill.
const LEAD =
  /^(?:(?:strong|excellent) )?(?:(?:(?:good|solid|proven|basic|advanced|deep|working|hands on|practical) )?(?:knowledge|understanding|experience|proficiency|proficient|expertise|expert|skilled|familiarity|familiar|ability) (?:of|in|with|to|using) )?/;
const TAIL =
  /(?: (?:tools?|toolset|skills?|knowledge|proficiency|expertise|fundamentals|basics|concepts?|principles?|techniques?|abilities|ability))+$/;
const SMALL = new Set(['the', 'a', 'an', 'in', 'for', 'with', 'to', 'on']);
// Fields of work whose name is not the plain word's: marketing is not a market, accounting is not an account.
const OWN_WORD = new Set(['marketing', 'accounting', 'banking', 'building']);

/** A word without its ending: designing, designs → design; modelling, models → model; policies → policy. */
export function stem(word: string): string {
  // No vowel: letters of a name (SSRS), not a word.
  if (!/^(?=.*[aeiouy])[a-z]{4,}$/.test(word) || OWN_WORD.has(word))
    return word;
  let w = word;
  if (/ies$/.test(w) && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (/(ss|sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (/[^su]s$/.test(w) && !/(is|ics)$/.test(w)) w = w.slice(0, -1);
  if (OWN_WORD.has(w)) return w;
  const cut = w.replace(/(ing|ed)$/, '');
  // Only what leaves a word behind: "string", "bring" stay. planning → plann → plan.
  if (cut !== w && cut.length >= 3 && /[aeiouy]/.test(cut))
    w = /^[^aeiou][aeiou][^aeiouwxy]$/.test(cut)
      ? `${cut}e` // coding → code
      : cut.replace(/([b-df-hjkmnp-rtvwx])\1$/, '$1');
  // Two spellings: modelling and modeling; "sell" keeps its own.
  if (w.length > 4) w = w.replace(/ll$/, 'l');
  // supervision = supervising; "production" stays apart from "product".
  w = w.replace(/(at|is)ion$/, '$1');
  return w.length > 4 ? w.replace(/e$/, '') : w;
}

/** One key for every way of writing the same skill: no "knowledge of" or "tools", no word endings, "X of Y" = "Y X". */
export function formKey(raw: string): string {
  const s = skillKey(raw).replace(/[/&]/g, ' ').replace(/\s+/g, ' ').trim();
  const bare = s.replace(LEAD, '').replace(TAIL, '');
  // "Management of Projects" = "Project Management".
  const of = /^(.+?) of (?:the )?(.+)$/.exec(bare);
  return (of ? `${of[2]} ${of[1]}` : bare || s)
    .split(' ')
    .filter((w) => !SMALL.has(w))
    .map(stem)
    .join(' ');
}

/** One skill of a phrase, in each way it can be read ("Mapping" of "Data Migration and Mapping" is "Data Mapping"). */
export type SkillReading = string[];

const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean);

/** The skills one phrase names. A plain skill is one reading of itself. */
export function skillParts(raw: string): SkillReading[] {
  // "Amazon Web Services (AWS)": two names of the whole. "SAP (FI, CO)": what is inside is parts of it.
  const inside = [...raw.matchAll(/\(([^()]+)\)/g)].map((m) => m[1].trim());
  const outside = raw
    .replace(/\([^()]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const names = inside.filter((x) => x && !JOINER.test(` ${x} `));
  if (!outside) return names.length ? [names] : [];

  const codes: string[] = [];
  const held = outside.replace(
    SHORT_CODE,
    (_, before: string, code: string) => {
      codes.push(code);
      return `${before}\uE000${codes.length - 1}\uE000`;
    },
  );
  const put = (s: string) =>
    s.replace(/\uE000(\d+)\uE000/g, (_, i: string) => codes[Number(i)]).trim();
  const parts = held.split(JOINER).map(put).filter(Boolean);
  if (parts.length < 2) return [[outside, ...names]];

  const first = wordsOf(parts[0]);
  const last = wordsOf(parts[parts.length - 1]);
  return parts.map((p, i) => {
    const mine = wordsOf(p);
    const read = [p];
    // The shared last word: "Dashboard and Report Development" names dashboard development.
    if (i < parts.length - 1 && last.length > 1)
      read.push([...mine, last[last.length - 1]].join(' '));
    // The shared first word(s): "Data Migration and Mapping" names data mapping.
    if (i > 0 && mine.length === 1 && first.length > 1)
      read.push([...first.slice(0, -1), ...mine].join(' '));
    return read;
  });
}

/**
 * Every skill a CV phrase shows, as keys: itself, each skill it names, and the plain skill inside a narrower one
 * ("Egyptian Labor Law" shows labor law; one word alone says too little: "Data Entry" does not show "entry").
 */
export function shownKeys(raw: string): string[] {
  const out = new Set<string>([formKey(raw)]);
  for (const reading of skillParts(raw))
    for (const name of reading) {
      out.add(formKey(name));
      const w = wordsOf(skillKey(name).replace(LEAD, '').replace(TAIL, ''));
      for (let i = 1; i <= w.length - 2; i++)
        if (!SMALL.has(w[i])) out.add(formKey(w.slice(i).join(' ')));
    }
  // The names inside a short code: "KYC/AML" shows AML. (One letter is not a name: "R&D".)
  for (const m of raw.matchAll(SHORT_CODE))
    for (const c of m[2].split(/[/&+]/)) if (c.length > 1) out.add(formKey(c));
  out.delete('');
  return [...out];
}
