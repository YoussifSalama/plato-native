// The free checks of an answer the seeker types on Plato, before anything else sees it (owner 26 Dec: an answer is
// never passed raw; a wrong or badly typed one must not loop the run). The field's kind, its choices and limits come
// with the question (v3/field-context.ts FieldRules). Pure; the web's question card runs the same checks
// (plato-job-seeker-native-fe lib/applications/answer-rules.ts) so a bad answer is stopped before it is sent.

export interface RuledQuestion {
  label: string;
  type: string; // boolean | choice | multi | text | textarea
  options?: string[];
  other?: boolean;
  required?: boolean;
  input?: 'number' | 'date' | 'email' | 'url' | 'phone';
  min?: string;
  max?: string;
  maxLength?: number;
  pattern?: string;
}
export type LocalCheck =
  { ok: true; value: string } | { ok: false; error: string };

const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** "a number of years, like 3": the example that fits the question's words. */
function numberHint(label: string) {
  const t = label.toLowerCase();
  if (/\byears?\b|سنوات|سنة/.test(t)) return 'a number of years, like 3';
  if (/\bmonths?\b/.test(t)) return 'a number of months, like 6';
  if (/\bdays?\b|notice/.test(t)) return 'a number of days, like 30';
  if (/salary|pay\b|ctc|compensation|راتب/.test(t))
    return 'an amount, like 15000';
  return 'a number, like 3';
}

export function checkLocal(q: RuledQuestion, raw: string): LocalCheck {
  const v = String(raw ?? '').trim();
  if (!v)
    return q.required === false
      ? { ok: true, value: '' }
      : { ok: false, error: 'This one needs an answer.' };
  if (q.maxLength && v.length > q.maxLength)
    return {
      ok: false,
      error: `The form takes at most ${q.maxLength} characters; this is ${v.length}.`,
    };
  const options =
    q.type === 'boolean' && !q.options?.length
      ? ['Yes', 'No']
      : (q.options ?? []);
  if ((q.type === 'choice' || q.type === 'boolean') && options.length) {
    const hit = options.find((o) => fold(o) === fold(v));
    if (hit) return { ok: true, value: hit };
    if (!q.other)
      return {
        ok: false,
        error: `Pick one of: ${options.slice(0, 8).join(', ')}.`,
      };
  }
  if (q.type === 'multi' && options.length) {
    const picks = v.split(/\s*[,;]\s*/).filter(Boolean);
    const out = picks.map(
      (p) => options.find((o) => fold(o) === fold(p)) ?? (q.other ? p : null),
    );
    if (out.some((x) => x === null))
      return {
        ok: false,
        error: `Pick from: ${options.slice(0, 8).join(', ')}.`,
      };
    return { ok: true, value: out.join(', ') };
  }
  switch (q.input) {
    case 'number': {
      const t = v
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
        .replace(/(\d)[,\s](?=\d{3}\b)/g, '$1');
      if (!/^-?\d+(\.\d+)?$/.test(t))
        return { ok: false, error: `This form wants ${numberHint(q.label)}.` };
      const n = Number(t);
      if (q.min !== undefined && q.min !== '' && n < Number(q.min))
        return { ok: false, error: `It must be at least ${q.min}.` };
      if (q.max !== undefined && q.max !== '' && n > Number(q.max))
        return { ok: false, error: `It must be at most ${q.max}.` };
      return { ok: true, value: t };
    }
    case 'date': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))
        return { ok: false, error: 'Pick a date.' };
      if (q.min && /^\d{4}-\d{2}-\d{2}$/.test(q.min) && v < q.min)
        return { ok: false, error: `Pick ${q.min} or later.` };
      if (q.max && /^\d{4}-\d{2}-\d{2}$/.test(q.max) && v > q.max)
        return { ok: false, error: `Pick ${q.max} or earlier.` };
      return { ok: true, value: v };
    }
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)
        ? { ok: true, value: v }
        : {
            ok: false,
            error: 'This should be an email address, like name@example.com.',
          };
    case 'url':
      return /^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i.test(v)
        ? { ok: true, value: /^https?:\/\//i.test(v) ? v : `https://${v}` }
        : {
            ok: false,
            error: 'This should be a link, like https://linkedin.com/in/you.',
          };
    case 'phone': {
      const digits = v.replace(/[^\d]/g, '');
      return /^\+?[\d\s().-]+$/.test(v) &&
        digits.length >= 7 &&
        digits.length <= 15
        ? { ok: true, value: v }
        : {
            ok: false,
            error: 'This should be a phone number, like +20 100 123 4567.',
          };
    }
  }
  if (q.pattern) {
    try {
      if (!new RegExp(`^(?:${q.pattern})$`, 'u').test(v))
        return {
          ok: false,
          error: 'This is not in the format the form wants.',
        };
    } catch {
      /* a pattern this engine cannot read: not checked */
    }
  }
  return { ok: true, value: v };
}
