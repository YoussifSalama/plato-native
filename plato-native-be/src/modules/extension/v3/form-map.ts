import { createHmac } from 'crypto';
import { uploadKind } from './upload-field';
import { norm, type ClaimedField, type Entry } from './review';
import { isNext, mover, treeLines } from './refill';

// The shared form map (owner 2026-12-24): one record per job (our own job id, never a URL) of its application form as
// STRUCTURE only: each page's STEP title, its inputs (label, type, required, option list) and the Next press that left
// it, and per input where a seeker's value comes from (a PROFILE line's key, the staged resume, or the model). Never a
// value, an answer, a URL or its query, or any text holding a seeker's data. A later seeker's run on the same job fills
// the pages by script from their own profile; the map is a guide, never the truth: every page is checked against it
// first (heading, every input by exact label and type, the same option list) and any doubt hands over to the model.
// Only a run that ended CONFIRMED writes it. Pure: the session service runs the calls and keeps the record.
// Privacy (review 1): a label or option that holds the seeker's identity (name, email, phone, links) or looks like a file
// name, an email, a URL or a long number is never kept; any other label or option is kept only as a marker (a hash)
// until a second seeker's confirmed run shows the same text: the site's own words then, not one seeker's account data.

const INPUT = new Set([
  'textbox',
  'combobox',
  'spinbutton',
  'listbox',
  'file-input',
  'checkbox',
  'radio',
]);

/** A marker exactly: a real label may start with # ("# of years of experience"). */
const marker = (t: string) => /^#[0-9a-f]{16}$/.test(t);
/** The server's secret for the map's hashes (FORM_MAP_SECRET); none in production: the map stays off (fail closed). */
const secret = () =>
  process.env.FORM_MAP_SECRET ||
  (process.env.NODE_ENV === 'production' ? undefined : 'plato-dev-form-map');
export const mapSecretOk = () => !!secret();
const hmac = (t: string) => {
  const k = secret();
  if (!k) throw new Error('FORM_MAP_SECRET is not set');
  return createHmac('sha256', k).update(t).digest('hex').slice(0, 16);
};
/** A text as the map compares it, without keeping it: `#` + an HMAC of its normalized form. A marker is its own token.
 * ponytail: a new FORM_MAP_SECRET makes every stored marker unknown (those maps then hand every page to the model). */
export const tok = (t: string) =>
  marker(t) ? t : `#${hmac(`text:${norm(t)}`)}`;
/** Who wrote a version, without the seeker's id: matchable only with the server's secret. */
export const seekerTag = (id: string) => hmac(`seeker:${id}`);

/** One input of a page as the map keeps it. label and each option: the text, or its marker (not confirmed by a second
 * seeker yet: the model fills that input). from: a PROFILE line's key, 'resume', or 'model' (only the model fills it);
 * none: the seeker the map came from left it empty. */
