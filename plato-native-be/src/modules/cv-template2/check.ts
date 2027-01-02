import { inSource } from '../cv-template/cv-template';
import type { Facts, Project, Role } from './facts';
import { factsText } from './facts';
import type { Draft, Post } from './prompts';
import {
  allowedForms,
  compactKey,
  numbersIn,
  numbersSaid,
  sameSkill,
} from './words';

// The build guide's code checks (its section 8). Each problem goes back to the writer in words it can act on; what is
// still wrong on the last try is put right by repair(), from the seeker's own lines.
export interface Problem {
  code: string;
  text: string;
  minor?: true; // goes back once, then is accepted
}

type Unit = Role | Project;
type Bullet = Draft['roles'][number]['bullets'][number];
const unitsOf = (f: Facts): Unit[] => [...f.roles, ...f.projects];
const draftUnits = (d: Draft) => [...d.roles, ...d.projects];
const skillsOf = (d: Draft) => d.skill_groups.flatMap((g) => g.skills);
const textHas = (text: string, name: string) => {
  const t = compactKey(text);
  return (
    t.includes(compactKey(name)) ||
    name.split(/\s+/).every((w) => w.length < 3 || t.includes(compactKey(w)))
  );
};

const LEVEL = /\b(senior|sr|lead|head|manager|principal|chief|director)\b/gi;
const WORKTYPE = /\b(on-?site|hybrid|remote(?:ly)?)\b/i;
const SALES = /\b(quotas?|deals?|upsell\w*)\b/i;
const SALES_JOB =
  /sales|account (manage|exec)|business development|commercial/i;
const BAD_GROUP =
  /^(others?|main|general|misc\w*|additional|key|core)?\s*(technical\s+)?(skills?)?$/i;
const NOT_A_LANGUAGE =
  /react|next\.?js|node|nest|express|angular|vue|\bgit\b|github|docker|rest|graphql|\bapis?\b|oop|object-oriented|aws|azure|gcp|laravel|django|spring|flutter|tailwind/i;
const YEARS =
  /\d+\s*\+?\s*(?:years?|yrs?)\b|\b(?:two|three|four|five|six|seven|eight|nine|ten) years\b|\d+\s*(?:سنوات|سنة|عام|أعوام)/i;

/** The post's skills their data shows, by any spelling, and the ones it does not. */
export function fit(post: Post, facts: Facts) {
  const src = factsText(facts);
  const has = (s: Post['skills'][number]) =>
    [s.name, ...s.aliases].some((x) => inSource(src, x));
  return {
    held: post.skills.filter(has),
    missing: post.skills.filter((s) => !has(s)),
  };
}
// "AWS (EC2, S3)" needs every part; "Customer Relationship Management (CRM)" one of its two forms.
const written = (facts: Facts, src: string, name: string) => {
  const forms = [
    name.replace(/\s*\(.*\)\s*$/, ''),
    ...(/\((.*)\)/.exec(name)?.[1].split(/,|\band\b/) ?? []),
  ]
    .map((x) => x.trim())
    .filter(Boolean);
  const ok = (x: string) =>
    inSource(src, x) ||
    facts.skills.some((s) => allowedForms(s).includes(compactKey(x)));
  return (
    facts.skills.some((s) => compactKey(s) === compactKey(name)) ||
    (forms.length > 2 ? forms.every(ok) : forms.some(ok))
  );
};
const heldTitle = (facts: Facts) =>
  [facts.title, ...facts.roles.map((r) => r.title)].filter(Boolean);
