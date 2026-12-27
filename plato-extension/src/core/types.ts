import type { SubmitMode } from '../v3/contract';
export const ITEM_STATES = [
  'PENDING',
  'CLAIMED',
  'PREPARING',
  'NEEDS_USER',
  'FILLING',
  'REVIEW',
  'AWAITING_SUBMIT',
  'SUBMITTED_CONFIRMED',
  'SUBMITTED_ATTESTED',
  'VERIFY',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
] as const;
export type ItemState = (typeof ITEM_STATES)[number];

// Mirrors the backend item DTO (plato-native-be batch.service.ts).
export interface ApiItem {
  id: string;
  batch_id: string;
  job_id: string;
  provider: string | null;
  state: ItemState;
  attempt_id: string | null;
  seq: number;
  lease_expires_at: string | null;
  detail: Record<string, unknown> | null;
  verify_reason: string | null;
  job?: { title: string; company: string; url: string; apply_url?: string | null; logo?: string | null; icon?: string | null; where?: { country: string | null; currency: string | null } } | null; // where: the job's countries and pay currency (a work-permit or salary answer holds there only)
  batch?: { label: string | null; created_at: string; submit_mode?: SubmitMode | null } | null; // submit_mode: chosen in Plato's apply modal; null/absent = an old batch
  mine?: boolean; // false = another linked browser holds it right now // which pick / search the job came from
  resume_choice?: 'profile' | 'tailored' | null; // which resume this application uploads (asked once)
  held?: 'tailoring' | 'review' | null; // not its turn yet: its CV is being made, or waits for the seeker's OK on Plato. The server refuses a claim
  given?: { id: string; value: string }[] | null; // its questions answered on Plato so far, one at a time: not asked again here
  waits?: boolean; // back in the queue while it waits for the seeker (Needs you on Plato): nothing starts it until they answer there
  web_answer?: { answers: { id: string; label: string; value: string }[]; skip?: boolean; go?: boolean; submit?: boolean; at: string } | null; // the seeker answered this job's questions on Plato: carry on with these (skip: they let the job go; go: Try again / I did it, continue; submit: they checked the filled answers, send it)
}

// The Applications page in short: the same read the Plato web app's Applications page makes (backend
// applications-board.service.ts board(), GET /extension/v1/applications), so the panel shows exactly what Plato shows.
export type BoardStage = 'needs' | 'working' | 'ready' | 'tailoring' | 'sent' | 'failed' | 'skipped' | 'cancelled';
export interface BoardRow {
  key: string;
  item_id: string | null;
  application_id: string | null;
  job_id: string;
  title: string;
  company: string;
  logo: string | null;
  icon: string | null; // the company website's icon, when there is no logo
  domain: string | null;
  stage: BoardStage;
  percent: number;
  step: string; // Plato's own words: "Filling the form", "CV ready, next in line", "Sent"
  need: { kind: string; text: string; code?: string; questions?: { id: string; label: string }[] } | null; // what the job waits for, in the seeker's words (and the error code of a server problem, the form's questions)
  label: string; // the chip Plato shows: the step, or what kind of problem stopped a job that did not go
  code: string | null; // the error code of a server problem
  failure_kind: string | null;
  error: string | null;
  at: string;
}
export interface BoardPage {
  items: BoardRow[];
  total: number;
}
export interface Board {
  progress: BoardPage;
  needs: BoardPage;
  sent: BoardPage;
  failed: BoardPage;
  skipped: BoardPage;
  cvs_to_check: number;
  counts: { progress: number; needs: number; sent: number; failed: number; skipped: number };
}

export type ProviderPolicy = 'FILL_ONLY' | 'BLOCKED';
export type PolicyMap = Record<string, ProviderPolicy>;

export interface TransitionBody {
  attempt_id: string;
  seq: number;
  to: Exclude<ItemState, 'PENDING' | 'CLAIMED'>;
  detail?: {
    failure_kind?: string;
    message?: string;
    marker?: string;
    reason?: string;
  };
}

/** What a read-only look at the live page says about a submission. */
export type Evidence =
  | { kind: 'confirmed'; marker: string }
  | { kind: 'form-present' }
  | { kind: 'gone' }
  | { kind: 'unknown' };

// The parts of the backend's candidate snapshot the extension reads. Identity
// only: nothing here is an answer to a question or part of a resume.
export interface Candidate {
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  location: string; // "City, Country"
  country: string;
  currentCompany: string;
  links: { linkedin?: string | null; github?: string | null; portfolio?: string | null };
}

