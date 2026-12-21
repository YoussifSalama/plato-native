import dict from './skill-dictionary.json';

// One name per skill, for every profession: "AP", "Accounts payable processing" and "Payables" are one skill.
// Built offline from the skills of our own jobs (an embedding proposed each pair, gpt-4.1 judged it, a second look
// checked the one-sided ones; exams: same 69/72, different 72/72). `label`: a name → its skill, only where they differ.
// `shows`: a skill → the skills it shows ("TypeScript" shows JavaScript).
// ponytail: a fixed file; names it lacks fall back to their own spelling. Add a learner (embed + judge, cached) when
// unseen names start to cost matches.

const LABEL = dict.label as Record<string, string>;
const SHOWS = dict.shows as Record<string, string[]>;

/** A skill name as the dictionary keys it: lower case, one space, no stray punctuation. */
export const skillKey = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_+#./]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The dictionary's name for a skill; its own (keyed) spelling when the dictionary does not know it. */
export const skillName = (raw: string) => {
  const k = skillKey(raw);
  return LABEL[k] ?? k;
};

/** The skills this one shows, by the dictionary's names. */
export const skillShows = (name: string): string[] => SHOWS[name] ?? [];
