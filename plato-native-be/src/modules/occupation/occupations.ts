import data from './occupations.json';

// The world list of occupations: ESCO v1.2.1 (European Commission), 3,039 occupations with their English and
// Arabic names, and the ISCO-08 groups they sit in. A code's first four digits are its group: 8322.2 "delivery driver" is in
// 8322 "Car, taxi and van drivers". `near` = occupations of other groups whose name holds its whole name (cashier, bank teller: أمين صندوق البنك),
// or that share at least a quarter of the same skills in
// ESCO (accountant and bookkeeper, chef and cook). Another version gives the same codes to other jobs: titles, jobs and
// the occupation_names vectors must then be read again. ESCO's licence asks for a line where the data is used
// in public: it is in the landing page's footer.

export interface Occupation {
  code: string;
  en: string;
  ar: string;
  also: string[];
  group?: boolean;
  near?: string[];
}

export const OCCUPATIONS = new Map(
  (data as Occupation[]).map((o) => [o.code, o]),
);

/** A title as it is kept and compared: one line, lower case, no contract or gender marks in brackets. */
export const titleKey = (title: string) =>
  title
    .toLowerCase()
    .replace(/\((m|f|w|d|h|x|all genders)([/|, ]+(m|f|w|d|h|x))*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

const nameKey = (s: string) => {
  const words: string[] = s.toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [];
  return words.map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)).join(' ');
};

// Only an occupation's own names (in Arabic, for a man and for a woman). Its other English names stay candidates:
// "driver" is another name of "hearse driver".
const ARABIC = /\p{Script=Arabic}/u;
const BY_NAME = new Map<string, string>();
for (const o of OCCUPATIONS.values())
  if (!o.group)
    for (const name of [
      ...o.en.split('/'),
      o.ar,
      ...o.also.filter((n) => ARABIC.test(n)),
    ])
      if (name && !BY_NAME.has(nameKey(name)))
        BY_NAME.set(nameKey(name), o.code);

export const exactCode = (name: string): string | undefined =>
  BY_NAME.get(nameKey(name));

export const groupOf = (code: string) => code.slice(0, 4);

// "... not elsewhere classified" groups hold unrelated jobs: sharing one says nothing.
export const mixedGroup = (code: string) =>
  /not elsewhere/i.test(OCCUPATIONS.get(groupOf(code))?.en ?? '');

/** The same occupation as one of these, or any occupation of a group named among them. */
export const sameWork = (code: string, codes: string[]) =>
  codes.some(
    (c) =>
      c === code || (c === groupOf(c) && c === groupOf(code) && !mixedGroup(c)),
  );

/** Work close to these occupations: the others of their groups (as a code prefix), and the ones that share their skills. */
export const nearWork = (codes: string[]) => ({
  groups: [...new Set(codes.filter((c) => !mixedGroup(c)).map(groupOf))],
  codes: [...new Set(codes.flatMap((c) => OCCUPATIONS.get(c)?.near ?? []))],
});

/** Every name to find an occupation by, with its code (embedded once, SemanticService.occupation_names). */
export const occupationNames = () =>
  [...OCCUPATIONS.values()].flatMap((o) =>
    [...new Set([o.en, o.ar, ...o.also])]
      .filter(Boolean)
      .map((name) => ({ name, code: o.code })),
  );
