// Which form field a question is about, in words the seeker understands without seeing the page (owner 26 Dec: a
// field question showed `What should Plato enter for ""?`). The page reader names a field from its label, aria
// attributes, placeholder, title or name; when all of those are empty or junk, the field is described from what is
// around it in the page tree: the heading it sits under, the text right before it, its kind and its choices. Pure.

/** What the page tree says around one field (read_page lines `role "name" … [ref_N]`). */
export interface FieldCtx {
  role?: string;
  section?: string; // the nearest heading above it
  before?: string; // the nearest named line right before it (a label, a question, another field)
  options?: string[];
  name?: string; // a field with no usable name: the name Plato gives it ("unnamed box after "Notice period"")
  rules?: FieldRules; // what the field accepts, as the page reader saw it (input=, min=, max=, maxlength=, pattern=)
}

/** What a field accepts: the kind of value and its limits. The seeker's answer is checked against them before it is
 * sent anywhere (answer-rules.ts), and the platform's question card draws the matching input. */
export interface FieldRules {
  input?: 'number' | 'date' | 'email' | 'url' | 'phone';
  min?: string;
  max?: string;
  maxLength?: number;
  pattern?: string;
}
const INPUT: Record<string, FieldRules['input']> = {
  number: 'number',
  date: 'date',
  email: 'email',
  url: 'url',
  tel: 'phone',
};
/** The limits a read_page line states (the reader writes `input=date min="2026-01-01" maxlength=200 pattern="…"`). */
export function rulesOf(role: string, rest: string): FieldRules | undefined {
  const input =
    role === 'spinbutton'
      ? 'number'
      : INPUT[/\binput=(\w+)/.exec(rest)?.[1] ?? ''];
  const min = /\bmin="([^"]{1,40})"/.exec(rest)?.[1];
  const max = /\bmax="([^"]{1,40})"/.exec(rest)?.[1];
  const maxLength =
    Number(/\bmaxlength=(\d{1,6})\b/.exec(rest)?.[1]) || undefined;
  const pattern = /\bpattern="([^"]{1,80})"/.exec(rest)?.[1];
  const r: FieldRules = {
    ...(input && { input }),
    ...(min && { min }),
    ...(max && { max }),
    ...(maxLength && { maxLength }),
    ...(pattern && { pattern }),
  };
  return Object.keys(r).length ? r : undefined;
}
/** The field's rules for the question: what the page said, else what its name says (an email, a phone, a link). */
export function rulesFor(
  label: string,
  ctx?: FieldCtx,
): FieldRules | undefined {
  if (ctx?.rules?.input) return ctx.rules;
  const t = labelOf(label).toLowerCase();
  const input: FieldRules['input'] = /\be-?mail\b/.test(t)
    ? 'email'
    : /\b(phone|mobile|whats ?app)\b/.test(t)
      ? 'phone'
      : /\b(url|link|linkedin|website|portfolio|github)\b/.test(t)
        ? 'url'
        : undefined;
  return input || ctx?.rules
    ? { ...ctx?.rules, ...(input && { input }) }
    : undefined;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const GENERIC =
  /^(select|choose|please (select|choose)|select (an |one )?option|select one|pick one|untitled|field|input|text|answer|your answer|value|enter|type here|n\/?a|none|-+|_+|\.+)$/i;

/** A name made of identifiers ("salary_expectation", "noticePeriod") in words; '' when nothing readable is left. */
export function humanize(raw: string): string {
  const words = raw
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[\s_\-.[\]:/]+/)
    .filter((w) => !/^[a-f0-9]{8,}$/i.test(w))
    .map((w) => w.replace(/\d+/g, ''))
    .filter((w) => w.length > 1);
  const t = words.join(' ').toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

/** The field's name as the seeker should read it, or '' when it has none worth showing (empty, "*", an id, "Select…"). */
export function labelOf(raw?: string | null): string {
  const t = clean(String(raw ?? ''))
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/[\s*✱:]+$/, '')
    .trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return '';
  if (/^(the field |unnamed field )?ref_\d+$/i.test(t)) return '';
  if (/^unnamed\b/i.test(t)) return ''; // the name Plato gave a field that has none (treeContext)
  if (GENERIC.test(t.replace(/[…:.]+$/, ''))) return '';
  const id =
    /[_[\]]/.test(t) ||
    /\d/.test(t) ||
    /\w\.\w/.test(t) ||
    (t.length >= 8 && /^[a-z]+[A-Z]/.test(t));
  if (!/\s/.test(t) && id) return GENERIC.test(humanize(t)) ? '' : humanize(t); // an identifier: "salary_expectation", "q_123", "noticePeriod"
  return t.slice(0, 160);
}