// Wizard: what the seeker picks before anything is queued.
export interface SearchCard {
  id: string;
  title: string;
  locations: string[];
  remote: string | null;
  job_count: number;
  featured: boolean;
  queued?: number; // jobs added from the Plato web app in this search
  created_at: string;
  thread_id?: string | null; // the web's search (chat thread) this run belongs to
}
export interface SearchJob {
  id: string;
  title: string;
  company: string;
  logo?: string | null; // the company's logo, else its website's icon (both given by Plato)
  icon?: string | null;
  location: string | null;
  source: string; // raw, for routing only: show source_label
  source_label?: string; // what to show: the ATS name, "Company site" or "LinkedIn"
  site?: string | null; // the site Plato fills, e.g. GREENHOUSE for a LinkedIn listing
  match: number | null; // 0-100, same as the web's cards
  applyable: boolean; // false = Plato cannot fill this site yet
  queued?: boolean; // added from the Plato web app: pre-ticked in the wizard
  applied?: boolean; // marked as sent before (the server leaves these out of the list now)
  tries?: number; // how many rounds this job was in
  outcome?: 'applied' | 'failed' | 'cancelled' | 'in_progress' | null; // how the last one ended; same tags as the website
}
export interface ConsentBody {
  decision: 'allow' | 'decline';
  reason?: string;
  jobs: number;
  tabs: number;
  auto_submit?: boolean; // the seeker let Plato press Submit for this run
  submit_mode?: SubmitMode; // the seeker's choice on the sheet: 'auto' (Apply for me) or 'review' (check before each Submit)
}

// What the apply orchestrator agent asks the panel to do (mirrors the backend).
export type OrchestratorEvent =
  | { type: 'report'; text: string }
  | { type: 'ask'; jobId: string | null; question: string; choices: string[] }
  | { type: 'account'; jobId: string; site: string; reason: string }
  | { type: 'skip'; jobId: string; reason: string }
  | { type: 'pause'; reason: string }
  | OrchestratorEventFill
  | { type: 'resume' }
  | { type: 'attach_resume'; jobId: string }
  | { type: 'retry'; jobId: string }
  | { type: 'submit'; jobId: string }
  | { type: 'refresh' };
export interface OrchestratorRequest {
  message: string | null;
  history: { role: 'user' | 'assistant'; content: string }[];
  state: {
    total: number;
    maxTabs: number;
    counts: { queued: number; working: number; review: number; submitted: number; failed: number; skipped: number };
    blocked: { id: string; title: string; company: string; blocker: 'missing_data' | 'needs_account' | 'captcha' | 'login' | 'mfa' | 'questions' | 'submit_failed' | 'other'; detail: string; fields?: string[] }[];
    // every job open on screen, with the truth about its form: the chat never guesses what is filled
    jobs?: { id: string; title: string; company: string; status: string; filled: string[]; empty: string[]; resume: 'uploaded' | 'missing' | 'none'; journal?: string[]; choices?: { label: string; options: string[] }[] }[];
  };
}

// A form field the profile mapping could not fill: sent to the backend to draft an answer from the profile.
export interface AnswerQuestion {
  id: string;
  label: string;
  type: 'text' | 'paragraph' | 'email' | 'phone' | 'boolean' | 'choice' | 'multi' | 'number' | 'date' | 'url';
  required: boolean;
  options?: string[];
  hint?: string; // context the AI needs: the form the field sits in, or why the last value failed
}
export type OrchestratorEventFill = { type: 'fill'; jobId: string; field: string; value: string };

// Server-side filters for a search's job list: same vocabulary as the web's Jobs page.
export interface JobFilters {
  q?: string;
  sort?: 'best' | 'newest' | 'salary' | 'company';
  source?: string;
  remoteType?: 'REMOTE' | 'HYBRID' | 'ONSITE';
  jobType?: 'full' | 'part' | 'contract' | 'intern' | 'temporary';
  level?: 'junior' | 'mid' | 'senior';
  fromPlato?: boolean; // only the jobs added from the Plato web app
}
export interface JobsPage {
  total: number;
  items: SearchJob[];
  sources?: { value: string; count: number }[]; // only on the first page
  queued?: string[]; // first page only: ids added from the Plato web app (any page)
}

// The AI page planner's answer (see plato-native-be page-plan.agent.ts).
export interface PlanMove {
  action: 'press' | 'wait' | 'ask' | 'skip' | 'done';
  ref: string | null;
  intent: 'open_apply' | 'next' | 'review' | 'submit' | 'other' | null;
  reason: string;
  skip_reason: 'closed' | 'already_applied' | 'not_a_job' | null;
}

// The backend's one decision for a page (POST /items/:id/decide).
export interface Decision {
  page_type: string;
  fills: { id: string; value: string }[];
  missing: { field_id: string; reason: string }[];
  next: PlanMove;
  ask_seeker: { question: string; choices: string[] } | null;
  aiFailed: boolean;
}

// How the extension applies for this seeker (GET/POST /extension/v1/settings).
export interface RunSettings {
  name?: string | null; // the seeker's first name, for the header
  autoSubmit: boolean;
  coverLetter: boolean;
  speed: 'careful' | 'smart' | 'fast';
  customMessage: string;
  tabs: number; // jobs open at once, from the speed
  resume: string | null;
  resumeMode: 'profile' | 'tailored'; // what goes into resume upload fields
  createAccounts?: boolean; // the seeker allows job-site accounts (set on the Plato website only); absent on old backends = off
  submitMode?: SubmitMode; // the last choice on the batch sheet; absent (never chose, old backend) = 'review'
}