const titleWords = (t: string) =>
  t
    .toLowerCase()
    .replace(LEVEL, ' ')
    .split(/[^\p{L}\p{N}+#]+/u)
    .filter((w) => w.length > 2)
    .map((w) => w.replace(/(ing|er|ers|or|ist|ant|s)$/, ''));

function headlineProblem(d: Draft, facts: Facts): Problem | null {
  const held = heldTitle(facts);
  if (!held.length) return null; // never had a job: the post's title is a target, and the review reads it
  const levels = (s: string) =>
    (s.match(LEVEL) ?? []).map((x: string) =>
      x.toLowerCase().replace(/^sr$/, 'senior'),
    );
  const first = d.headline.split('|')[0].trim();
  const have = new Set(held.flatMap(levels));
  const raised = levels(first).find((l) => !have.has(l));
  if (raised)
    return {
      code: 'TITLE_RAISED',
      text: `The headline says "${raised}", a level they never held. Drop it.`,
    };
  const own = held.some((t) => compactKey(t) === compactKey(first));
  const near = held.some((t) =>
    titleWords(t).some((w) => titleWords(first).includes(w)),
  );
  if (!own && (d.mode !== 'same' || !near))
    return {
      code: 'TITLE_FALSE',
      text: `The headline "${first}" is not a job they held (${held.join('; ')}). Start it with their real title, then "| " and the field of this job.`,
    };
  return null;
}

/** What one bullet lost or added against the lines it came from. */
function bulletProblem(
  b: Bullet,
  unit: Unit,
  facts: Facts,
  post: Post,
): Problem | null {
  const src = unit.bullets.filter((x) => b.from.includes(x.id));
  if (src.length !== b.from.length || !src.length) {
    const other = unitsOf(facts).find(
      (u) => u.id !== unit.id && u.bullets.some((x) => b.from.includes(x.id)),
    );
    return other
      ? {
          code: 'WRONG_JOB',
          text: `"${b.text}" is under ${unit.id} but comes from ${other.id}. Move it there.`,
        }
      : {
          code: 'BAD_SOURCE',
          text: `"${b.text}" (${unit.id}) gives no real source bullet id of ${unit.id} in from.`,
        };
  }
  const allowed = new Set(
    [
      ...src.map((x) => x.text),
      'name' in unit ? unit.name : unit.company,
      ...unit.tools,
      ...facts.skills,
      ...post.skills.map((s) => s.name),
    ].flatMap(numbersSaid),
  );
  const added = numbersIn(b.text).find((n) => !allowed.has(n));
  return added
    ? {
        code: 'NUMBER_NEW',
        text: `"${b.text}" has the number ${added}, which is not in ${b.from.join(', ')}. Remove it.`,
      }
    : null;
}

export function checkDraft(d: Draft, facts: Facts, post: Post): Problem[] {
  const out: Problem[] = [];
  const add = (code: string, text: string, minor = code === 'SKILL_GROUPS') =>
    out.push({ code, text, ...(minor && { minor }) });
  const src = factsText(facts);
  const { held, missing } = fit(post, facts);

  // ---- bullets ----
  const all = draftUnits(d);
  const allSource = unitsOf(facts).flatMap((u) => u.bullets);
  const droppedIds = new Set(d.dropped.map((x) => x.id));
  for (const u of unitsOf(facts)) {
    const mine = all.filter((x) => x.id === u.id).flatMap((x) => x.bullets);
    if (!mine.length) {
      if (u.bullets.length)
        add(
          'UNIT_LOST',
          `${u.id} (${'name' in u ? u.name : `${u.title}, ${u.company}`}) has no bullets. Keep its work: ${u.bullets.map((b) => b.id).join(', ')}.`,
        );
      continue;
    }
    for (const b of mine) {
      const p = bulletProblem(b, u, facts, post);
      if (p) out.push(p);
    }
    const text = mine.map((b) => b.text).join('\n');
    const said = new Set(numbersSaid(text));
    const used = new Set(mine.flatMap((b) => b.from));
    for (const b of u.bullets) {
      const lostNumber = numbersIn(b.text).filter((n) => !said.has(n));
      if (lostNumber.length)
        add(
          'NUMBER_LOST',
          `${b.id} says ${lostNumber.join(', ')}, which is missing from ${u.id}. Put it back.`,
        );
      const lostName = facts.names.filter(
        (n) => textHas(b.text, n) && b.text.includes(n) && !textHas(text, n),
      );
      if (lostName.length)
        add(
          'NAME_LOST',
          `${b.id} names ${lostName.join(', ')}, which is missing from ${u.id}. Name it.`,
        );
      if (!used.has(b.id) && !droppedIds.has(b.id))
        add(
          'BULLET_LOST',
          `${b.id} is not used: "${b.text}". Keep it, or join it to a similar bullet and list its id in from.`,
        );
    }
  }
  for (const x of all)
    if (x.bullets.length && !unitsOf(facts).some((u) => u.id === x.id))
      add(
        'BAD_SOURCE',
        `There is no job or project ${x.id} in FACTS. Remove it.`,
      );
  const reallyDropped = allSource.filter(
    (b) =>
      droppedIds.has(b.id) &&
      !all.some((u) => u.bullets.some((x) => x.from.includes(b.id))),
  );
  const mayDrop = Math.floor(allSource.length * 0.1);
  if (reallyDropped.length > mayDrop)
    add(
      'BULLET_LOST',
      `${reallyDropped.length} bullets are dropped (${reallyDropped.map((b) => b.id).join(', ')}); at most ${mayDrop} may be. Keep the others.`,
    );
  const size = (list: { text: string }[]) =>
    list.reduce((n, b) => n + b.text.length, 0);
  if (
    size(allSource) > 400 &&
    size(all.flatMap((u) => u.bullets)) < size(allSource) * 0.55
  )
    add(
      'TOO_SHORT',
      'The bullets are much shorter than the original. Keep the details: tools, clients, scale and results.',
    );

  // ---- skills ----
  const skills = skillsOf(d);
  for (const s of held)
    if (
      !skills.some((x) =>
        [s.name, ...s.aliases].some((n) => sameSkill(x.name, n)),
      ) &&
      !inCertOrLanguage(facts, s.name)
    )
      add(
        'KEYWORD_LOST',
        `The job asks for ${s.name} and they have it, but it is not in SKILLS. Add it, spelled "${s.name}".`,
      );
  const lost = facts.skills.filter(
    (s) =>
      !skills.some((x) => sameSkill(x.name, s)) &&
      !held.some((h) => [h.name, ...h.aliases].some((n) => sameSkill(n, s))),
  );
  if (lost.length)
    add(
      'SKILL_LOST',
      `These skills of theirs are missing from SKILLS: ${lost.join(', ')}. Put each in the group it fits.`,
    );
  const ids = new Set(
    unitsOf(facts).flatMap((u) => [u.id, ...u.bullets.map((b) => b.id)]),
  );
  for (const s of skills) {
    if (written(facts, src, s.name)) continue;
    if (s.level === 'written')
      add(
        'SKILL_FALSE',
        `"${s.name}" is marked written but is not in FACTS. Remove it, or mark it included or shown with the id that proves it.`,
      );
    else if (!s.from.some((i) => ids.has(i)))
      add(
        'SKILL_NO_PROOF',
        `"${s.name}" gives no id that proves it. Give one or remove it.`,
      );
    else if (
      !post.skills.some((x) =>
        [x.name, ...x.aliases].some((n) => sameSkill(n, s.name)),
      )
    )
      add(
        'SKILL_NO_PROOF',
        `"${s.name}" is not in FACTS and this job does not ask for it. Remove it.`,
      );
  }
  const twice = skills.filter(
    (s, i) =>
      skills.findIndex((x) => compactKey(x.name) === compactKey(s.name)) < i,
  );
  if (twice.length)
    add(
      'SKILL_TWICE',
      `Listed twice in SKILLS: ${twice.map((s) => s.name).join(', ')}. Keep each once.`,
    );
  const groups = d.skill_groups.filter((g) => g.skills.length);
  const bad = groups.filter((g) => BAD_GROUP.test(g.name.trim()));
  if (bad.length)
    add(
      'SKILL_GROUPS',
      `"${bad.map((g) => g.name).join('", "')}" says nothing. Name the group by what is in it.`,
    );
  if (groups.length > 8 || (skills.length > 8 && groups.length < 3))
    add('SKILL_GROUPS', `SKILLS has ${groups.length} groups. Use 3 to 8.`);
  for (const g of groups.filter((x) =>
    /^(programming )?languages$/i.test(x.name.trim()),
  )) {
    const wrong = g.skills.filter((s) => NOT_A_LANGUAGE.test(s.name));
    if (wrong.length)
      add(
        'SKILL_GROUPS',
        `Not programming languages: ${wrong.map((s) => s.name).join(', ')}. Move them to another group.`,
      );
  }

  // ---- headline and summary ----
  const title = headlineProblem(d, facts);
  if (title) out.push(title);
  out.push(...summaryProblems(d, facts, post));

  // ---- bridges and leftovers ----
  const body = [
    d.summary,
    ...all.flatMap((u) => u.bullets.map((b) => b.text)),
  ].join('\n');
  const flat = (s: string) =>
    s
      .replace(/\s+/g, ' ')
      .replace(/[.\s]+$/, '')
      .toLowerCase();
  for (const b of d.bridges)
    if (!flat(body).includes(flat(b.text)))
      add(
        'BRIDGE_MISSING',
        `The bridge "${b.text}" is not in the summary or a bullet word for word. Copy the exact words, or remove it from bridges.`,
      );
  if (d.bridges.length > 2)
    add('BRIDGE_MANY', 'More than 2 bridges. Keep the 2 best.', true);
  let rest = body;
  for (const b of d.bridges)
    rest = rest.replace(b.text.replace(/\.$/, ''), ' ');
  for (const s of missing) {
    if (
      !/^\p{Lu}/u.test(s.name) ||
      skills.some((x) => x.level !== 'written' && sameSkill(x.name, s.name))
    )
      continue;
    const name = s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (
      new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}+#])`, 'u').test(
        rest,
      )
    )
      add(
        'SKILL_FALSE',
        `"${s.name}" is written in the text, but they do not have it. Remove it, or make that sentence an honest bridge and list it in bridges.`,
      );
  }
  if (
    /\[[^\]]*\]|\{\{|\}\}/.test(body) ||
    /\{(?!EXPERIENCE\})/.test(body) ||
    /\{EXPERIENCE\}/.test(
      [d.headline, ...all.flatMap((u) => u.bullets.map((b) => b.text))].join(
        '\n',
      ),
    )
  )
    add(
      'PLACEHOLDER',
      'There is leftover template text. {EXPERIENCE} belongs only in the summary; remove any other brackets.',
    );
  return out;
}

