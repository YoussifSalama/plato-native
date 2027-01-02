import { inSource } from '../cv-template/cv-template';
import type { Facts, Project, Role } from './facts';
import { experiencePhrase, factsText, monthsIn } from './facts';
import type { Draft, Post } from './prompts';
import {
  allowedForms,
  compactKey,
  numbersIn,
  numbersSaid,
  plainSkill,
  sameSkill,
  withDetails,
} from './words';

// The build guide's code checks (its section 8). Each problem goes back to the writer in words it can act on.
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
  /arabic|english|french|german|spanish|react|next\.?js|node|nest|express|angular|vue|\bgit\b|github|docker|rest|graphql|\bapis?\b|oop|object-oriented|aws|azure|gcp|laravel|django|spring|flutter|tailwind/i;
// said of anything made or done: repeated, they tell nothing. Led, Managed or Closed may repeat when they are the true word
const PLAIN_VERB =
  /^(built|delivered|developed|created|implemented|designed|worked|made|provided|supported)$/;
const LIST_VERB =
  /^(covered|worked (?:across|on)|included|spanned|comprised|handled the following)\b/i;
const RAISED_VERB =
  /^(directed|headed|oversaw|spearheaded|orchestrated|championed|pioneered)\b/i;
const TWO_LINES = 190; // characters, at the normal text size
const isList = (t: string) => t.split(',').length > 4;
// a list that may not be cut gets what two lines hold at the narrower margins
const tooLong = (t: string) => t.length > (isList(t) ? 215 : TWO_LINES);
const AI_WORK =
  /\b(ai|artificial intelligence|machine learning|ml|deep learning|llms?|nlp|generative)\b|ذكاء اصطناعي|الذكاء الاصطناعي/i;
