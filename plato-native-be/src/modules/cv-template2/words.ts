import { formsOf } from '../cv-template/cv-template';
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
