import { matchPath } from 'react-router';

/**
 * The page tour behind the top bar's "Guide" button: one tour per admin page, in plain English for
 * the business owner. Each step spotlights the element marked `data-guide="<target>"` on that page
 * (a `guide` prop on Stat, Section, DataTable, Tabs...). A step whose element is not on screen
 * (no rows yet, a super-admin-only button) is skipped. Keyed by route pattern; the first match wins,
 * so a fixed path (/usage/searches) comes before a parameter (/users/:id). Edit the text freely.
 */
export type TourStep = { target: string; title: string; text: string };
export type Tour = { title: string; intro: string; steps: TourStep[] };

// Said the same way on every money page.
const SOURCES =
  'AI costs (OpenAI, Claude) are worked out from the words sent and received, and checked against their bills on the AI bills page. “Measured” means the number comes from things that really happened (with how many); “from the price table” means it is worked out from the agreed price because the bill is not available (runs before 31 Oct).';

const RANGE: TourStep = {
  target: 'date-range',
  title: 'Date range',
  text: 'Pick the days to look at. Every number on this page follows it.',
};

const EXPORT: TourStep = {
  target: 'export',
  title: 'Export',
  text: 'Downloads every row that matches the current filters as a spreadsheet (CSV).',
};

const USAGE_TABS: TourStep = {
  target: 'usage-tabs',
  title: 'Tabs',
  text: 'Overview is the whole picture. Anthropic, OpenAI and Fantastic Jobs show one provider each. Searches lists every job search and its cost.',
};