const inCertOrLanguage = (facts: Facts, name: string) =>
  [...facts.certifications, ...facts.languages].some((c) => inSource(c, name));

function summaryProblems(d: Draft, facts: Facts, post: Post): Problem[] {
  const out: Problem[] = [];
  const s = d.summary;
  const dated = facts.roles.some((r) => r.start);
  if (YEARS.test(s))
    out.push({
      code: 'YEARS',
      text: 'The summary writes a number of years. Write {EXPERIENCE} instead.',
    });
  if (dated && !s.includes('{EXPERIENCE}'))
    out.push({
      code: 'YEARS',
      text: 'The summary has no {EXPERIENCE}. Say who they are "with {EXPERIENCE} in ...".',
    });
  if (!dated && s.includes('{EXPERIENCE}'))
    out.push({
      code: 'YEARS',
      text: 'No job has dates, so leave {EXPERIENCE} out.',
    });
  if (
    dated &&
    !d.experience_from.some((id) =>
      facts.roles.some((r) => r.id === id && r.start),
    )
  )
    out.push({
      code: 'YEARS',
      text: 'experience_from names no dated role. Give the ids of the roles that belong to the field in the summary.',
    });
  const said = new Set(
    [
      ...draftUnits(d).flatMap((u) => u.bullets.map((b) => b.text)),
      ...facts.skills,
      ...post.skills.map((x) => x.name),
      ...facts.projects.map((p) => p.name),
      ...facts.roles.map((r) => r.company),
    ].flatMap(numbersSaid),
  );
  const only = numbersIn(s.replace(YEARS, '')).filter((n) => !said.has(n));
  if (only.length)
    out.push({
      code: 'SUMMARY_NUMBER',
      text: `The summary says ${only.join(', ')}, which no bullet says. Use a result that is in a bullet.`,
    });
  if (SALES.test(s) && !SALES_JOB.test(post.family))
    out.push({
      code: 'SUMMARY_SALES',
      text: 'The summary leads with sales deals, and this is not a sales job. Use proof of the work this job needs.',
    });
  if (WORKTYPE.test(s))
    out.push({
      code: 'SUMMARY_WORKTYPE',
      text: 'Do not mention on-site, hybrid or remote in the summary.',
    });
  const words = s.split(/\s+/).filter(Boolean).length;
  if (words < 35 || words > 80)
    out.push({
      code: 'SUMMARY_LENGTH',
      text: `The summary has ${words} words. Write 40 to 75.`,
      minor: true,
    });
  return out;
}

