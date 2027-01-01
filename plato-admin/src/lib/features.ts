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
  // closed on 1 Jan 2027: only older costs
  'Career (closed)': {
    'career.chat': 'Career chat',
    'career.research': 'Career research',
    'career.research.search': 'Career research: web search',
    'career.voice': 'Voice interview',
    'career.voice.score': 'Voice interview: scoring',
    'interview.plan': 'Interview: planning',
    'interview.followup': 'Interview: follow-up question',
    'interview.score': 'Interview: scoring',
    'interview.coach': 'Interview: coaching',
    'quiz.understand': 'Quiz: reading the topic',
    'quiz.plan': 'Quiz: planning',
    'quiz.section': 'Quiz: writing questions',
    'quiz.summary': 'Quiz: summary',
    'assessments.report': 'Assessment report',
  },
  Retired: {
    'chat.onboarding': 'Old onboarding chat',
    'extension.orchestrator': 'Older engine: planning',
    'extension.page_decide': 'Older engine: page steps',
    'discovery.fantastic': 'Old live Fantastic search',
  },
};
const CAREER = /^(career|interview|quiz|assessments)\./;

const LABEL = new Map(Object.values(MODULES).flatMap((m) => Object.entries(m)));
const MODULE = new Map(Object.entries(MODULES).flatMap(([name, m]) => Object.keys(m).map((f) => [f, name] as const)));

export const featureLabel = (f: string) => LABEL.get(f) ?? f;
export const moduleOf = (f: string) => MODULE.get(f) ?? (CAREER.test(f) ? 'Career (closed)' : 'Other');

// Feature rows kept in the history but never listed: Apify was removed (owner, Dec 2026); its old
// rows stay in the data and in the totals, only the "By feature" lists leave them out.
const HIDDEN = new Set(['discovery.apify']);

export const shownFeatures = <T extends { feature: string }>(rows: T[]) => rows.filter((r) => !HIDDEN.has(r.feature));

/** The template CV engine's steps show only once it has run (RESUME_ENGINE=template). */
export const usedEngines = <T extends { feature: string; n: number }>(rows: T[]) => rows.filter((r) => r.n || !r.feature.startsWith('cv_template.'));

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
