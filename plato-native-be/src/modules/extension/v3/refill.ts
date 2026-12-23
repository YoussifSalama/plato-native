import { FINAL_PAGE, norm, type Placeholder } from './review';

// The no-AI refill (owner 2026-12-23): once the seeker has answered, the server itself puts each answer in place of
// its dummy, page by page, from what was recorded (the pages' STEP titles and URLs, the page tree's field names). It
// only acts on an exact match; anything else (a field not found or found twice, an unknown page, an error on the page,
// an option that does not match) hands the conversation back to the model. Pure: the session service runs the calls.

export interface TreeLine {
  role: string;
  name: string;
  ref: string;
  value?: string;
  error?: string;
  options?: string[];
}
/** The read_page tree (`role "name" … [ref_N]`, plato-extension src/content/v3-reader.ts describe()) as lines. */
export const treeLines = (tree: string): TreeLine[] =>
  tree.split('\n').flatMap((l) => {
    const m = /^\s*(\S+) "([^"\n]*)"(.*)\[(ref_\d+)\]\s*$/.exec(l);
    if (!m) return [];
    const rest = m[3];
    return [
      {
        role: m[1],
        name: m[2],
        ref: m[4],
        value: /value="([^"]*)"/.exec(rest)?.[1],
        error: /error="([^"]*)"/.exec(rest)?.[1],
        options: /options: (.*?)(?:\s+(?:value=|error=|disabled|required)|$)/
          .exec(rest)?.[1]
          .split(' | ')
          .map((o) => o.trim())
          .filter((o) => o && o !== '…'),
      },
    ];
  });

const FIELD = new Set(['textbox', 'combobox', 'spinbutton', 'listbox']); // radios and checkboxes are named by their option: the model's
const NEXT =
  /^(next|continue|save (and|&) continue|save & next|التالي|متابعة)\b/i;
const BACK = /^(back|previous|prev|السابق|رجوع)\b/i;
const same = (a: string, b: string) => norm(a) === norm(b);

export type RefillStep =
  | {
      kind: 'fill';
      step: string;
      items: { ref: string; label: string; value: string }[];
    }
  | {
      kind: 'move';
      step: string;
      ref: string;
      label: string;
      dir: 'back' | 'next';
    }
  | { kind: 'done' }
  | { kind: 'fallback'; why: string };

/** The value the tree shows for a field holds the answer (the tree cuts values at 60 characters). */
export const holds = (tree: string, ref: string, value: string) => {
  const l = treeLines(tree).find((x) => x.ref === ref);
  return (
    !!l &&
    !l.error &&
    l.value !== undefined &&
    norm(l.value) === norm(value.slice(0, 60))
  );
};

/** The next scripted step on the page this tree shows. `steps`: the form's pages as recorded, in order. */
export function planRefill(
  tree: string,
  url: string | undefined,
  open: Placeholder[],
  answerOf: (label: string) => string | undefined,
  steps: { step: string; url?: string }[],
): RefillStep {
  const lines = treeLines(tree);
  const headings = lines
    .filter((l) => l.role === 'heading')
    .map((l) => norm(l.name));
  let at = steps.flatMap((s, i) =>
    headings.some((h) => h.includes(norm(s.step))) ? [i] : [],
  );
  if (at.length > 1 && url) at = at.filter((i) => steps[i].url === url);
  if (at.length !== 1 && url)
    at = steps.flatMap((s, i) => (s.url === url ? [i] : [])).slice(0, 2);
  if (at.length !== 1)
    return {
      kind: 'fallback',
      why: 'the page does not match one recorded page',
    };
  const here = at[0];
  const bad = lines.find((l) => l.error);
  if (bad)
    return {
      kind: 'fallback',
      why: `the page shows an error on "${bad.name}": ${bad.error}`,
    };
  const last = steps.length - 1;
  const indexOf = (p: Placeholder) =>
    same(p.step, FINAL_PAGE)
      ? last
      : steps.findIndex((s) => same(s.step, p.step));
  const mine = open.filter((p) => indexOf(p) === here);
  if (mine.length) {
    const items: { ref: string; label: string; value: string }[] = [];
    for (const p of mine) {
      const hits = lines.filter(
        (l) => FIELD.has(l.role) && same(l.name, p.label),
      );
      if (hits.length !== 1)
        return {
          kind: 'fallback',
          why: `"${p.label}" was ${hits.length ? 'found more than once' : 'not found'} on the page`,
        };
      const value = answerOf(p.label);
      if (!value)
        return { kind: 'fallback', why: `"${p.label}" has no answer` };
      const opts = hits[0].options;
      const pick = opts ? opts.find((o) => same(o, value)) : value;
      if (!pick)
        return {
          kind: 'fallback',
          why: `no option of "${p.label}" matches "${value}"`,
        };
      items.push({ ref: hits[0].ref, label: p.label, value: pick });
    }
    return { kind: 'fill', step: steps[here].step, items };
  }
  if (open.some((p) => indexOf(p) < 0))
    return {
      kind: 'fallback',
      why: 'a placeholder is on a page that was not recorded',
    };
  const dir = open.some((p) => indexOf(p) < here)
    ? 'back'
    : open.length || here < last
      ? 'next'
      : null;
  if (!dir) return { kind: 'done' };
  const buttons = lines.filter(
    (l) =>
      (l.role === 'button' || l.role === 'link') &&
      (dir === 'back' ? BACK : NEXT).test(l.name.trim()),
  );
  if (buttons.length !== 1)
    return {
      kind: 'fallback',
      why: `${buttons.length ? 'more than one' : 'no'} ${dir === 'back' ? 'Back' : 'Next'} button on the page`,
    };
  return {
    kind: 'move',
    step: steps[here].step,
    ref: buttons[0].ref,
    label: buttons[0].name,
    dir,
  };
}