export interface MapField {
  role: string;
  label: string;
  required?: true;
  options?: string[] | 'seeker-specific'; // a list that held the seeker's identity is not kept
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
const FILE = /\.(pdf|docx?|rtf|odt|txt|pages|png|jpe?g)\b/i;
const EMAIL = /\S@\S/;
const URLISH = /https?:|www\.|\/\//i;

/** Whether a text holds the seeker's identity or anything that looks personal: a file name, an email, a URL, a number of
 * 6+ digits; their name in any writing (a name part of 4+ letters inside a word, "YSalama", "SalamaY"); their email,
 * phone or links. Not what they picked or their city: a site's own lists hold those. */
export function personal(profile: Entry[]) {
  const val = (k: string) =>
    profile.filter((e) => e.key && same(e.key, k)).map((e) => e.value);
  const names = ['Name', 'First name', 'Middle name', 'Last name'].flatMap(val);
  const parts = [
    ...new Set(names.flatMap((n) => norm(n).split(' ')).filter(Boolean)),
  ];
  const whole = norm(names[0] ?? '').split(' ');
  const first = norm(val('First name')[0] ?? whole[0] ?? '');
  const last = norm(val('Last name')[0] ?? whole.at(-1) ?? '');
  const glued = [
    ...parts.filter((p) => p.length >= 4),
    ...(first && last.length >= 3
      ? [`${first[0]}${last}`, `${last}${first[0]}`]
      : []),
  ].map((p) => p.replace(/ /g, ''));
  const contact = ['Email', 'Phone', 'Links'].flatMap(val);
  const words = [
    ...parts.filter((p) => p.length >= 2),
    ...contact
      .flatMap((v) => [v, ...v.split(',')])
      .map(norm)
      .filter((v) => v.length >= 3),
  ];
  const digits = contact
    .map((v) => v.replace(/\D/g, ''))
    .filter((d) => d.length >= 6);
  return (t: string) => {
    const n = ` ${norm(t)} `;
    const d = t.replace(/\D/g, '');
    return (
      FILE.test(t) ||
      EMAIL.test(t) ||
      URLISH.test(t) ||
      /\d{6,}/.test(t.replace(/[\s\-().+]/g, '')) ||
      glued.some((g) => n.replace(/ /g, '').includes(g)) ||
      words.some((w) => n.includes(` ${w} `)) ||
      digits.some((x) => d.includes(x))
    );
  };
}

// A label that IS a PROFILE key in other words (review 2): only these, never a key found inside a longer label ("Company
// name", "Manager email", "Phone extension" are not the seeker's name, email or phone)
const ALIAS: Record<string, string> = {
  'email address': 'email',
  'e mail': 'email',
  'phone number': 'phone',
  'mobile number': 'phone',
  'full name': 'name',
  'linkedin url': 'linkedin',
  'linkedin profile': 'linkedin',
};
/** The PROFILE key a label is: the same words, or a fixed alias of it. */
export const keyOf = (label: string) => ALIAS[norm(label)] ?? norm(label);

/** Where a later seeker's value for this input comes from, by what this run put there. A PROFILE key only when the
 * value is that line's value exactly, the label is that key (keyOf), and no other line fits. */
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
    (e) => !!e.key && same(e.value, f.value) && norm(e.key) === keyOf(i.name),
  );
  return { from: keys.length === 1 ? keys[0].key! : 'model' };
}

/** The map of the form this confirmed run filled: its pages in order, each from the last time it was recorded, up to
 * the first page that cannot be kept (no tree, its heading does not hold its title, another site, a title, label or Next
 * that is personal) or the last one (no Next, or a press that is not a plain Next). prev: the map so far; its texts stay
 * texts, and with `promote` (another seeker wrote it) its markers this run shows the same text of become texts. */
export function buildMap(
  progress: {
    url?: string;
    step: string;
    fields: ClaimedField[];
    shape?: PageShape;
  }[],
  profile: Entry[],
  prev?: { map: FormMapData; promote: boolean },
): FormMapData | null {
  const mine = personal(profile);
  const seen = (prev?.map.pages ?? []).flatMap((p) => [
    p.step,
    ...(p.next ? [p.next] : []),
    ...p.fields.flatMap((f) => [
      f.label,
      ...(Array.isArray(f.options) ? f.options : []),
    ]),
  ]);
  const texts = new Set(seen.filter((t) => !marker(t)).map(norm));
  const marks = new Set(prev?.promote ? seen.filter(marker) : []);
  const kept = (t: string) =>
    texts.has(norm(t)) || marks.has(tok(t)) ? t : tok(t);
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
    // the page's own heading that holds the STEP title: the map's title, matched exactly on the next seeker's page
    const title = shape.headings.find((x) =>
      ` ${norm(x)} `.includes(` ${key} `),
    );
    if (!title || mine(title)) break;
    if (shape.inputs.some((i) => mine(i.name))) break;
    if (shape.next && mine(shape.next)) break;
    const filled = all.flatMap((p) => p.fields);
    pages.push({
      step: kept(title),
      fields: shape.inputs.map((i) => ({
        role: i.role,
        label: kept(i.name),
        ...(i.required && { required: i.required }),
        ...(i.options && {
          options: i.options.some(mine)
            ? ('seeker-specific' as const)
            : i.options.map(kept),
        }),
        ...fromOf(
          i,
          filled.findLast((x) => same(x.label, i.name)),
          profile,
        ),
      })),
      ...(shape.next && isNext(shape.next) && { next: kept(shape.next) }),
    });
    if (!pages.at(-1)!.next) break;
  }
  return host && pages.length ? { host, pages } : null;
}

