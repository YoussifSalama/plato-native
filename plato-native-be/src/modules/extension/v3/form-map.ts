import { norm, type ClaimedField, type Entry } from './review';
import { isNext, mover, treeLines } from './refill';

// The shared form map (owner 2026-12-24): one record per job (our own job id, never a URL) of its application form as
// STRUCTURE only: each page's STEP title, its inputs (label, type, required, option list) and the Next press that left
// it, and per input where a seeker's value comes from (a PROFILE line's key, the staged resume, or the model). Never a
// value, an answer, a URL or its query, or any text holding this seeker's data. A later seeker's run on the same job
// fills the pages by script from their own profile; the map is a guide, never the truth: every page is checked against
// it first (heading, every input by exact label and type, the same option list) and any doubt hands over to the model.
// Only a run that ended CONFIRMED writes it. Pure: the session service runs the calls and keeps the record.

const INPUT = new Set([
  'textbox',
  'combobox',
  'spinbutton',
  'listbox',
  'file-input',
  'checkbox',
  'radio',
]);

/** One input of a page as the map keeps it. from: a PROFILE line's key, 'resume', or 'model' (only the model fills
 * it); none: the seeker the map came from left it empty. */
export interface MapField {
  role: string;
  label: string;
  required?: true;
  options?: string[] | 'seeker-specific'; // the site's own list; a list that held the seeker's data is not kept
  from?: string;
}
/** next: the button that left the page (none: the last page the map knows). */
export interface MapPage {
  step: string;
  fields: MapField[];
  next?: string;
}
export interface FormMapData {
  host: string; // a sanity check only, never the key
  pages: MapPage[];
}

/** A form page as THIS seeker's run saw it, kept in their own session only: the tree's headings and inputs (no values),
 * and the label of the press that left it. */
export interface PageShape {
  headings: string[];
  inputs: {
    role: string;
    name: string;
    required?: true;
    options?: string[];
    checked?: true;
  }[];
  next?: string;
}
export const shapeOf = (tree: string, next?: string): PageShape => {
  const lines = treeLines(tree);
  return {
    headings: lines.filter((l) => l.role === 'heading').map((l) => l.name),
    inputs: lines
      .filter((l) => INPUT.has(l.role))
      .map(({ role, name, required, options, checked }) => ({
        role,
        name,
        ...(required && { required }),
        ...(options && { options }),
        ...(checked && { checked }),
      })),
    ...(next && { next }),
  };
};

const same = (a: string, b: string) => norm(a) === norm(b);
const TYPED = new Set(['textbox', 'combobox', 'spinbutton', 'listbox']);

/** Whether a text holds any of the seeker's values (whole words, or a 6+ digit run such as a phone). ponytail: values
 * under 3 characters are not checked (a "5" or "no" is in every form). */
export function seekerText(values: string[]) {
  const words = [
    ...new Set(
      values
        .flatMap((v) => [v, ...v.split(',')])
        .map(norm)
        .filter((v) => v.length >= 3),
    ),
  ];
  const digits = [
    ...new Set(
      values.map((v) => v.replace(/\D/g, '')).filter((d) => d.length >= 6),
    ),
  ];
  return (t: string) => {
    const n = ` ${norm(t)} `;
    const d = t.replace(/\D/g, '');
    return (
      words.some((w) => n.includes(` ${w} `)) ||
      digits.some((x) => d.includes(x))
    );
  };
}

/** Where a later seeker's value for this input comes from, by what this run put there. A PROFILE key only when the
 * value is that line's value exactly, the label names the key, and no other line fits. */
function fromOf(
  i: PageShape['inputs'][number],
  f: ClaimedField | undefined,
  profile: Entry[],
): Pick<MapField, 'from'> {
  if (i.role === 'checkbox' || i.role === 'radio')
    return i.checked ? { from: 'model' } : {};
  if (!f) return {};
  if (i.role === 'file-input')
    return { from: f.source === 'cv' ? 'resume' : 'model' };
  if (!TYPED.has(i.role) || (f.source !== 'cv' && f.source !== 'profile'))
    return { from: 'model' };
  const keys = profile.filter(
    (e) =>
      !!e.key &&
      same(e.value, f.value) &&
      ` ${norm(i.name)} `.includes(` ${norm(e.key)} `),
  );
  return { from: keys.length === 1 ? keys[0].key! : 'model' };
}

