// What each page of the app is, and its controls by the stable name written in the
// frontend code (`data-ai="..."`). The assistant reads this to know a page BEFORE
// it is open; the live page only adds what changes (list rows, values).
// page-registry.spec.ts fails if a name here is missing from the frontend code.
//   id   exact name, or with <angle> parts for items that exist once per row
//   tpl  set when the frontend builds the name from a template: the start of it

export interface Control {
  id: string;
  label: string;
  does: string;
  tpl?: string;
}
export interface PageEntry {
  path: string;
  purpose: string;
  controls: Control[];
}

const nav = (name: string, path: string): Control => ({
  id: `nav.${name}`,
  label: name[0].toUpperCase() + name.slice(1),
  does: `Sidebar: go to ${path}`,
  tpl: 'nav.',
});

export const PAGES: Record<string, PageEntry> = {
  everywhere: {
    path: 'every page',
    purpose:
      'The sidebar is on every page. Ctrl+K (Cmd+K on Mac) opens quick search: every page and Career tab, start a search, practise an interview, build a resume, tour this page, and find any of your searches or applications by name.',
    controls: [
      {
        id: 'verify-email.resend',
        label: 'Send the link again (email banner)',
        does: 'Sends a new email confirmation link',
      },
      {
        id: 'dock.commands',
        label: 'Commands (Plato AI panel)',
        does: "Shows the panel's quick commands",
      },
      {
        id: 'dock.command.<key>',
        label: 'A quick command in the Plato AI panel',
        does: 'Runs that command',
        tpl: 'dock.command.',
      },
      {
        id: 'chat.reference',
        label: 'The pinned job chip in the composer',
        does: 'Removes or shows the job the next message is about',
      },
      {
        id: 'chat.input',
        label: 'Message box (Plato AI panel, and a search before it runs)',
        does: 'Where the seeker types to Plato; Enter sends',
      },
      { id: 'chat.send', label: 'Send', does: 'Sends the message' },
      {
        id: 'chat.attach',
        label: 'Attach a CV (Plato AI panel)',
        does: 'Picks a PDF or Word file to send with the next message',
      },
      nav('home', '/'),
      nav('jobs', '/jobs'),
      nav('applications', '/applications'),
      nav('following', '/following'),
      nav('messages', '/messages'),
      nav('notifications', '/notifications'),
      nav('profile', '/profile'),
      { id: 'nav.logo', label: 'Plato logo', does: 'Goes to / (Home)' },
      {
        id: 'crumb.<page>',
        label: 'Breadcrumb above the title (e.g. JOBS)',
        does: 'Goes back up to that parent page; on a search it is crumb.jobs',
        tpl: 'crumb.',
      },
      {
        id: 'assistant.new-conversation',
        label: 'New conversation (Plato AI panel)',
        does: 'Starts a fresh Plato AI conversation in the side panel (the panel is on every page)',
      },
      {
        id: 'assistant.recent',
        label: 'Recent conversations (Plato AI panel)',
        does: 'Shows earlier conversations (searches and chats) to switch to',
      },
      {
        id: 'tour.start',
        label: 'Tour this page (compass, bottom right)',
        does: 'Starts a guided tour of the page the seeker is on',
      },
    ],
  },
  home: {
    path: '/',
    purpose:
      "Home: the seeker's week at a glance. Greeting with one line on where things stand; new matches, applications sent, interviews (the ones the seeker marked on their applications) and this week's goal; Your next steps (the setup path, until done or dismissed); the top 3 matches as cards with Apply and save; their applications (sent / viewed / interview) and latest moves; new roles from companies they follow. A new account with no matches sees Start a search instead of the cards. Questions about how the hunt is going are answered here.",
    controls: [
      {
        id: 'home.matches',
        label: 'New this week (number)',
        does: 'Goes to /jobs',
      },
      {
        id: 'home.applied',
        label: 'Sent this week (number)',
        does: 'Goes to /applications',
      },
      {
        id: 'home.interviews',
        label: 'Interviews (number)',
        does: 'Opens sent applications; counts the ones the seeker marked as an interview or offer',
      },
      {
        id: 'home.next-step',
        label: 'Your next steps button',
        does: 'Does the next setup step: complete details, link the extension, first search, apply, or set an alert',
      },
      {
        id: 'home.first-search',
        label: 'Start a search',
        does: 'Starts a new search conversation, shown when there are no matches yet',
      },
      { id: 'home.all-jobs', label: 'See all N', does: 'Goes to /jobs' },
      {
        id: 'home.apply:<jobId>',
        label: 'Apply on a top match',
        does: 'Opens the apply-with-the-extension dialog for that job',
        tpl: 'home.apply:',
      },
    ],
  },
  jobs: {
    path: '/jobs',
    purpose:
      'Jobs (board 2b): New search and the seeker\'s searches on the left (All jobs, then each search with its open-job count); every match on the right, best first, 6 per page. Picking a search shows only its jobs (/jobs/<searchId>). Tabs For you / Saved / Following (?tab=saved|following; Following = new roles at companies the seeker follows). A search box and a Filters panel: Match (Any, 60%+, 70%+, 80%+), Only the role I searched (hides jobs found through a near role or a shared skill), Show first (Highest match % — the default, newest first on a tie — or Role I searched), Posted (Any time, 24 hours, 3 days, Week, Month), Location (cities or countries), Only jobs I can apply to from <country>, Work style (Remote, Hybrid, On-site), Experience level (Entry, Mid, Senior, Lead / Manager, Director+). The bookmark saves a job for later (Saved tab, with Undo); Saved takes the same filters and Apply. A checkbox on each job and Apply to N for the ticked jobs or the top 10. Every job comes from Plato\'s own job index (company career sites and LinkedIn, refreshed daily), in Egypt, Saudi Arabia and the UAE only (every kind of job; no other country). With no searches yet the list is empty with a New search button. This is where "my last search" is found.',
    controls: [
      {
        id: 'jobs.new-search',
        label: 'New search',
        does: 'Starts a new search conversation',
      },
      {
        id: 'jobs.search:<searchId>',
        label: 'A search in the left column (its name)',
        does: "Opens /jobs/<searchId>: the board with only that search's jobs (a search still running opens its progress at /jobs/search)",
        tpl: 'jobs.search:',
      },
      {
        id: 'jobs.top-ten',
        label: 'Select my top 10',
        does: 'Ticks the 10 best jobs that are not applied to yet',
      },
      {
        id: 'jobs.job:<jobId>',
        label: 'View on a job',
        does: 'Opens the original posting in a new tab',
        tpl: 'jobs.job:',
      },
      {
        id: 'jobs.apply:<jobId>',
        label: 'Apply on a job',
        does: 'Opens the apply-with-the-extension dialog for that job',
        tpl: 'jobs.apply:',
      },
      {
        id: 'jobs.tab.<tab>',
        label: 'For you | Saved | Following',
        does: 'Switches the list (tab = discover, saved, following)',
        tpl: 'jobs.tab.',
      },
      {
        id: 'jobs.apply-selected',
        label: 'Apply to N jobs (bottom bar)',
        does: 'Opens the apply dialog for every ticked job, with their own CV',
      },
    ],
  },
  review: {
    path: '/jobs/review',
    purpose:
      'Check the resumes Plato wrote for the jobs it is applying to now (?job=<jobId> opens one; ?ids=<jobId>,<jobId> starts tailoring those jobs and waits for the OK on each). The left list shows each job and where its resume is (writing, to review, approved, original, applying, sent), ten per page. The open one shows what changed from the profile (summary, experience order, keywords), the match before and after, View full resume, Edit and Use my original resume. When the seeker asked to check first, each job is applied to as soon as they approve it; otherwise Plato is already sending and this page is only for looking.',
    controls: [
      {
        id: 'review.approve',
        label: 'Approve and next',
        does: 'Approves the resume shown (Plato applies to that job) and opens the next one to review',
      },
      {
        id: 'review.approve-all',
        label: 'Approve all & apply (N)',
        does: 'Stops waiting: Plato applies to every job left, each with its resume',
      },
    ],
  },
  results: {
    path: '/jobs/<searchId>',
    purpose:
      "One search (/jobs/<searchId>), three screens. 1) Before it runs: a full-screen chat with Plato (what it knows from the profile, three one-click starts, a message box); Plato asks short questions, sometimes as a card with options, and only searches when the seeker agrees. 2) While it runs: live progress over Plato's own job index (seconds to find, up to a minute to rank). 3) When done: the Jobs board (see jobs) with this search picked on the left: tabs For you / Saved / Following, the search box, the Filters panel and Apply to N. The board's controls are the jobs ones (jobs.tab.<tab>, jobs.job:<jobId>, jobs.apply:<jobId>, jobs.apply-selected, jobs.top-ten) plus the bookmark below. A failed search shows the reason above the results.",
    controls: [
      {
        id: 'results.filters',
        label: 'Filter bar',
        does: 'Row of filters (location, type, level, posted, salary) and sorting',
      },
      {
        id: 'results.apply-top',
        label: 'Apply to top 15 jobs',
        does: 'Opens a confirmation to apply to the best matches',
      },
      {
        id: 'results.save:<n>',
        label: 'Bookmark on row n (1 = top)',
        does: 'Saves or unsaves that job',
        tpl: 'results.save:',
      },
    ],
  },
  applications: {
    path: '/applications',
    purpose:
      "Every application in three columns: Plato is on it, Needs you (the form's question is answered right there) and Applied, plus a line for the ones that didn't go through and one for the jobs that were skipped. See all opens one list, 20 per page: ?tab=active|needs|applied|problems|skipped. Pressing a job opens its details on the side. /applications/live is 'Plato at work': the round running now, each job's state, the tailored CVs, and 'Let me check the rest' / 'Keep sending'. With nothing yet it shows a Find jobs link. A card on top says when Plato still needs the seeker's details before it can apply.",
    controls: [
      {
        id: 'applications.tab.<tab>',
        label: 'Status tabs',
        does: 'Opens the full list of that status',
        tpl: 'applications.tab.',
      },
      {
        id: 'applications.row:<applicationId>',
        label: 'An application',
        does: 'Opens its details on the side (See everything opens /applications/<id>)',
        tpl: 'applications.row:',
      },
      {
        id: 'applications.retry:<applicationId>',
        label: 'Retry',
        does: 'Tries a failed or skipped application again (asks which CV to send first)',
        tpl: 'applications.retry:',
      },
    ],
  },
  application: {
    path: '/applications/<applicationId>',
    purpose:
      "One application. The top card says where it stands, with Try again (didn't go through), the CV that was sent and the job post. When it needs the seeker, the question or the check is just below it. Then what Plato did, what was sent (confirmation, a screenshot as proof, the resume used, the answers filled in), 'Did you hear back?' (sent only), the job and the small print. Remove takes it off the list.",
    controls: [
      { id: 'application.back', label: 'Back', does: 'Back to /applications' },
      {
        id: 'application.retry',
        label: 'Retry',
        does: 'Retries a failed application',
      },
      {
        id: 'application.withdraw',
        label: 'Remove',
        does: "Starts removing the application from Plato's list (asks to confirm first)",
      },
      {
        id: 'application.outcome.interview',
        tpl: 'application.outcome.',
        label: 'Did you hear back? Interview',
        does: 'Marks a sent application as an interview (the seeker says so; Plato cannot read replies). Siblings: .none, .viewed, .offer, .rejected',
      },
    ],
  },
  notifications: {
    path: '/notifications',
    purpose:
      'Finished searches, application updates and new jobs from job alerts, live. Filter tabs All / Unread / Applications / Searches / Job alerts; Mark all read.',
    controls: [
      {
        id: 'notifications.filter.<key>',
        label: 'All | Unread | Applications | Searches | Job alerts',
        does: 'Filters the list (key = all, unread, application, run, alert)',
        tpl: 'notifications.filter.',
      },
      {
        id: 'notifications.mark-all-read',
        label: 'Mark all read',
        does: 'Marks everything read',
      },
      {
        id: 'notifications.item:<id>',
        label: 'A notification',
        does: 'Opens what it is about',
        tpl: 'notifications.item:',
      },
    ],
  },
  profile: {
    path: '/profile',
    purpose:
      "The seeker's profile (board 4c), one page per section: /profile/about (About you: name, photo, headline, phone, city, links, contact email, WhatsApp), /profile/cv (the CV Plato reads, preview, replace), /profile/answers (form answers: the questions application forms ask, by group, with Answer in a line for some), /profile/plan (plan and tokens at a glance; the full page is /plans), /profile/settings (password, login email, Chrome connection, CV on each application, email updates, delete account). Profile strength sits at the top. A group of form answers is edited on its own page: /profile/answers/personal, /education, /experience, /work-rights, /availability. /profile opens About you.",
    controls: [],
  },

  following: {
    path: '/following',
    purpose:
      'Companies the seeker follows (board 4b): their new jobs of the seeker\'s own work (the occupation they look for) come as alerts; job titles are not followed. A search box over every company in the job index, "Companies you follow" (N of the plan\'s limit) as cards with their new jobs since the last alert ("N new jobs →" opens /jobs?tab=following for that company; none new: "N open jobs →") and a Following pill that unfollows, then "Suggested for you" (companies whose open roles fit the seeker, or hiring most) with + Follow, and Show more companies. Alerts every 3 days (following.settings) opens a menu to pick daily, every 3 days or weekly. With nothing followed yet each list says so and the suggestions sit right below. The jobs themselves are listed on Jobs → Following.',
    controls: [
      {
        id: 'following.company-search',
        label: 'Search any company',
        does: 'Type a company name to find and follow it',
      },
      {
        id: 'following.settings',
        label: 'Alerts every 3 days',
        does: 'Opens or closes the menu of how often alerts arrive',
      },
      {
        id: 'insights.cadence.<cadence>',
        label: 'How often (in the alerts menu)',
        does: 'Sets how often alerts arrive (daily, every_3_days, weekly); open following.settings first',
        tpl: 'insights.cadence.',
      },
    ],
  },
  tokens: {
    path: '/plans',
    purpose:
      "Plans and tokens (sidebar Plans; the token balance in the top bar opens it): tokens the seeker can use now, this month's tokens left of the plan's grant, bought tokens (never expire), this month's usage by kind of work, the plans the admin has on sale (current one marked), one-time top-up packs, and the token history (Show more loads older pages). Upgrade and Buy only send a request: online payment is not open, the Plato team sets it up by email. A sent request shows a Request sent line with Undo.",
    controls: [
      {
        id: 'tokens.see-history',
        label: 'See history',
        does: 'Scrolls to the token history',
      },
      {
        id: 'tokens.plan.<plan>',
        label: 'A plan card (Upgrade to <plan>)',
        does: "Upgrade sends a request to the Plato team; changing plan is the seeker's choice, never press it for them",
        tpl: 'tokens.plan.',
      },
      {
        id: 'tokens.topup.<pack>',
        label: 'A top-up pack (Buy)',
        does: "Sends a request for a one-time pack; buying is the seeker's choice, never press it for them",
        tpl: 'tokens.topup.',
      },
      {
        id: 'tokens.request.undo',
        label: 'Undo',
        does: "Withdraws a sent plan or top-up request; the seeker's choice, never press it for them",
      },
    ],
  },
  messages: {
    path: '/messages',
    purpose:
      'Not built yet (coming soon page): says employer messages will land here; meanwhile links to Notifications and Applications.',
    controls: [],
  },
};

export const PAGE_KEYS = Object.keys(PAGES) as [string, ...string[]];

// One line per page for the prompt; the full entry comes from describe_page.
export const pageIndex = () =>
  Object.entries(PAGES)
    .map(([k, p]) => `- ${k} (${p.path}): ${p.purpose}`)
    .join('\n');

// The page a named control lives on, when that page has a fixed address.
export function pathOfControl(id: string): string | null {
  for (const p of Object.values(PAGES)) {
    if (p.path.includes('<') || p.path === 'every page') continue;
    if (p.controls.some((c) => c.id === id || (c.tpl && id.startsWith(c.tpl))))
      return p.path;
  }
  return null;
}
