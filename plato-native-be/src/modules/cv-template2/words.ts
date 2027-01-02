import { formsOf, inSource } from '../cv-template/cv-template';
import { canon } from '../resume/resume-checks';

// How two spellings are told to be one skill or name: "ReactJS" = "React.js" = "React".
const squeeze = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]/gu, '');
export const compactKey = (s: string) => squeeze(canon(s));
/** "AWS (EC2, S3)" -> aws, ec2, s3 and the whole. */
export const allowedForms = (s: string) => [
  ...new Set([...formsOf(s), s].map(compactKey).filter(Boolean)),
];
export const sameSkill = (a: string, b: string) => {
  const forms = allowedForms(b);
  return allowedForms(a).some((x) => forms.includes(x));
};

const SMALL =
  'zero one two three four five six seven eight nine ten eleven twelve'.split(
    ' ',
  );
/** The numbers a text states, "1,000+" as 1000. A digit inside a name (B2B, HTML5, S3) is not one. */
export function numbersIn(text: string): string[] {
  const digits = text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .match(/(?<![\p{L}\d])\d+(?:[.,]\d+)*/gu);
  return (digits ?? []).map((n: string) =>
    n.replace(/,(?=\d{3})/g, '').replace(',', '.'),
  );
}
/** Same, with small numbers written as words: a bullet may turn "five" into 5. */
export const numbersSaid = (text: string) => [
  ...numbersIn(text),
  ...SMALL.flatMap((w, i) =>
    new RegExp(`\\b${w}\\b`, 'i').test(text) ? [String(i)] : [],
  ),
];
export const isArabic = (text: string) =>
  (text.match(/\p{Script=Arabic}/gu)?.length ?? 0) >
  (text.match(/\p{Script=Latin}/gu)?.length ?? 0);

/** "Agile/Scrum" beside Agile and Scrum, or "GitHub Actions CI/CD" beside both, says nothing new. */
export function withoutJoined(skills: string[]): string[] {
  const keys = skills.map(compactKey);
  const covered = (rest: string, self: string): boolean =>
    !rest ||
    keys.some(
      (k) =>
        k &&
        k !== self &&
        rest.startsWith(k) &&
        covered(rest.slice(k.length), self),
    );
  return skills.filter(
    (s, i) => !/[\s/&,+]/.test(s.trim()) || !covered(keys[i], keys[i]),
  );
}

const DETAILS = /^(.+?)\s*\(([^()]+)\)$/;
const detailsOf = (s: string) => {
  const m = DETAILS.exec(s.trim());
  return m && { base: m[1], parts: m[2].split(/[,;]/).map((x) => x.trim()) };
};
/** "AWS (EC2, S3)" of theirs is printed whole, where the draft has AWS, and EC2 is not listed again beside it. */
export function withDetails<G extends { skills: string[] }>(
  groups: G[],
  own: string[],
): G[] {
  let out = groups;
  for (const skill of own) {
    const d = detailsOf(skill);
    if (!d) continue;
    const base = compactKey(d.base);
    const parts = d.parts.map(compactKey);
    const isBase = (s: string) => compactKey(detailsOf(s)?.base ?? s) === base;
    const all = out.flatMap((g) => g.skills);
    const at =
      all.find(isBase) ?? all.find((s) => parts.includes(compactKey(s)));
    if (at === undefined) continue;
    const name = isBase(at)
      ? `${detailsOf(at)?.base ?? at} (${d.parts.join(', ')})`
      : skill;
    out = out.map((g) => ({
      ...g,
      skills: g.skills
        .filter(
          (s) => s === at || !(isBase(s) || parts.includes(compactKey(s))),
        )
        .map((s) => (s === at ? name : s)),
    }));
  }
  return out;
}
/** Skills the reading took apart, put back as the CV has them: "Next.js (App Router, SSR)". "ETL tools (DataStage)" stays apart. */
export function asWritten(skills: string[], text: string): string[] {
  const flat = text.replace(/\s+/g, ' ');
  const have = new Set(skills.map(compactKey));
  const whole = [...flat.matchAll(/([^,:;|•()]{2,40}?)\s*\(([^()]{2,160})\)/g)]
    .map((m) => ({
      base: m[1].trim(),
      parts: m[2].split(/[,;]/).map((x) => x.trim()),
    }))
    .filter((d) =>
      [d.base, ...d.parts].every((x) => x && have.has(compactKey(x))),
    )
    .map((d) => `${d.base} (${d.parts.join(', ')})`);
  return withDetails([{ skills }], whole)[0].skills;
}

const ACT =
  /^(?:querying|programming|coding|scripting) (?:using|with|in) (.+)$/i;
/** "Querying using SQL" is SQL: what is printed, so what is looked for. */
export const plainSkill = (s: string) => ACT.exec(s)?.[1] ?? s;

/** "Querying using SQL" is SQL; "GitHub Actions CI/CD" beside CI/CD is GitHub Actions, when their work names it alone. Each once. */
export function plainSkills<G extends { skills: string[] }>(
  groups: G[],
  work: string,
): G[] {
  const all = groups.flatMap((g) => g.skills);
  const plain = (s: string) => {
    const act = ACT.exec(s)?.[1];
    if (act) return act;
    const other = all.find((x) => x !== s && s.endsWith(` ${x}`));
    const rest = other && s.slice(0, -other.length).trim();
    return rest && /\s/.test(rest) && inSource(work, rest) ? rest : s;
  };
  const own = new Set(all.filter((s) => plain(s) === s).map(compactKey));
  const seen = new Set<string>();
  return groups.map((g) => ({
    ...g,
    skills: g.skills.flatMap((s) => {
      const p = plain(s);
      const key = compactKey(p);
      if (seen.has(key) || (p !== s && own.has(key))) return [];
      seen.add(key);
      return [p];
    }),
  }));
}