/** The map of the form this confirmed run filled: its pages in order, each from the last time it was recorded, up to
 * the first page that cannot be kept (no tree, its heading does not hold its title, another site, a label, title or Next
 * holding the seeker's data) or the last one (no Next, or a press that is not a plain Next). `values`: everything of the
 * seeker's (profile, saved and given answers, every value typed in this run). */
export function buildMap(
  progress: {
    url?: string;
    step: string;
    fields: ClaimedField[];
    shape?: PageShape;
  }[],
  profile: Entry[],
  values: string[],
): FormMapData | null {
  const mine = seekerText(values);
  const pages: MapPage[] = [];
  let host: string | undefined;
  for (const key of [...new Set(progress.map((p) => norm(p.step)))]) {
    const all = progress.filter((p) => norm(p.step) === key);
    const last = all.findLast((p) => p.shape);
    const shape = last?.shape;
    if (!last || !shape || !last.url || !URL.canParse(last.url)) break;
    const h = new URL(last.url).hostname;
    if ((host && h !== host) || mine(last.step)) break;
    host = h;
    if (!shape.headings.some((x) => ` ${norm(x)} `.includes(` ${key} `))) break;
    if (shape.inputs.some((i) => mine(i.name))) break;
    if (shape.next && mine(shape.next)) break;
    const filled = all.flatMap((p) => p.fields);
    pages.push({
      step: last.step,
      fields: shape.inputs.map((i) => ({
        role: i.role,
        label: i.name,
        ...(i.required && { required: i.required }),
        ...(i.options && {
          options: i.options.some(mine)
            ? ('seeker-specific' as const)
            : i.options,
        }),
        ...fromOf(
          i,
          filled.findLast((x) => same(x.label, i.name)),
          profile,
        ),
      })),
      ...(shape.next && isNext(shape.next) && { next: shape.next }),
    });
    if (!pages.at(-1)!.next) break;
  }
  return host && pages.length ? { host, pages } : null;
}

/** An input's structure, without where its value comes from. */
const fieldKey = (f: MapField) =>
  JSON.stringify([
    f.role,
    norm(f.label),
    !!f.required,
    Array.isArray(f.options) ? f.options.map(norm) : (f.options ?? null),
  ]);
const samePage = (a: MapPage, b: MapPage) =>
  norm(a.step) === norm(b.step) && norm(a.next ?? '') === norm(b.next ?? '');
/** b confirms a: the same pages as far as b goes (a run handed to the model may record fewer), each of b's inputs one
 * of a's (a seeker's branch may show fewer). */
export const confirms = (a: FormMapData, b: FormMapData) =>
  a.host === b.host &&
  b.pages.length <= a.pages.length &&
  b.pages.every(
    (p, i) =>
      samePage(p, a.pages[i]) &&
      p.fields.every((f) =>
        a.pages[i].fields.some((x) => fieldKey(x) === fieldKey(f)),
      ),
  );
/** a, with the value sources b found where a has none. */
export const merged = (a: FormMapData, b: FormMapData): FormMapData => ({
  ...a,
  pages: a.pages.map((p, i) => ({
    ...p,
    fields: p.fields.map((f) => {
      const from =
        f.from ??
        b.pages[i]?.fields.find((x) => fieldKey(x) === fieldKey(f))?.from;
      return from ? { ...f, from } : f;
    }),
  })),
});
/** The next version: b, keeping on each same page the inputs of a that b's run did not see (another seeker's branch). */
export const nextVersion = (a: FormMapData, b: FormMapData): FormMapData => ({
  ...b,
  pages: b.pages.map((p, i) =>
    a.pages[i] && samePage(a.pages[i], p)
      ? {
          ...p,
          fields: [
            ...p.fields,
            ...a.pages[i].fields.filter(
              (f) => !p.fields.some((x) => same(x.label, f.label)),
            ),
          ],
        }
      : p,
  ),
});

/** The tree shows the map's first page (its title in a heading). */
export const onFirstPage = (tree: string, map: FormMapData) =>
  treeLines(tree).some(
    (l) =>
      l.role === 'heading' &&
      ` ${norm(l.name)} `.includes(` ${norm(map.pages[0].step)} `),
  );