/**
 * The last try, put right by code: lost lines come back word for word, a line that added something becomes its source
 * again, unproven skills go, missing ones return, and a headline or summary still wrong becomes their own.
 */
export function repair(d: Draft, facts: Facts, post: Post): Draft {
  const src = factsText(facts);
  const fixUnit = (u: Unit) => {
    const mine = draftUnits(d)
      .filter((x) => x.id === u.id)
      .flatMap((x) => x.bullets)
      .flatMap((b) => {
        const p = bulletProblem(b, u, facts, post);
        const from = u.bullets.filter((x) => b.from.includes(x.id));
        return p ? from.map((x) => ({ from: [x.id], text: x.text })) : [b];
      });
    const said = () => mine.map((b) => b.text).join('\n');
    for (const b of u.bullets) {
      const users = mine.filter((x) => x.from.includes(b.id));
      const numbers = new Set(numbersSaid(said()));
      const lost =
        numbersIn(b.text).some((n) => !numbers.has(n)) ||
        facts.names.some((n) => b.text.includes(n) && !textHas(said(), n));
      if (users.length && !lost) continue;
      // in the place of the first line written from it, with every other source of that line
      const at = users.length ? mine.indexOf(users[0]) : mine.length;
      const ids = [...new Set([b.id, ...users.flatMap((x) => x.from)])];
      for (const x of users) mine.splice(mine.indexOf(x), 1);
      mine.splice(
        at,
        0,
        ...u.bullets
          .filter(
            (x) =>
              ids.includes(x.id) && !mine.some((m) => m.from.includes(x.id)),
          )
          .map((x) => ({ from: [x.id], text: x.text })),
      );
    }
    // the same line twice, when two rewrites fell back to one source
    return {
      id: u.id,
      bullets: mine.filter(
        (b, i) => mine.findIndex((x) => x.text === b.text) === i,
      ),
    };
  };
  const roles = facts.roles.map(fixUnit);
  const projects = facts.projects.map(fixUnit);
  const body = [...roles, ...projects]
    .flatMap((u) => u.bullets.map((b) => b.text))
    .join('\n');

  const ids = new Set(
    unitsOf(facts).flatMap((u) => [u.id, ...u.bullets.map((b) => b.id)]),
  );
  const asked = (n: string) =>
    post.skills.some((x) =>
      [x.name, ...x.aliases].some((a) => sameSkill(a, n)),
    );
  const seen = new Set<string>();
  let groups = d.skill_groups
    .map((g) => ({
      name: BAD_GROUP.test(g.name.trim()) ? 'Tools and methods' : g.name,
      skills: g.skills.filter((s) => {
        const k = compactKey(s.name);
        if (
          seen.has(k) ||
          !(
            written(facts, src, s.name) ||
            (s.level !== 'written' &&
              asked(s.name) &&
              s.from.some((i) => ids.has(i)))
          )
        )
          return false;
        seen.add(k);
        return true;
      }),
    }))
    .filter((g) => g.skills.length);
  const listed = () => groups.flatMap((g) => g.skills);
  const back = [
    ...fit(post, facts)
      .held.filter((h) => !inCertOrLanguage(facts, h.name))
      .map((h) => h.name),
    ...facts.skills,
  ].filter(
    (s, i, all) =>
      all.findIndex((x) => sameSkill(x, s)) === i &&
      !listed().some((x) => sameSkill(x.name, s)),
  );
  const moved: string[] = [];
  groups = groups.map((g) => {
    if (!/^(programming )?languages$/i.test(g.name.trim())) return g;
    moved.push(
      ...g.skills.filter((s) => NOT_A_LANGUAGE.test(s.name)).map((s) => s.name),
    );
    return {
      ...g,
      skills: g.skills.filter((s) => !NOT_A_LANGUAGE.test(s.name)),
    };
  });
  const extra = [...moved, ...back].map((name) => ({
    name,
    from: [],
    level: 'written' as const,
  }));
  if (extra.length) {
    const g = groups.find((x) => x.name === 'Tools and methods');
    if (g) g.skills.push(...extra);
    else groups.push({ name: 'Tools and methods', skills: extra });
  }
  groups = groups.filter((g) => g.skills.length);

  const text = `${d.summary}\n${body}`.replace(/\s+/g, ' ').toLowerCase();
  const next: Draft = {
    ...d,
    roles,
    projects,
    skill_groups: groups,
    dropped: [],
    bridges: d.bridges
      .filter((b) =>
        text.includes(
          b.text
            .replace(/\s+/g, ' ')
            .replace(/[.\s]+$/, '')
            .toLowerCase(),
        ),
      )
      .slice(0, 2),
  };
  if (headlineProblem(next, facts)) next.headline = facts.title;
  if (
    !next.experience_from.some((id) =>
      facts.roles.some((r) => r.id === id && r.start),
    )
  )
    next.experience_from = facts.roles.slice(0, 1).map((r) => r.id);
  // only the sentence at fault goes; their own summary when that is not enough
  const wrong = (summary: string) => {
    const d2 = { ...next, summary };
    return (
      summaryProblems(d2, facts, post).some(
        (p) => !p.minor && p.code !== 'YEARS',
      ) ||
      checkDraft(d2, facts, post).some(
        (p) => p.code === 'SKILL_FALSE' || p.code === 'PLACEHOLDER',
      )
    );
  };
  next.summary = keepSentences(next.summary, facts, (s) => !wrong(s));
  if (
    wrong(next.summary) ||
    summaryProblems(next, facts, post).some((p) => p.code === 'YEARS')
  )
    next.summary = ownSummary(facts);
  return next;
}

