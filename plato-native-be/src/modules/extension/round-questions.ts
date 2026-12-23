// The questions of a finished batch, grouped: the same question asked by three forms is asked once, and one answer
// goes to all three (owner, 23 Dec). Pure; the extension panel groups the same way (src/panel/batch-view.ts).
import type { Waiting } from './stage';

type Question = NonNullable<Waiting['questions']>[number];
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The same question on two forms: the same words, the same kind, the same options. */
export const questionKey = (q: Pick<Question, 'label' | 'type' | 'options'>) =>
  [norm(q.label), q.type, (q.options ?? []).map(norm).sort().join('|')].join(
    '#',
  );

export interface Group<T> {
  key: string;
  question: Question;
  asked: { item: T; id: string }[]; // each form that asked it, with its own question id
}

/** The open questions of the items given, once each, in the order first asked. */
export function groupQuestions<T extends { waiting?: unknown }>(
  items: T[],
): Group<T>[] {
  const groups = new Map<string, Group<T>>();
  for (const item of items) {
    const w = item.waiting as Waiting | null | undefined;
    if (w?.kind !== 'ask') continue;
    const given = new Set((w.given ?? []).map((g) => g.id));
    for (const q of w.questions ?? []) {
      if (given.has(q.id)) continue;
      const key = questionKey(q);
      const g = groups.get(key) ?? { key, question: q, asked: [] };
      g.asked.push({ item, id: q.id });
      groups.set(key, g);
    }
  }
  return [...groups.values()];
}

/**
 * One answer for the question `key` on one form: what it has been given so far, and all its answers (with their
 * labels) once nothing required is left; null while something is.
 */
export function give(w: Waiting, key: string, value: string) {
  const q = (w.questions ?? []).find((x) => questionKey(x) === key);
  if (!q) return null;
  const given = [
    ...(w.given ?? []).filter((g) => g.id !== q.id),
    { id: q.id, value },
  ];
  const done = (w.questions ?? []).every(
    (x) => x.required === false || given.some((g) => g.id === x.id),
  );
  const answers = given.flatMap((g) => {
    const label = w.questions!.find((x) => x.id === g.id)?.label;
    return label ? [{ id: g.id, label, value: g.value }] : [];
  });
  return { label: q.label, given, answers: done ? answers : null };
}
