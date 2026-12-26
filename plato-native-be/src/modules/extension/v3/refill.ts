import { FINAL_PAGE, norm, type Placeholder } from './review';
import { uploadKind } from './upload-field';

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
  file?: string; // a file input's chosen file
  required?: true;
  checked?: true; // a checkbox or radio that is checked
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
        file: /file="([^"]*)"/.exec(rest)?.[1],
        ...(/^\s+required\b/.test(rest) && { required: true as const }),
        ...(/(^|\s)checked(\s|$)/.test(rest) && { checked: true as const }),
        options: /options: (.*?)(?:\s+(?:value=|error=|disabled|required)|$)/
          .exec(rest)?.[1]
          .split(' | ')
          .map((o) => o.trim())
          .filter((o) => o && o !== '…'),
      },
    ];
  });

const FIELD = new Set(['textbox', 'combobox', 'spinbutton', 'listbox']); // radios and checkboxes are named by their option: the model's
// A label that starts with a next / continue word, in the languages the extension's page reader knows (the same list as
// plato-extension src/v3/executor.ts NEXT_WORD); one that also sends ("Continue and submit") is excluded where used.
const NEXT =
  /^\W*(next|continue|proceed|save (and|&) (continue|next)|weiter|suivant|continuer|siguiente|continuar|avanti|continua|volgende|verder|ileri|devam|التالي|التالى|متابعة|استمرار|متابعه)(?![\p{L}])/iu;
const BACK = /^(back|previous|prev|السابق|رجوع)\b/i;
const SENDS = /\b(submit|send|apply|finish)\b|إرسال|ارسال|تقديم/i; // "Continue & submit" is no Next
/** A label that moves to the next page and never sends: the only press a script makes. */
export const isNext = (label: string) =>
  NEXT.test(label.trim()) && !SENDS.test(label);
/** The one button or link that moves the given way, or why there is none. */
export function mover(lines: TreeLine[], dir: 'back' | 'next') {
  const hits = lines.filter(
    (l) =>
      (l.role === 'button' || l.role === 'link') &&
      (dir === 'back' ? BACK : NEXT).test(l.name.trim()) &&
      !SENDS.test(l.name),
  );
  return hits.length === 1
    ? hits[0]
    : `${hits.length ? 'more than one' : 'no'} ${dir === 'back' ? 'Back' : 'Next'} button on the page`;
}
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
  const b = mover(lines, dir);
  if (typeof b === 'string') return { kind: 'fallback', why: b };
  return {
    kind: 'move',
    step: steps[here].step,
    ref: b.ref,
    label: b.name,
    dir,
  };
}

// The closed-tab replay (owner 2026-12-23): the job's tab was closed (or the browser restarted) before the application
// finished; Plato opens the job again and fills each recorded page by script, matching fields by their names (refs
// differ per tab), the seeker's answers in place of the dummies. It never presses anything but a Next; the first
// mismatch hands over to the model. Only text boxes, lists and the staged resume are done by script.

/** A form page as recorded: what was typed or picked there (by the field's name) and the model's own list of it. */
export interface ReplayPage {
  step: string;
  url?: string;
  fills: { label?: string; value: string }[];
  fields: { label: string; value: string; source?: string }[];
}
export type ReplayStep =
  | {
      kind: 'fill';
      items: { ref: string; label: string; value: string }[];
      uploads: { ref: string; label: string }[];
    }
  | { kind: 'move'; ref: string; label: string }
  | { kind: 'done' }
  | { kind: 'fallback'; why: string };

/** Which recorded page the tree shows: by its heading (the URL only to tell two apart, or when no heading names one:
 * steppers keep one URL for every step); -1 = none, or not one. */
export function replayAt(
  tree: string,
  url: string | undefined,
  pages: { step: string; url?: string }[],
) {
  const headings = treeLines(tree)
    .filter((l) => l.role === 'heading')
    .map((l) => norm(l.name));
  let at = pages.flatMap((p, i) =>
    headings.some((h) => h.includes(norm(p.step))) ? [i] : [],
  );
  if (at.length > 1 && url) at = at.filter((i) => pages[i].url === url);
  if (!at.length && url)
    at = pages.flatMap((p, i) => (p.url === url ? [i] : []));
  return at.length === 1 ? at[0] : -1;
}

/** The next scripted step on recorded page `at`, the one the form should be on now (no Next after the last one). */
export function planReplay(
  tree: string,
  url: string | undefined,
  pages: ReplayPage[],
  at: number,
  valueOf: (label: string, recorded: string) => string,
): ReplayStep {
  const lines = treeLines(tree);
  const page = pages[at];
  const last = at === pages.length - 1;
  const fallback = (why: string) => ({ kind: 'fallback' as const, why });
  if (replayAt(tree, url, pages) !== at)
    return fallback(`the page is not "${page.step}" as recorded`);
  const bad = lines.find((l) => l.error);
  if (bad)
    return fallback(`the page shows an error on "${bad.name}": ${bad.error}`);
  const items: { ref: string; label: string; value: string }[] = [];
  const uploads: { ref: string; label: string }[] = [];
  for (const f of page.fills) {
    if (!f.label) return fallback('a field there was filled without a name');
    const hits = lines.filter(
      (l) => FIELD.has(l.role) && same(l.name, f.label!),
    );
    if (hits.length !== 1)
      return fallback(
        `"${f.label}" was ${hits.length ? 'found more than once' : 'not found'} on "${page.step}"`,
      );
    const want = valueOf(f.label, f.value);
    const pick = hits[0].options
      ? hits[0].options.find((o) => same(o, want))
      : want;
    if (!pick) return fallback(`no option of "${f.label}" matches "${want}"`);
    if (hits[0].value === undefined || !same(hits[0].value, pick.slice(0, 60)))
      items.push({ ref: hits[0].ref, label: f.label, value: pick });
  }
  // what the model listed but no recorded fill covers: the resume by script, a value the page already holds, else the model
  for (const f of page.fields) {
    if (page.fills.some((x) => x.label && same(x.label, f.label))) continue;
    const l = lines.find((x) => same(x.name, f.label));
    if (l?.role === 'file-input') {
      // the script uploads only the resume, and only where a resume fits; a cover-letter or other file field: the model
      if (!l.file && ['cover_letter', 'other'].includes(uploadKind(l.name)))
        return fallback(`"${f.label}" is not a resume field`);
      if (!l.file) uploads.push({ ref: l.ref, label: f.label });
      continue;
    }
    if (
      l &&
      FIELD.has(l.role) &&
      l.value !== undefined &&
      same(l.value, valueOf(f.label, f.value).slice(0, 60))
    )
      continue;
    return fallback(
      `"${f.label}" on "${page.step}" is not a field Plato fills by itself`,
    );
  }
  if (items.length || uploads.length) return { kind: 'fill', items, uploads };
  if (last) return { kind: 'done' };
  const b = mover(lines, 'next');
  return typeof b === 'string'
    ? fallback(b)
    : { kind: 'move', ref: b.ref, label: b.name };
}