export type MapStep =
  | {
      kind: 'fill';
      items: { ref: string; label: string; value: string }[];
      uploads: { ref: string; label: string }[];
    }
  | { kind: 'move'; ref: string; label: string }
  | { kind: 'done' }
  | { kind: 'model'; why: string } // the map cannot settle this page for this seeker (not a fault of the map)
  | { kind: 'mismatch'; why: string }; // the page is not what the map says

/** The next scripted step on map page `at`, the page the form should be on now. valueOf: this seeker's PROFILE line of
 * that key. Fills only an input matched by exact label and type with its value from the seeker's own data; presses only
 * the map's Next, and only when it is the page's one plain Next. */
export function planMap(
  tree: string,
  url: string | undefined,
  map: FormMapData,
  at: number,
  valueOf: (key: string) => string | undefined,
): MapStep {
  const page = map.pages[at];
  const lines = treeLines(tree);
  const model = (why: string) => ({ kind: 'model' as const, why });
  const mismatch = (why: string) => ({ kind: 'mismatch' as const, why });
  const bad = lines.find((l) => l.error);
  if (bad) return model(`the page shows an error on "${bad.name}"`);
  const host = url && URL.canParse(url) ? new URL(url).hostname : undefined;
  if (host !== map.host)
    return mismatch(`the form is on ${host ?? 'an unknown site'}`);
  const titled = (step: string) =>
    lines.some(
      (l) =>
        l.role === 'heading' && ` ${norm(l.name)} `.includes(` ${norm(step)} `),
    );
  if (!titled(page.step))
    return at && titled(map.pages[at - 1].step)
      ? model(`the form stayed on "${map.pages[at - 1].step}"`)
      : mismatch(`the page is not "${page.step}"`);
  const inputs = lines.filter((l) => INPUT.has(l.role));
  const items: { ref: string; label: string; value: string }[] = [];
  const uploads: { ref: string; label: string }[] = [];
  for (const l of inputs) {
    const known = page.fields.filter((f) => same(f.label, l.name));
    const f = known.find((x) => x.role === l.role);
    if (!f)
      return mismatch(
        known.length
          ? `"${l.name}" is a ${l.role}, not a ${known[0].role}`
          : `"${l.name}" is new on "${page.step}"`,
      );
    if (
      known.length > 1 ||
      inputs.filter((x) => same(x.name, l.name)).length > 1
    )
      return model(`"${l.name}" is on the page more than once`);
    if (f.options === 'seeker-specific')
      return model(`"${l.name}" lists the seeker's own options`);
    if (
      JSON.stringify((f.options ?? []).map(norm)) !==
      JSON.stringify((l.options ?? []).map(norm))
    )
      return mismatch(`the options of "${l.name}" changed`);
    if (l.role === 'checkbox' || l.role === 'radio') {
      if (f.from === 'model' || (l.required && !l.checked))
        return model(`"${l.name}" is a choice for the model`);
      continue;
    }
    if (!f.from) {
      if (l.required && l.value === undefined && !l.file)
        return model(`"${l.name}" is required and empty`);
      continue;
    }
    if (f.from === 'model') return model(`"${l.name}" is for the model`);
    if (f.from === 'resume') {
      if (!l.file) uploads.push({ ref: l.ref, label: l.name });
      continue;
    }
    const v = valueOf(f.from);
    if (!v) {
      if (l.required) return model(`the seeker has no "${f.from}"`);
      continue;
    }
    const pick = l.options ? l.options.find((o) => same(o, v)) : v;
    if (!pick) return model(`no option of "${l.name}" is the seeker's`);
    if (l.value !== undefined) {
      if (same(l.value, pick.slice(0, 60))) continue;
      return model(`"${l.name}" already holds another value`);
    }
    items.push({ ref: l.ref, label: l.name, value: pick });
  }
  if (items.length || uploads.length) return { kind: 'fill', items, uploads };
  if (!page.next) return { kind: 'done' };
  const b = mover(lines, 'next');
  if (typeof b === 'string') return model(b);
  if (!same(b.name, page.next) || !isNext(b.name))
    return mismatch(`the page's Next is "${b.name}"`);
  return { kind: 'move', ref: b.ref, label: b.name };
}