const FIELD = new Set([
  'textbox',
  'combobox',
  'checkbox',
  'radio',
  'spinbutton',
  'file-input',
  'listbox',
]);
const KIND: Record<string, string> = {
  textbox: 'box',
  spinbutton: 'number box',
  combobox: 'drop-down list',
  listbox: 'list',
  checkbox: 'tick box',
  radio: 'choice',
  'file-input': 'file upload',
};
export const kindOf = (role?: string) => KIND[role ?? ''] ?? 'field';

const LINE = /^\s*(\S+) "([^"\n]*)"([^\n]*)\[(ref_\d+)\]\s*$/;
/** Every field of a page tree with what is around it, keyed by ref. Unnamed fields get a name of their own, unique on the page. */
export function treeContext(tree: string): Record<string, FieldCtx> {
  const lines = tree.split('\n').flatMap((l) => {
    const m = LINE.exec(l);
    return m ? [{ role: m[1], name: clean(m[2]), rest: m[3], ref: m[4] }] : [];
  });
  const out: Record<string, FieldCtx> = {};
  const names = new Map<string, number>();
  lines.forEach((l, i) => {
    if (!FIELD.has(l.role)) return;
    const back = lines.slice(Math.max(0, i - 40), i).reverse();
    const section =
      labelOf(
        back.find((x) => x.role === 'heading' && labelOf(x.name))?.name,
      ) || undefined;
    let before =
      labelOf(
        back
          .slice(0, 6)
          .find(
            (x) => x.role !== 'button' && x.role !== 'link' && labelOf(x.name),
          )?.name,
      ) || undefined;
    if (before && before === section) before = undefined;
    const opts = /options: (.*?)(?: disabled| error=|$)/.exec(l.rest)?.[1];
    const ctx: FieldCtx = {
      role: l.role,
      ...(section && { section: section.slice(0, 120) }),
      ...(before && { before: before.slice(0, 120) }),
      ...(opts && {
        options: opts
          .split(' | ')
          .map((o) => o.trim())
          .filter((o) => o && o !== '…')
          .slice(0, 12),
      }),
    };
    const rules = rulesOf(l.role, l.rest);
    if (rules) ctx.rules = rules;
    if (!labelOf(l.name)) {
      const base = `unnamed ${kindOf(l.role)}${ctx.before ? ` after "${ctx.before}"` : ctx.section ? ` under "${ctx.section}"` : ''}`;
      const n = (names.get(base) ?? 0) + 1;
      names.set(base, n);
      ctx.name =
        n > 1 || base === `unnamed ${kindOf(l.role)}`
          ? `${base} (${l.ref})`
          : base;
    }
    out[l.ref] = ctx;
  });
  return out;
}

export interface FieldWhere {
  step?: string; // the form page's title, from the STEP note
  page?: number; // its number among the pages Plato went through
}
const FINAL = 'final page';
const pageWords = (w: FieldWhere) => {
  const step = labelOf(w.step);
  if (step && step.toLowerCase() !== FINAL) return ` on the "${step}" page`;
  if (step) return ' on the last page of the form';
  return w.page ? ` on step ${w.page} of the form` : '';
};

/** The explanation of which field it is: never empty, never "". */
export function describeField(
  label: string,
  ctx: FieldCtx = {},
  where: FieldWhere = {},
): string {
  const name = labelOf(label);
  const kind = kindOf(ctx.role);
  const page = pageWords(where);
  const near = `${ctx.section ? `, under "${ctx.section}"` : ''}${ctx.before && ctx.before !== name ? `, right after "${ctx.before}"` : ''}`;
  if (!name && !near && !page)
    return `An unnamed required ${kind} on the form. The picture shows where it is.`;
  const head = name
    ? `The "${name}" ${kind}`
    : `A required ${kind} with no name`;
  const type =
    ctx.role === 'spinbutton'
      ? ' It takes a number.'
      : ctx.options?.length
        ? ` Its choices: ${ctx.options.slice(0, 6).join(', ')}${ctx.options.length > 6 ? ', …' : ''}.`
        : '';
  return `${head}${near}${near && page ? ',' : ''}${page}.${type}`.slice(
    0,
    400,
  );
}

/** The question for a field no source answers, and whether it is about this one form's own unnamed field. */
export function fieldQuestion(
  label: string,
  ctx: FieldCtx = {},
  where: FieldWhere = {},
) {
  const name = labelOf(label);
  const place = describeField(label, ctx, where);
  if (name)
    return {
      label: `What should Plato enter for "${name}"?`,
      why: `The form requires "${name}" and nothing Plato has states it.`,
      place,
      solo: false,
    };
  const kind = kindOf(ctx.role);
  const at = ctx.before
    ? ` right after "${ctx.before}"`
    : ctx.section
      ? ` under "${ctx.section}"`
      : `${pageWords(where) || ' on the form'}`;
  return {
    label: `What should Plato enter in the unnamed ${kind}${at}?`.slice(0, 300),
    why: 'The form requires it, it has no name of its own, and nothing Plato has answers it.',
    place,
    solo: true,
  };
}