const keepSentences = (
  summary: string,
  facts: Facts,
  ok: (s: string) => boolean,
) => {
  const all = summary.split(/(?<=[.!?])\s+(?=\p{Lu})/u);
  const kept = all.filter((s, i) => i > 0 && ok(s));
  // the first one says who they are and for how long, so it is replaced, never just dropped
  return [ok(all[0]) ? all[0] : ownLine(facts), ...kept]
    .filter(Boolean)
    .join(' ');
};

/**
 * Two slips code puts right before the checks: the years written out become {EXPERIENCE} (they are code's to write), and
 * a bridge listed but never written comes off the list (what the text says is checked either way).
 */
export function settle(draft: Draft, facts: Facts): Draft {
  const plain = (s: string) =>
    s
      .replace(/\s+/g, ' ')
      .replace(/[.\s]+$/, '')
      .toLowerCase();
  const text = plain(
    [
      draft.summary,
      ...draftUnits(draft).flatMap((u) => u.bullets.map((b) => b.text)),
    ].join('\n'),
  );
  const d = {
    ...draft,
    bridges: draft.bridges.filter((b) => text.includes(plain(b.text))),
  };
  if (d.summary.includes('{EXPERIENCE}') || !facts.roles.some((r) => r.start))
    return d;
  const forms = [
    /\bexperience since (?:\w+ )?\d{4}/i,
    /(?:\b(?:over|more than|nearly|almost|about) )?(?:\d+\s*\+?|\b(?:two|three|four|five|six|seven|eight|nine|ten)) years?['’]? (?:of )?(?:[\w-]+ ){0,3}?experience\b/i,
    /(?<=\bwith )(?:[\w&-]+ ){0,4}?experience\b/i,
  ];
  const form = forms.find((f) => f.test(d.summary));
  return form ? { ...d, summary: d.summary.replace(form, '{EXPERIENCE}') } : d;
}

/** What the review still objects to after a rewrite, taken out: that skill, that line, that sentence, that headline. */
export function withdraw(
  d: Draft,
  quotes: string[],
  facts: Facts,
  years: string | null,
): Draft {
  const key = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const hit = (text: string) =>
    quotes.some((q) => key(q) && ` ${key(text)} `.includes(` ${key(q)} `));
  const part = (units: Draft['roles'], own: Unit[]) =>
    units.map((u) => ({
      ...u,
      bullets: u.bullets.flatMap((b) =>
        hit(b.text)
          ? (own.find((x) => x.id === u.id)?.bullets ?? [])
              .filter((x) => b.from.includes(x.id))
              .map((x) => ({ from: [x.id], text: x.text }))
          : [b],
      ),
    }));
  return {
    ...d,
    headline: hit(d.headline) ? facts.title : d.headline,
    summary: keepSentences(
      d.summary,
      facts,
      (s) => !hit(s.replaceAll('{EXPERIENCE}', years ?? '')),
    ),
    skill_groups: d.skill_groups
      .map((g) => ({
        ...g,
        // a skill of their own stays, whatever the review thinks of it
        skills: g.skills.filter(
          (s) =>
            !quotes.some((q) => key(q) === key(s.name)) ||
            facts.skills.some((x) => sameSkill(x, s.name)),
        ),
      }))
      .filter((g) => g.skills.length),
    roles: part(d.roles, facts.roles),
    projects: part(d.projects, facts.projects),
  };
}
const ownLine = (facts: Facts) =>
  facts.title && facts.roles.some((r) => r.start)
    ? `${facts.title} with {EXPERIENCE}.`
    : facts.title;
/** Their saved summary; with none, one plain line from their title and dates. */
export const ownSummary = (facts: Facts) =>
  facts.summary.trim() || ownLine(facts);