export const TOURS: { pattern: string; tour: Tour }[] = [
  {
    pattern: '/',
    tour: {
      title: 'Dashboard',
      intro: 'Plato at a glance for the days you pick: who signed up, who is using it, and what it cost us.',
      steps: [
        RANGE,
        {
          target: 'attention',
          title: 'Needs your attention',
          text: 'Things you may need to act on, like a burst of server errors or people running out of tokens. Click one to open the page with the details.',
        },
        {
          target: 'stats-people',
          title: 'People and money',
          text: 'Signups: new accounts. Active users: anyone who did something in the range. Each tile shows the change against the same number of days just before. Click a tile to open its page.',
        },
        {
          target: 'our-cost',
          title: 'Our cost',
          text: `What Plato paid in the range (AI), and below it what a month would cost at this pace. ${SOURCES}`,
        },
        {
          target: 'revenue',
          title: 'Paid plans (list price)',
          text: 'The list price of the paid plans accounts are on, per month, including plans an admin set by hand. It is not money received: top-ups and refunds are not in it.',
        },
        {
          target: 'stats-search',
          title: 'Searches',
          text: 'How many job searches ran, what one cost us on average, and how long it took. Cost / active user is what one active person cost us.',
        },
        {
          target: 'stats-apply',
          title: 'Applications and problems',
          text: 'Applications the extension made and how many failed. Server errors are our bugs to fix. Ran out of tokens counts paid actions refused because the balance was too low.',
        },
        {
          target: 'every-day',
          title: 'Every day',
          text: 'A day-by-day chart. Switch the metric with the small tabs on the right.',
        },
        {
          target: 'funnel',
          title: 'Signup funnel',
          text: 'Of the people who signed up, how many reached each next step: confirmed email, uploaded a CV, first search, and so on.',
        },
        {
          target: 'costliest',
          title: 'Costliest seekers',
          text: 'The people who cost us most. “Loss” means their last 30 days cost more than their plan pays a month.',
        },
        {
          target: 'retention',
          title: 'Do they come back?',
          text: 'People who signed up in a given week, and how many came back in the weeks after.',
        },
      ],
    },
  },
  {
    pattern: '/usage',
    tour: {
      title: 'Usage & cost',
      intro: 'What we spent and on what: per provider, per feature and per day.',
      steps: [
        RANGE,
        USAGE_TABS,
        {
          target: 'usage-stats',
          title: 'Totals',
          text: 'Total cost, how many billable calls (events), the average per day, and which provider took the most.',
        },
        {
          target: 'cost-per-day',
          title: 'Cost per day',
          text: 'Each day’s cost, coloured by provider. A sudden jump shows here first.',
        },
        {
          target: 'by-provider',
          title: 'By provider',
          text: `The cost split between Anthropic, OpenAI and other providers. ${SOURCES}`,
        },
        {
          target: 'by-feature',
          title: 'By feature',
          text: 'The same money split by each step it paid for.',
        },
        { target: 'by-module', title: 'By part of Plato', text: 'The same money by part: job search, applying, tailored CV, cover letter and so on.' },
      ],
    },
  },
  {
    pattern: '/usage/searches',
    tour: {
      title: 'Searches',
      intro: 'Every job search: what it cost us and how many jobs it found.',
      steps: [
        RANGE,
        USAGE_TABS,
        {
          target: 'search-stats',
          title: 'Search numbers',
          text: 'How many searches and by how many people, the average time, the tokens the seeker paid, and how many jobs we kept per search.',
        },
        {
          target: 'avg-search-cost',
          title: 'Average cost per search',
          text: 'What one search cost us. Median is the middle search; p90 means 9 in 10 searches cost less than that.',
        },
        {
          target: 'cost-per-kept-job',
          title: 'Cost per kept job',
          text: 'Our cost divided by the jobs kept for seekers: what one useful job cost us.',
        },
        {
          target: 'search-status',
          title: 'Status filter',
          text: 'Show all searches, or only finished, failed or running ones.',
        },
        EXPORT,
        {
          target: 'search-row',
          title: 'One search',
          text: `Who ran it, when, its status, its cost and the jobs it found. ${SOURCES}`,
        },
      ],
    },
  },
  {
    pattern: '/usage/:provider',
    tour: {
      title: 'One provider',
      intro: 'Everything we paid one provider: Anthropic (Claude, who fills the application forms in the extension), OpenAI (search AI and resumes), Fantastic Jobs (the jobs we pull; its plan is a fixed monthly price, so the daily figure is the value of the jobs pulled, not an extra bill) or Other.',
      steps: [
        RANGE,
        USAGE_TABS,
        {
          target: 'provider-stats',
          title: 'Totals',
          text: 'What we paid this provider, how many calls, and the average per call.',
        },
        {
          target: 'provider-tokens',
          title: 'Tokens',
          text: 'How many words (tokens) the AI read and wrote.',
        },
        { target: 'cost-per-day', title: 'Cost per day', text: 'This provider’s cost, day by day.' },
        {
          target: 'by-model',
          title: 'By model',
          text: `Per AI model. ${SOURCES}`,
        },
        { target: 'by-feature', title: 'By feature', text: 'What the money was for.' },
        { target: 'top-users', title: 'Top users', text: 'The people who used this provider most.' },
      ],
    },
  },
  {
    pattern: '/plans',
    tour: {
      title: 'Plans',
      intro: 'The plans seekers subscribe to, the one-off token packs, and a calculator that shows the margin.',
      steps: [
        RANGE,
        {
          target: 'new-plan',
          title: 'New plan',
          text: 'Creates a plan or a top-up. The form has a live calculator: type a price and a token amount and it shows what we earn if the person uses all their tokens, an average amount, or as much as our heaviest users, from real usage in the chosen range. The fixed monthly cost comes from the System cost page, and it shows how many subscribers cover it.',
        },
        {
          target: 'plans-table',
          title: 'Plans',
          text: 'Every plan with its price and tokens. The Free plan cannot have a price or be switched off, but you can change its tokens.',
        },
        {
          target: 'plan-periods',
          title: 'Monthly, 3 months, yearly',
          text: 'One tab for each way to pay. A plan is sold for 3 months or a year only when it has a price there; the website and the seeker’s Plans page show that choice by themselves. Tokens always come month by month.',
        },
        {
          target: 'plan-cost',
          title: 'Cost if fully used',
          text: 'What the plan costs us if someone uses every token (1,000 tokens = $1 of our cost).',
        },
        {
          target: 'plan-edit',
          title: 'Edit',
          text: 'Change a plan’s name, tokens or its price for each period, with the calculator. Deactivate stops selling it; people already on it keep it.',
        },
        {
          target: 'topups-table',
          title: 'Top-ups',
          text: 'One-off token packs. Their tokens do not expire at the end of the month.',
        },
      ],
    },
  },
  {
    pattern: '/fantastic',
    tour: {
      title: 'Fantastic Jobs',
      intro: 'Fantastic Jobs is where Plato\'s jobs come from: company career sites and LinkedIn, for Egypt, Saudi Arabia and the UAE. We pay one fixed price a month for up to a set number of jobs. This page only reads what we stored; it never calls Fantastic.',
      steps: [
        {
          target: 'fantastic-subscription',
          title: 'Subscription',
          text: 'What the plan costs this month. This is the bill; nothing below is added to it.',
        },
        {
          target: 'fantastic-stats',
          title: 'Budget',
          text: 'Jobs we can still pull this billing cycle (the cap minus a safety margin we keep back), and how many we pulled so far.',
        },
        {
          target: 'fantastic-value',
          title: 'Value of jobs pulled',
          text: 'The jobs pulled since the cycle began, priced at the plan\'s price per job. It shows how much of the plan was used, not an extra cost.',
        },
        {
          target: 'fantastic-counter',
          title: 'Their counter',
          text: 'Fantastic\'s own count of jobs and requests left, from their last answer. If it differs a lot from ours, tell the developer.',
        },
        {
          target: 'fantastic-cycle',
          title: 'Cycle and engine',
          text: 'The billing cycle\'s dates, and whether pulls run every night, only by hand, or not at all.',
        },
        {
          target: 'fantastic-per-day',
          title: 'Per day',
          text: 'The value of the jobs pulled each day of this cycle.',
        },
        {
          target: 'fantastic-jobs',
          title: 'Open jobs',
          text: 'Jobs searches can show today, per feed, and jobs that have closed.',
        },
        {
          target: 'fantastic-backfills',
          title: 'Backfills',
          text: 'The one-time pull of older jobs, per country and feed, and where it stands.',
        },
        {
          target: 'fantastic-runs',
          title: 'Last 30 pulls',
          text: 'Each pull: what kind, which country, how it ended, how many jobs were new or updated, and the error if it failed.',
        },
      ],
    },
  },
  {
    pattern: '/costs',
    tour: {
      title: 'System cost',
      intro: 'What each step of a seeker’s journey costs us, in order: sign-up, search, apply, the resume, then the fixed bills. Fantastic Jobs is counted once, as its monthly plan.',
      steps: [
        RANGE,
        {
          target: 'cost-unpriced',
          title: 'Models with no price',
          text: 'Shown only when an AI model is missing from the price table. Its events are recorded with no cost and are not charged, so the totals are missing them until a price is added.',
        },
        {
          target: 'cost-signup',
          title: '1 · Sign-up',
          text: 'What a new account costs us: reading the CV and setting preferences. If one step has no data in the range, the note says which and the cost is the other steps.',
        },
        {
          target: 'cost-search',
          title: '2 · Search',
          text: 'What one search costs: the average, the middle (median), the price 9 in 10 searches stay under, and the most expensive one.',
        },
        { target: 'cost-search-ai', title: 'AI in a search', text: 'The AI part of a search: planning the keywords, reading its meaning and ranking the results.' },
        {
          target: 'cost-apply',
          title: '3 · Apply',
          text: 'What one sent application costs with every part, how many steps Claude takes, and how many steps were replayed for free from a known form. Failed and cancelled attempts are counted inside the cost of the ones that went through.',
        },
        {
          target: 'cost-apply-full',
          title: 'Every part of an application',
          text: 'Claude’s form steps, reading the CV, checking the answers, the tailored CV and the cover letter: each part’s total, and its share per application sent.',
        },
        { target: 'cost-apply-server', title: 'Apply from the server', text: 'The AI used when Plato sends the application itself, without the extension.' },
        { target: 'cost-resume', title: 'Tailored resume', text: 'What one tailored CV costs, how many were built, and what a cover letter costs.' },
        { target: 'cost-features', title: 'Other AI features', text: 'Chat, guests and embeddings: what each family cost in the range.' },
        {
          target: 'cost-fantastic',
          title: 'Fantastic Jobs',
          text: 'The monthly plan is the cost, counted once; this range carries its share. The value of jobs pulled is inside the plan and never added on top.',
        },
        {
          target: 'cost-settings',
          title: 'Cost settings',
          text: 'Numbers no bill gives us: the Fantastic Jobs plan price and the payment fee. “Default, assumed” means nobody has typed the real number yet. Only the super admin can edit them.',
        },
        {
          target: 'cost-monthly',
          title: '4 · Monthly services',
          text: 'Fixed bills that do not pass through Plato: server, email, domain, storage. With the Fantastic Jobs plan they make the fixed monthly cost the Plans calculator starts from.',
        },
        {
          target: 'monthly-add',
          title: 'Add a service',
          text: 'Super admin only: add, edit or remove a monthly bill by hand.',
        },
      ],
    },
  },
  {
    pattern: '/ai-bills',
    tour: {
      title: 'AI bills',
      intro: 'What OpenAI and Anthropic (Claude) actually billed, next to what we recorded, day by day and model by model, so we know our AI prices are right.',
      steps: [
        RANGE,
        { target: 'bill-provider', title: 'Provider', text: 'Switch between OpenAI and Claude.' },
        {
          target: 'bill-source',
          title: 'Where the bill comes from',
          text: 'With an admin key on the server, the bill is pulled by itself once a day. Without one (Claude today, until the account becomes a team), upload the usage export from their dashboard instead.',
        },
        { target: 'bill-pull', title: 'Pull now', text: 'Super admin only: read the bill again right now.' },
        {
          target: 'bill-upload',
          title: 'Upload export',
          text: 'Super admin only: upload a CSV or JSON usage export from the OpenAI or Anthropic dashboard. You see the numbers before anything is saved.',
        },
        {
          target: 'bill-totals',
          title: 'Billed vs recorded',
          text: 'Billed is what they charged; We recorded is what we counted for the same days.',
        },
        {
          target: 'bill-diff',
          title: 'Difference',
          text: 'Positive means we recorded more than the bill. The OpenAI account may also hold use outside Plato, which makes the bill bigger.',
        },
        {
          target: 'bill-not-yet',
          title: 'Not billed yet',
          text: 'Our cost on days the bill does not have yet (bills arrive about a day late).',
        },
        {
          target: 'bill-rows',
          title: 'By day and model',
          text: 'One row per day and model. Anything more than 2% off is flagged.',
        },
        {
          target: 'bill-col-diff',
          title: 'Difference per row',
          text: 'Red rows are off by more than 2%.',
        },
        {
          target: 'bill-col-tokens',
          title: 'Tokens: ours / the bill’s',
          text: 'Same tokens but different dollars means a wrong price in our table. Different tokens means calls we did not record, or another project on the same account.',
        },
      ],
    },
  },
  {
    pattern: '/credits',
    tour: {
      title: 'Credits',
      intro: 'Every token movement for every seeker: spent, bought, given free, or adjusted by an admin.',
      steps: [
        RANGE,
        {
          target: 'credit-totals',
          title: 'Totals',
          text: 'Granted: tokens given by a plan (including Free). Spent: used on searches, applications and so on. Topped up: bought. Adjusted by admins: added or removed by hand.',
        },
        { target: 'credits-margin', title: 'Cost and charge', text: 'What each feature cost us in the last 30 days, next to the tokens seekers were charged for it. Charged at cost far below our cost means it loses money.' },
        { target: 'ledger', title: 'Every movement', text: 'One row per movement: when, who, what kind, how many tokens, and why.' },
        { target: 'ledger-kind', title: 'Kind', text: 'Show only one kind of movement.' },
        { target: 'ledger-search', title: 'Search', text: 'Find one seeker by email or name.' },
        {
          target: 'ledger-row',
          title: 'One movement',
          text: 'To add or remove tokens for someone, open their page from Users.',
        },
      ],
    },
  },
  {
    pattern: '/payments',
    tour: {
      title: 'Payments',
      intro: 'The money seekers paid through Stripe, who pays every month, and what waits for the team. Refunds and cancellations are made in Stripe and show here by themselves.',
      steps: [
        RANGE,
        { target: 'payments-stats', title: 'At a glance', text: 'Received: what came in, refunds taken off, in the range. Card failing: Stripe could not charge them and tries again. To review: paid, but Plato could not give the tokens by itself.' },
        { target: 'payments-list', title: 'Every payment', text: 'When, who, for which plan or pack, how many tokens they got and how much they paid.' },
        { target: 'payments-status', title: 'Status', text: 'Show only what is paid, refunded, or waiting for your decision (whatever its date).' },
        { target: 'payments-filters', title: 'Filters', text: 'Plans or top-ups only, or one seeker by email or name.' },
      ],
    },
  },
  {
    pattern: '/applications',
    tour: {
      title: 'Applications',
      intro: 'Every application across seekers, sent by the extension or from the server. You see where it stands and why it stopped, never the answers or the files.',
      steps: [
        RANGE,
        { target: 'applications-stats', title: 'At a glance', text: 'How many went through, failed, wait for the seeker, or are being sent now.' },
        { target: 'applications-list', title: 'Every application', text: 'One row each: when, who, which job, who sent it, its status and the reason it stopped.' },
        { target: 'applications-status', title: 'Status', text: 'Show one group only. Failed also shows the reasons, biggest first.' },
        { target: 'applications-filters', title: 'Filters', text: 'Extension or server only, or one seeker by email or name.' },
      ],
    },
  },
  {
    pattern: '/rate-limits',
    tour: {
      title: 'Rate limits',
      intro: 'Plato blocks anyone sending too many requests in a row (protection against attacks and abuse). See who is blocked and unblock them. Super admin only.',
      steps: [
        {
          target: 'limits-table',
          title: 'Active limits',
          text: 'Limiter: what kind of limit (for example sign-in attempts). Key: on whom (an email or an address). Hits: attempts. Resets: when it lifts by itself.',
        },
        { target: 'limit-row', title: 'One limit', text: 'Someone who mistyped their password too many times shows up here.' },
        { target: 'limit-clear', title: 'Clear', text: 'Lifts this limit right now.' },
      ],
    },
  },
  {
    pattern: '/users/:id',
    tour: {
      title: 'One user',
      intro: 'Everything about one seeker: their account, activity, applications and tokens.',
      steps: [
        { target: 'user-block', title: 'Block / Unblock', text: 'Block stops them signing in (it asks for a reason). Unblock lets them back.' },
        { target: 'user-verify', title: 'Verify email', text: 'Confirm their email by hand if the email never reached them. They then get the free tokens.' },
        { target: 'user-logout', title: 'Log out all', text: 'Signs them out on every device.' },
        { target: 'user-clear-limits', title: 'Clear rate limits', text: 'Lifts any block from too many attempts.' },
        { target: 'user-reset', title: 'Reset', text: 'Deletes all their data but keeps the account: they go through onboarding again. Handy for test accounts.' },
        { target: 'user-delete', title: 'Delete', text: 'Deletes the account and everything in it for good, as if it never existed.' },
        RANGE,
        {
          target: 'user-stats',
          title: 'Their numbers',
          text: 'Days they used Plato, applications, tokens they spent, and what they cost us in the range.',
        },
        { target: 'user-features', title: 'Features used', text: 'Which parts of Plato they use, and how much.' },
        { target: 'user-applications', title: 'Applications', text: 'Their applications by status and by how they were sent.' },
        { target: 'user-applications-list', title: 'One by one', text: 'Each application of theirs: the job, who sent it, its status and why it stopped.' },
        { target: 'user-account', title: 'Account', text: 'Sign-up date, plan, contact details.' },
        { target: 'credits-balance', title: 'Tokens', text: 'Their balance (bought tokens never expire), plan, paid-until date, and when the monthly tokens reset.' },
        { target: 'credits-adjust', title: 'Adjust', text: 'Add or remove tokens by hand, with a reason (a negative number removes).' },
        { target: 'credits-topup', title: 'Top-up', text: 'Record a pack they paid for, with the payment reference.' },
        { target: 'credits-plan', title: 'Change plan', text: 'Move them to another plan and set how many months are paid. All of these go in the audit log.' },
        { target: 'credits-movements', title: 'Token movements', text: 'Every token in and out of their account.' },
        { target: 'user-time', title: 'Time in app', text: 'How long they spend in Plato.' },
        { target: 'user-pages', title: 'Pages they use', text: 'Which pages they open most.' },
        { target: 'user-searches', title: 'Their searches', text: 'Every search they ran, with its cost.' },
      ],
    },
  },
  {
    pattern: '/users',
    tour: {
      title: 'Users',
      intro: 'Every seeker account, with their plan, balance and what they cost us.',
      steps: [
        { target: 'rate-limits-link', title: 'Rate limits', text: 'Super admin only: people blocked for too many attempts.' },
        { target: 'users-status', title: 'Status', text: 'Show everyone, or only verified, unverified or blocked accounts.' },
        { target: 'users-filters', title: 'Filters', text: 'Narrow by sign-up date or plan, or search by email or name.' },
        { target: 'users-table', title: 'The list', text: 'Status, plan, balance, our cost, last active and sign-up date. Click a column title to sort.' },
        { target: 'users-col-cost', title: 'Our cost', text: 'What this person cost us. Sort by it to find the most expensive users.' },
        { target: 'user-row', title: 'One user', text: 'Click a row to open their page.' },
      ],
    },
  },
  {
    pattern: '/logs/extension/:userId',
    tour: {
      title: 'One user’s extension errors',
      intro: 'Everything that went wrong in the extension for one seeker, error by error.',
      steps: [
        { target: 'logs-tabs', title: 'Tabs', text: 'Platform: website and server errors. Extension: auto-apply errors.' },
        { target: 'ext-user-table', title: 'Their errors', text: 'When, which part of the extension, and what happened.' },
        { target: 'ext-row', title: 'One error', text: 'Click a row for the full details.' },
      ],
    },
  },
  {
    pattern: '/logs/extension',
    tour: {
      title: 'Extension errors',
      intro: 'Problems with auto-apply in the extension.',
      steps: [
        RANGE,
        { target: 'logs-tabs', title: 'Tabs', text: 'Platform: website and server errors. Extension: auto-apply errors.' },
        { target: 'ext-view', title: 'View', text: 'All errors in one list, or one row per user.' },
        { target: 'ext-table', title: 'The errors', text: 'Search by message, code or email.' },
        { target: 'ext-row', title: 'One error', text: 'When, where in the extension, and what happened. Click for the details.' },
        { target: 'ext-user-row', title: 'One user', text: 'How many errors they had and the most common kinds. Click to see all of theirs.' },
      ],
    },
  },
  {
    pattern: '/logs',
    tour: {
      title: 'Logs',
      intro: 'Errors on the website and the server, so we know what needs fixing.',
      steps: [
        RANGE,
        { target: 'logs-tabs', title: 'Tabs', text: 'Platform: website and server errors (this page). Extension: auto-apply errors.' },
        { target: 'logs-view', title: 'Grouped or every error', text: 'Grouped puts the same error together with how many times it happened. Every error lists them one by one.' },
        { target: 'logs-filters', title: 'Filters', text: 'Narrow by module, status or user.' },
        { target: 'logs-table', title: 'The errors', text: 'What happened in plain words, how many times, and when it was first and last seen.' },
        {
          target: 'log-col-status',
          title: 'Status',
          text: 'Starting with 5: our bug, to fix. Starting with 4: usually the user’s side (for example not enough tokens).',
        },
        { target: 'log-row', title: 'One error', text: 'Click for the details. Passwords and other sensitive data are removed.' },
      ],
    },
  },
  {
    pattern: '/health',
    tour: {
      title: 'System health',
      intro: 'Is everything behind Plato working: the background jobs, the services we depend on, and the server.',
      steps: [
        { target: 'health-stats', title: 'At a glance', text: 'How many jobs and services are fine, how many applications wait, and how full the server’s disk is. Red needs a look.' },
        { target: 'health-integrations', title: 'Integrations', text: 'Every outside service: does it answer, is our key accepted, and when we last used it. Off means it is not set up.' },
        { target: 'health-jobs', title: 'Background jobs', text: 'Work Plato does by itself. Failing: the last run ended with an error. Stopped: it has not run when it should have.' },
        { target: 'health-queues', title: 'Work right now', text: 'Applications and searches waiting, running or stuck at this moment.' },
        { target: 'health-server', title: 'Server', text: 'How long the API has been running since the last deploy or restart, its memory, and the free disk.' },
      ],
    },
  },
  {
    pattern: '/team',
    tour: {
      title: 'Team',
      intro: 'Who can open this admin panel, what each role sees, and a record of everything admins did. Super admin only.',
      steps: [
        {
          target: 'team-tabs',
          title: 'Tabs',
          text: 'Admins: every admin. Roles: which pages each role opens. Invites: invitations sent. Audit log: every admin action.',
        },
        { target: 'new-role', title: 'New role', text: 'Create a role and choose its pages (for example support sees Users and Credits only).' },
        { target: 'invite-admin', title: 'Invite admin', text: 'Invite someone by email and choose their role.' },
        { target: 'team-list', title: 'The list', text: 'Admins, roles or invites, depending on the tab.' },
        { target: 'admin-col-active', title: 'Active', text: 'Switch an admin off without deleting them: they are signed out at once.' },
        { target: 'admin-col-2fa', title: '2FA', text: 'Whether they set up the phone code for signing in.' },
        { target: 'reset-2fa', title: 'Reset 2FA', text: 'If an admin lost their phone, reset it so they set it up again.' },
        { target: 'role-col-pages', title: 'Pages', text: 'The pages this role can open.' },
        { target: 'audit-table', title: 'Audit log', text: 'Who did what, to whom, and when. Search by admin email or action.' },
        EXPORT,
        { target: 'audit-row', title: 'One action', text: 'Click for the details of what was sent.' },
      ],
    },
  },
];

export const GENERAL_TOUR: Tour = {
  title: 'Plato admin',
  intro: 'Follow everything from here: users, costs, plans and errors. The menu on the left has the sections your role can open, and the tabs on top of a page are the other pages of its section; Ctrl + K searches for a person or a page. The Guide button explains the page you are on.',
  steps: [],
};

/** The tour for a path: the first route pattern that matches it, else the general one. */
export function tourFor(pathname: string): Tour {
  return TOURS.find((t) => matchPath({ path: t.pattern, end: true }, pathname))?.tour ?? GENERAL_TOUR;
}
