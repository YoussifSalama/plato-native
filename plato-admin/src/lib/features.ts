// What each usage feature (usage_events.feature) is, in plain words, and which part of Plato spends it.
// A feature missing here still shows, under its raw name in "Other".
const MODULES: Record<string, Record<string, string>> = {
  'Job search': {
    'discovery.titles': 'Planning job titles',
    'discovery.sentence': 'Reading a search sentence',
    'discovery.fit': 'Fit check',
    'discovery.country': 'Country check',
    'discovery.rerank': 'Re-rank with "why it fits"',
    'semantic.query': 'Search meaning (embedding)',
  },
  'Apply: extension': {
    'extension.v3.turn': 'Claude form steps',
    'extension.v3.cv': 'Reading the CV to apply',
    'extension.answer-check': 'Checking the answers',
    'semantic.answers': 'Finding saved answers',
    'semantic.bank': 'Finding questions in the bank',
  },
  'Apply: server': {
    'apply.answers': 'Writing the answers',
    'apply.doctor': 'Fixing a stuck form',
  },
  'Tailored CV': {
    'resume_v2.posting_terms': 'Reading the job posting',
    'resume_v2.jd_review': 'Reviewing the job',
    'resume_v2.cv_rephrase': 'Rewriting the CV lines',
    'cv_template.read_post': 'Template CV: reading the job',
    'cv_template.write': 'Template CV: writing',
    'template2.read_post': 'Template 2 CV: reading the job',
    'template2.write': 'Template 2 CV: writing',
    'template2.review': 'Template 2 CV: checking the claims',
    'template2.compare': 'Template 2 CV: comparing with the original',
    'resume.analyze': 'CV editor: reading the job',
    'resume.write': 'CV editor: "Suggest"',
  },
  'Cover letter': { 'resume_v2.cover_letter': 'Cover letter' },
  'Sign-up and guests': {
    'onboarding.extract': 'Reading the CV',
    'onboarding.preferences': 'Setting preferences',
    'guest.preferences': 'Guest preferences',
  },
  'Plato AI chat': { 'chat.orchestrator': 'Plato AI chat' },
  'Job index (background)': {
    'discovery.ingest': 'Fantastic Jobs plan',
    'semantic.jobs': 'Job meaning (embedding)',
    'semantic.occupations': 'Occupation meaning (embedding)',
    'occupation.pick': 'Choosing the occupation',
    'occupation.plain': 'Reading a job title',
  },
  Retired: {
    'chat.onboarding': 'Old onboarding chat',
    'extension.orchestrator': 'Older engine: planning',
    'extension.page_decide': 'Older engine: page steps',
    'discovery.fantastic': 'Old live Fantastic search',
  },
};

const LABEL = new Map(Object.values(MODULES).flatMap((m) => Object.entries(m)));
const MODULE = new Map(Object.entries(MODULES).flatMap(([name, m]) => Object.keys(m).map((f) => [f, name] as const)));

export const featureLabel = (f: string) => LABEL.get(f) ?? f;
export const moduleOf = (f: string) => MODULE.get(f) ?? 'Other';

// Feature rows kept in the history but never listed or counted: Apify was removed (Dec 2026) and Career is
// closed (Jan 2027). The server leaves them out too (HIDDEN_FEATURES, usage-stats.ts).
const HIDDEN = /^(discovery\.apify$|career\.|interview\.|quiz\.|assessments\.)/;

export const shownFeatures = <T extends { feature: string }>(rows: T[]) => rows.filter((r) => !HIDDEN.test(r.feature));

/** The template CV engines' steps show only once one has run (RESUME_ENGINE). */
export const usedEngines = <T extends { feature: string; n: number }>(rows: T[]) => rows.filter((r) => r.n || !/^(cv_template|template2)\./.test(r.feature));

/** The same money by part of Plato, biggest first. `fantastic`: the plan's share, which has no feature row. */
export function byModule(rows: { feature: string; costUsd: number; events: number }[], fantastic?: { costUsd: number; events: number }) {
  const out = new Map<string, { module: string; costUsd: number; events: number }>();
  const all = shownFeatures(rows);
  if (fantastic && !all.some((r) => r.feature === 'discovery.ingest')) all.push({ feature: 'discovery.ingest', ...fantastic });
  for (const r of all) {
    const module = moduleOf(r.feature);
    const m = out.get(module) ?? { module, costUsd: 0, events: 0 };
    m.costUsd += r.costUsd;
    m.events += r.events;
    out.set(module, m);
  }
  return [...out.values()].sort((a, b) => b.costUsd - a.costUsd);
}