const AI_TOOL =
  /\b(open ?ai|chat ?gpt|gpt|claude|anthropic|gemini|llama|mistral|deepseek|lang(chain|graph)|llamaindex|hugging ?face|tensorflow|pytorch|keras|scikit-learn|elevenlabs|whisper|midjourney|copilot|vertex ai|bedrock|rag|llms?|stable diffusion)\b/i;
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
/** Their tools that the post calls preferred in its own text: "Proficient in React (preferably Next.js)". */
export function preferredIn(
  description: string,
  post: Post,
  facts: Facts,
): string[] {
  const near = [
    ...description.matchAll(/[^\n]{0,60}\bprefer(?:ably|red)\b[^\n]{0,60}/gi),
  ].map((m) => m[0]);
  const names = [
    ...fit(post, facts).held.map((s) => s.name),
    ...facts.skills.map((s) => s.replace(/\s*\(.*\)\s*$/, '')),
  ].filter((n) => /\p{Lu}/u.test(n) && near.some((l) => inSource(l, n)));
  return names
    .filter((n, i) => names.findIndex((x) => sameSkill(x, n)) === i)
    .slice(0, 3);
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
  [
    facts.title,
    ...facts.roles.flatMap((r) => r.titles.map((t) => t.title)),
  ].filter(Boolean);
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

export function checkDraft(
  d: Draft,
  facts: Facts,
  post: Post,
  now = new Date(),
): Problem[] {
  const out: Problem[] = [];
  const add = (code: string, text: string, minor = false) =>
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
          `${u.id} (${'name' in u ? u.name : `${u.titles[0].title}, ${u.company}`}) has no bullets. Keep its work: ${u.bullets.map((b) => b.id).join(', ')}.`,
        );
      continue;
    }
    for (const b of mine) {
      const p = bulletProblem(b, u, facts, post);
      if (p) out.push(p);
    }
    const long = mine.filter((b) => tooLong(b.text));
    if (long.length)
      add(
        'BULLET_LONG',
        `Longer than 2 lines: ${long.map((b) => `"${b.text.slice(0, 60)}..." (${b.text.length} characters)`).join('; ')}. Write each in at most ${TWO_LINES} characters: cut extra words, never a fact or who it is about. If it is still longer, split it into 2 full bullets, each with its own work and result, the second starting with a verb that job does not use yet.`,
        true,
      );
    // one original bullet cut in two: the second half is work of its own, not the list that belonged to the first
    const hollow = mine.filter((b, i) =>
      mine
        .slice(0, i)
        .some(
          (a) =>
            a.from.some((id) => b.from.includes(id)) &&
            (LIST_VERB.test(b.text) ||
              isList(b.text) ||
              a.text
                .toLowerCase()
                .includes(
                  b.text.toLowerCase().split(/\s+/).slice(0, 3).join(' '),
                )),
        ),
    );
    if (hollow.length)
      add(
        'SPLIT_WEAK',
        `These only list or repeat what the bullet before them says: ${hollow.map((b) => `"${b.text.slice(0, 60)}..."`).join('; ')}. Join each with that bullet again, keep every item of the list, and make it fit in ${TWO_LINES} characters (215 with a long list) with shorter wording, such as "NestJS/PostgreSQL backend".`,
        true,
      );
    const verbs = mine.map((b) => b.text.split(/\s+/)[0].toLowerCase());
    const again = [
      ...new Set(
        verbs.filter((v, i) => PLAIN_VERB.test(v) && verbs.indexOf(v) < i),
      ),
    ];
    if (again.length)
      add(
        'VERB_TWICE',
        `In ${u.id} several bullets start with "${again.join('", "')}". Keep the first of each and change only the verb of the others: ${mine
          .filter(
            (_, i) => again.includes(verbs[i]) && verbs.indexOf(verbs[i]) < i,
          )
          .map((b) => `"${b.text.slice(0, 50)}..."`)
          .join(
            '; ',
          )}. Use verbs that are just as true, never one that says more than the original.`,
        true,
      );
    for (const b of mine) {
      const verb = RAISED_VERB.exec(b.text)?.[0].toLowerCase();
      const from = u.bullets
        .filter((x) => b.from.includes(x.id))
        .map((x) => x.text.toLowerCase());
      if (verb && !from.some((t) => t.includes(verb.slice(0, 5))))
        add(
          'VERB_RAISED',
          `"${b.text.slice(0, 60)}..." says "${verb}", which the original does not. Use the original's own verb, such as Led, even if another bullet starts with it.`,
        );
    }
    for (const x of u.bullets.filter((y) => /\b(?:led|lead)\b/i.test(y.text))) {
      const from = mine.filter((b) => b.from.includes(x.id));
      if (
        from.length &&
        !from.some((b) => /\b(?:led|lead|leads|leading)\b/i.test(b.text))
      )
        add(
          'LED_LOST',
          `${x.id} says they led this work, and the draft says they did it all: "${from[0].text.slice(0, 80)}...". Say led, as the original does.`,
        );
    }
    // "Client projects: Set up CI/CD": under which work it was. The job's first heading is its main product, named once.
    const under = (t: string) =>
      /^([^:.]{3,120}?)\s*(?:\([^)]*\))?\s*:\s/.exec(t)?.[1];
    const main = under(u.bullets[0]?.text ?? '');
    // "Wasel Fleet, a live logistics marketplace: ...": what the product is, said once in the job
    for (const heading of new Set(u.bullets.map((b) => under(b.text)))) {
      const what = /,\s*((?:an?|the)\s.+)$/i.exec(heading ?? '')?.[1];
      const words = what?.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
      const told = mine.map((b) => b.text.toLowerCase()).join('\n');
      // "a live logistics marketplace" is not "a live marketplace": the last two words are what it is
      if (
        words.filter((w) => told.includes(w)).length < words.length / 2 ||
        words.slice(-2).some((w) => !told.includes(w))
      )
        add(
          'PRODUCT_LOST',
          `${u.id} no longer says what ${heading!.split(',')[0]} is: "${what}". Say it in the first bullet about it.`,
        );
    }
    for (const b of mine)
      for (const x of u.bullets.filter((y) => b.from.includes(y.id))) {
        const heading = under(x.text);
        if (
          !heading ||
          heading === main ||
          u.bullets.filter((y) => under(y.text) === heading).length < 2
        )
          continue;
        const key = heading.split(/\s+/)[0].toLowerCase().slice(0, 6);
        if (!b.text.toLowerCase().includes(key))
          add(
            'CONTEXT_LOST',
            `"${b.text.slice(0, 70)}..." does not say it was for "${heading}". Add it in a few words, such as "for client projects".`,
            true,
          );
      }
    const text = mine.map((b) => b.text).join('\n');
    const said = new Set(numbersSaid(text));
    const used = new Set(mine.flatMap((b) => b.from));
    for (const b of u.bullets)
      // "over 80% of graduates": a share says of whom or of what
      for (const [whole, share, who] of b.text.matchAll(
        /(\d+%)\s+of\s+(?:the\s+|its\s+|their\s+|all\s+)?(\p{L}{4,})/giu,
      ))
        if (
          text.includes(share) &&
          !text.toLowerCase().includes(who.toLowerCase().slice(0, 6))
        )
          add(
            'SHARE_OF',
            `${b.id} says "${whole}", but the draft only says ${share}. Say of whom or of what.`,
          );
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

  // ---- a main tool of the job is shown in work, not only listed ----
  for (const k of held.filter((x) => x.must && /\p{Lu}/u.test(x.name))) {
    const says = (t: string) =>
      [k.name, ...k.aliases].some((n) => inSource(t, n));
    if (all.some((u) => u.bullets.some((b) => says(b.text)))) continue;
    const where = unitsOf(facts).find(
      (u) =>
        u.bullets.length &&
        says([...u.tools, ...u.bullets.map((b) => b.text)].join('\n')),
    );
    if (where)
      add(
        'TOOL_UNUSED',
        `The job asks for ${k.name} and ${where.id} used it, but no bullet says so. Name it in the first bullet of ${where.id}.`,
      );
  }

  // ---- skills ----
  const skills = skillsOf(d);
  for (const s of held)
    if (
      !skills.some((x) =>
        [s.name, ...s.aliases].some(
          // "Agile Scrum" shows Agile
          (n) => sameSkill(x.name, n) || inSource(x.name, n),
        ),
      ) &&
      !inCertOrLanguage(facts, s.name)
    )
      add(
        'KEYWORD_LOST',
        `The job asks for ${s.name} and they have it, but it is not in SKILLS. Add it, spelled "${s.name}".`,
      );
  const lost = facts.skills.filter(
    (s) =>
      !skills.some((x) =>
        [s, plainSkill(s)].some((n) => sameSkill(x.name, n)),
      ) &&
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
    // the post's own spelling of a skill they have is theirs: KEYWORD_LOST asks for exactly that
    if (
      written(facts, src, s.name) ||
      held.some((h) => [h.name, ...h.aliases].some((n) => sameSkill(n, s.name)))
    )
      continue;
    const asked = post.skills.some((x) =>
      [x.name, ...x.aliases].some((n) => sameSkill(n, s.name)),
    );
    if (s.level === 'written')
      add(
        'SKILL_FALSE',
        `"${s.name}" is marked written but is not in FACTS. ${asked ? 'Mark it included or shown with the id that proves it, or remove it.' : 'This job does not ask for it: remove it.'}`,
      );
    else if (!s.from.some((i) => ids.has(i)))
      add(
        'SKILL_NO_PROOF',
        `"${s.name}" gives no id that proves it. Give one or remove it.`,
      );
    else if (!asked)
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
  const big = withDetails(
    groups.map((g) => ({ name: g.name, skills: g.skills.map((s) => s.name) })),
    facts.skills,
  ).filter((g) => g.skills.length > 10);
  if (big.length)
    add(
      'SKILL_GROUPS_BIG',
      `${big.map((g) => `"${g.name}" has ${g.skills.length} skills`).join('; ')}. Keep about 10 in a group: split it, such as into Backend and Frontend.`,
      true,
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
  const low = yearsLow(d, facts, post, now);
  if (low) out.push(low);
  const mixed = titleMixed(d, facts);
  if (mixed) out.push(mixed);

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
  [
    ...facts.certifications,
    ...facts.languages.map((l) => l.name),
    // a degree has its own section
    ...facts.education.map((e) => e.degree),
  ].some((c) => inSource(c, name)) || /\bdegree\b/i.test(name);

const hasDate = (r: Role) => r.titles.some((t) => t.start);

/** A job the writer left out of the count made it a year shorter: asked about once, by name. Another career's years stay out. */
function yearsLow(
  d: Draft,
  facts: Facts,
  post: Post,
  now: Date,
): Problem | null {
  const used = facts.roles.filter((r) => d.experience_from.includes(r.id));
  const left = facts.roles.filter((r) => !used.includes(r) && hasDate(r));
  if (d.mode === 'change' || !used.some(hasDate) || !left.length) return null;
  const years = (roles: Role[]) => Math.floor(monthsIn(roles, now) / 12);
  if (years(facts.roles) <= years(used)) return null;
  const asks =
    post.min_years && years(used) < post.min_years
      ? ` The job asks for ${post.min_years}.`
      : '';
  return {
    code: 'YEARS_LOW',
    text: `The summary will say "${experiencePhrase(used, now, false, post.min_years)}"; with every job it is "${experiencePhrase(facts.roles, now, false, post.min_years)}".${asks} Left out of experience_from: ${left.map((r) => `${r.id} (${r.titles[0].title}, ${r.company})`).join('; ')}. Add the ones that are work in this field, internships and teaching included, and word the field so it is true for all of them, such as "across development, internships and teaching". Leave out only work of another field.`,
    minor: true,
  };
}

/** "Backend Developer" on top and "Full Stack Developer with ..." under it: one person, one title. */
function titleMixed(d: Draft, facts: Facts): Problem | null {
  const plain = (t: string) =>
    compactKey(t.replace(/\([^)]*\)/g, ' ').replace(LEVEL, ' '));
  const top = plain(d.headline.split('|')[0]);
  const opening = plain(d.summary.split('{EXPERIENCE}')[0]);
  const other = heldTitle(facts)
    .filter((t) => plain(t) && opening.startsWith(plain(t)))
    .sort((a, b) => b.length - a.length)[0];
  if (!other || !top || opening.startsWith(top)) return null;
  return {
    code: 'TITLE_MIXED',
    text: `The headline says "${d.headline}" but the summary opens with "${other}". Use the same title in both, without anything in brackets in the summary.`,
  };
}

function summaryProblems(d: Draft, facts: Facts, post: Post): Problem[] {
  const out: Problem[] = [];
  const s = d.summary;
  const dated = facts.roles.some(hasDate);
  // "35% in 2 years" is a result of theirs when a bullet says it; any other number of years is the model's own count
  const theirs = unitsOf(facts)
    .flatMap((u) => u.bullets.map((b) => b.text))
    .filter((b) => YEARS.test(b))
    .flatMap(numbersSaid);
  const counted = s.match(new RegExp(YEARS.source, 'gi')) ?? [];
  if (counted.some((y) => !numbersSaid(y).some((n) => theirs.includes(n))))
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
      facts.roles.some((r) => r.id === id && hasDate(r)),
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
  // what they say a product is: "Nile, a live grocery marketplace: ..." in a bullet, "Nile, an AI hiring platform" in their own summary
  const products = [
    ...facts.roles.flatMap((r) =>
      r.bullets.flatMap((b) => {
        const m = /^([^:,.]{2,40}),\s*((?:an?|the)\s[^:(]+):/i.exec(b.text);
        return m ? [[m[1], m[2]]] : [];
      }),
    ),
    ...[
      ...facts.summary.matchAll(
        /(\p{Lu}[\p{L}\p{N}&'’-]*(?: \p{Lu}[\p{L}\p{N}&'’-]*)*), (an? [^,.;]+?)(?= (?:with|using|integrating|that|for)\b|[,.;])/gu,
      ),
    ].map((m) => {
      // "Runs Nile, an AI ...": the first word of a sentence is no part of the name
      let name = m[1];
      while (!s.includes(name) && name.includes(' '))
        name = name.slice(name.indexOf(' ') + 1);
      return [name, m[2]];
    }),
  ];
  const plain = products.filter(([name, what], i) => {
    const words = what.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
    return (
      words.length > 0 &&
      products.findIndex((p) => p[0] === name) === i &&
      s.includes(name) &&
      !s
        .slice(s.indexOf(name), s.indexOf(name) + name.length + 80)
        .toLowerCase()
        .includes(words[words.length - 1])
    );
  });
  if (plain.length)
    out.push({
      code: 'SUMMARY_PRODUCT',
      text: `The summary does not say what these are: ${plain.map(([name, what]) => `${name} ("${what.trim()}")`).join('; ')}. Add it in 2 to 5 words right after each name.`,
    });
  const unsaid = (post.preferred ?? []).filter((n) => !inSource(s, n));
  if (unsaid.length)
    out.push({
      code: 'SUMMARY_PREFERRED',
      text: `The job prefers ${unsaid.join(', ')} and they have it, but the summary does not name it. Add it to the tools there.`,
      minor: true,
    });
  const aiTools = [
    ...new Set(
      [...facts.skills, ...unitsOf(facts).flatMap((u) => u.tools)].filter((x) =>
        AI_TOOL.test(x),
      ),
    ),
  ];
  const asksAi = [
    post.title,
    ...post.core_needs,
    ...post.skills.map((x) => x.name),
  ].some((x) => AI_WORK.test(x));
  const namedAi = new Set(
    (s.match(new RegExp(AI_TOOL.source, 'gi')) ?? []).map((x: string) =>
      compactKey(x),
    ),
  );
  if (asksAi && namedAi.size < Math.min(2, aiTools.length))
    out.push({
      code: 'SUMMARY_AI',
      text: `The job asks for AI work. Name their main AI tools in the summary, two when they have two: ${aiTools.slice(0, 4).join(', ')}.`,
      minor: true,
    });
  // the general topic is not enough: one of the post's must-haves they have is named as the real tool
  const tools = fit(post, facts).held.filter(
    (x) => x.must && /\p{Lu}/u.test(x.name),
  );
  if (
    tools.length &&
    !tools.some((x) => [x.name, ...x.aliases].some((n) => inSource(s, n)))
  )
    out.push({
      code: 'SUMMARY_TOOLS',
      text: `The summary names none of what the job requires and they have: ${tools
        .slice(0, 5)
        .map((x) => x.name)
        .join(', ')}. Name the real tools.`,
      minor: true,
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