/** Two inputs are the same, without where their values come from; a list kept as seeker-specific equals any list. */
const sameField = (a: MapField, b: MapField) =>
  a.role === b.role &&
  tok(a.label) === tok(b.label) &&
  !!a.required === !!b.required &&
  (a.options === 'seeker-specific' ||
    b.options === 'seeker-specific' ||
    JSON.stringify((a.options ?? []).map(tok)) ===
      JSON.stringify((b.options ?? []).map(tok)));
const samePage = (a: MapPage, b: MapPage) =>
  tok(a.step) === tok(b.step) &&
  (a.next ? tok(a.next) : '') === (b.next ? tok(b.next) : '');
const text = (a: string, b?: string) => (marker(a) && b && !marker(b) ? b : a); // a, or b's text for a's marker
/** b confirms a: the same pages as far as b goes (a run handed to the model may record fewer), each of b's inputs one
 * of a's (a seeker's branch may show fewer). */
export const confirms = (a: FormMapData, b: FormMapData) =>
  a.host === b.host &&
  b.pages.length <= a.pages.length &&
  b.pages.every(
    (p, i) =>
      samePage(p, a.pages[i]) &&
      p.fields.every((f) => a.pages[i].fields.some((x) => sameField(x, f))),
  );
/** a, with what b adds: value sources where a has none, and texts where a has only the marker. */
export const merged = (a: FormMapData, b: FormMapData): FormMapData => ({
  ...a,
  pages: a.pages.map((p, i) => ({
    ...p,
    step: text(p.step, b.pages[i]?.step),
    ...(p.next && { next: text(p.next, b.pages[i]?.next) }),
    fields: p.fields.map((f) => {
      const o = b.pages[i]?.fields.find((x) => sameField(x, f));
      if (!o) return f;
      const from = f.from ?? o.from;
      return {
        ...f,
        label: text(f.label, o.label),
        ...(Array.isArray(f.options) &&
          Array.isArray(o.options) && {
            options: f.options.map((x, j) =>
              marker(x) && o.options![j] && !marker(o.options![j])
                ? o.options![j]
                : x,
            ),
          }),
        ...(from && { from }),
      };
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
              (f) => !p.fields.some((x) => tok(x.label) === tok(f.label)),
            ),
          ],
        }
      : p,
  ),
});

/** The tree shows the map's first page (its title in a heading). */
export const onFirstPage = (tree: string, map: FormMapData) =>
  !!titleOn(tree, map.pages[0].step);
/** The heading of the tree that is a map page's title (the same text, or the text of its marker). */
export const titleOn = (tree: string, step: string) =>
  treeLines(tree).find((l) => l.role === 'heading' && tok(l.name) === tok(step))
    ?.name;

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

/** The next scripted step on map page `at`, the page the form should be on now, for the seeker of these PROFILE lines.
 * First the whole page is checked against the map; then each input is filled only from the seeker's own data, matched
 * by exact label and type; an empty input nothing fills is the model's. Presses only the map's Next, and only when it is
 * the page's one plain Next. */
export function planMap(
  tree: string,
  url: string | undefined,
  map: FormMapData,
  at: number,
  profile: Entry[],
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
  const title = titleOn(tree, page.step);
  if (!title)
    return at && titleOn(tree, map.pages[at - 1].step)
      ? model('the form stayed on the page before')
      : mismatch(`the page is not page ${at + 1} of the map`);
  const inputs = lines.filter((l) => INPUT.has(l.role));
  // 1. the page is the map's page: every input known, of the same type, with the same options
  const match = new Map<(typeof inputs)[number], MapField>();
  for (const l of inputs) {
    const known = page.fields.filter((f) => tok(f.label) === tok(l.name));
    const f = known.find((x) => x.role === l.role);
    if (!f)
      return mismatch(
        known.length
          ? `"${l.name}" is a ${l.role}, not a ${known[0].role}`
          : `"${l.name}" is new on "${title}"`,
      );
    if (
      f.options !== 'seeker-specific' &&
      JSON.stringify((f.options ?? []).map(tok)) !==
        JSON.stringify((l.options ?? []).map(tok))
    )
      return mismatch(`the options of "${l.name}" changed`);
    match.set(l, f);
  }
  // 2. what this seeker's own data fills
  const valueOf = (key: string) => {
    const hits = profile.filter((e) => e.key && same(e.key, key));
    return hits.length === 1 ? hits[0].value : undefined;
  };
  const keyFor = keyOf; // only a label that IS a key (and valueOf: one such line)
  const items: { ref: string; label: string; value: string }[] = [];
  const uploads: { ref: string; label: string }[] = [];
  for (const [l, f] of match) {
    if (
      inputs.filter((x) => same(x.name, l.name)).length > 1 ||
      page.fields.filter((x) => tok(x.label) === tok(l.name)).length > 1
    )
      return model(`"${l.name}" is on the page more than once`);
    if (f.options === 'seeker-specific')
      return model(`"${l.name}" lists the seeker's own options`);
    if (marker(f.label) || (Array.isArray(f.options) && f.options.some(marker)))
      return model(`"${l.name}" is not confirmed by a second seeker yet`);
    if (l.role === 'checkbox' || l.role === 'radio') {
      if (!l.checked) return model(`"${l.name}" is a choice for the model`);
      continue;
    }
    const empty = l.value === undefined && !l.file;
    if (f.from === 'model') return model(`"${l.name}" is for the model`);
    if (f.from === 'resume') {
      if (!l.file && ['cover_letter', 'other'].includes(uploadKind(l.name)))
        return model(`"${l.name}" is not a resume field`); // the script uploads only the resume
      if (!l.file) uploads.push({ ref: l.ref, label: l.name });
      continue;
    }
    if (!f.from && !empty) continue; // the site filled it, as for the seeker before
    const key = f.from ?? (TYPED.has(l.role) ? keyFor(l.name) : undefined);
    const v = key && valueOf(key);
    if (!v) {
      if (empty && (l.required || !f.from))
        return model(
          f.from
            ? `the seeker has no "${f.from}"`
            : `"${l.name}" is empty and no PROFILE line names it`,
        );
      continue;
    }
    const pick = l.options ? l.options.find((o) => same(o, v)) : v;
    if (!pick) return model(`no option of "${l.name}" is the seeker's`);
    if (!empty) {
      if (l.value !== undefined && same(l.value, pick.slice(0, 60))) continue;
      return model(`"${l.name}" already holds another value`);
    }
    items.push({ ref: l.ref, label: l.name, value: pick });
  }
  if (items.length || uploads.length) return { kind: 'fill', items, uploads };
  if (!page.next) return { kind: 'done' };
  const b = mover(lines, 'next');
  if (typeof b === 'string') return model(b);
  if (tok(b.name) !== tok(page.next) || !isNext(b.name))
    return mismatch(`the page's Next is "${b.name}"`);
  return { kind: 'move', ref: b.ref, label: b.name };
}
