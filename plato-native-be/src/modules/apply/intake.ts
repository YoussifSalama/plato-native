import { AnswerValue } from './apply.types';

// The intake bank: facts employers' forms keep asking for that live nowhere
// else in the profile. Asked ONCE (onboarding or the chat agent), stored in
// JobSeeker.apply_facts, then matched to form questions by label.
// Seeded from the 2026-09-19 audit of real Workable forms.

export interface IntakeQuestion {
  key: string;
  // How Plato asks the seeker.
  question: string;
  type: 'number' | 'text' | 'paragraph' | 'choice' | 'date';
  options?: string[];
  // Personal / demographic. Always optional; Plato never guesses these and
  // prefers the form's own "prefer not to say".
  sensitive?: boolean;
  // Form labels this fact answers.
  labels: RegExp;
}

export const INTAKE: IntakeQuestion[] = [
  {
    key: 'current_salary',
    question:
      'What is your current salary (amount, currency and per month or year)? Skip if you prefer not to share.',
    type: 'text',
    labels: /\bcurrent\b.*\b(salary|compensation|package|ctc|pay)\b/i,
  },
  {
    key: 'english_level',
    question: 'On a scale from 1 to 10, how is your English?',
    type: 'number',
    labels:
      /\benglish\b.*\b(level|proficiency|scale|rate)\b|\b(level|proficiency)\b.*\benglish\b/i,
  },
  {
    key: 'hourly_rate',
    question:
      'If you take hourly work: your expected hourly rate in USD? Skip if not relevant.',
    type: 'number',
    labels: /\bhourly rate\b|\brate per hour\b/i,
  },
  {
    key: 'nationality',
    // Several are kept comma-separated ("Egyptian, Saudi"): onboarding asks for every one held.
    question: 'What is your nationality?',
    type: 'text',
    labels: /\bnationality\b|\bcitizenship\b/i,
  },
  {
    key: 'driving_license',
    question: 'Do you have a driving licence?',
    type: 'choice',
    options: ['Yes', 'No'],
    labels: /\bdriv(ing|er'?s) licen[cs]e\b/i,
  },
  // Onboarding "Your Plato profile" (design board 1b), 14 Dec 2026.
  {
    key: 'own_car',
    question: 'Do you own a car?',
    type: 'choice',
    options: ['Yes', 'No'],
    labels: /\b(own|have) (a |your own )?(car|vehicle)\b|\bcar owner/i,
  },
  {
    key: 'address',
    question: 'Your full address (street and area)',
    type: 'text',
    labels: /^(?!.*\b(e-?mail|ip|web)\b).*\baddress\b/i,
  },
  {
    key: 'highest_degree',
    question: 'Your highest degree',
    type: 'choice',
    options: ['High school', "Bachelor's", "Master's", 'PhD'],
    labels:
      /\bhighest (degree|level of education|qualification)\b|\beducation(al)? level\b/i,
  },
  {
    key: 'graduation',
    question: 'Graduation year and GPA',
    type: 'text',
    labels:
      /\bgraduation (year|date)\b|\byear of graduation\b|\bgpa\b|\bgrade point\b|\bcumulative grade\b/i,
  },
  {
    key: 'references',
    question:
      'References: "Available on request", or people who can vouch for your work',
    type: 'text',
    labels:
      /\b(professional |personal )?references?\b(?!.*\b(number|code|id|no\.?)\b)|\breferees?\b/i,
  },
  // Asked in onboarding's "Answers for your applications" (owner screen 02).
  {
    key: 'salary_negotiable',
    question: 'Is your expected salary open to negotiation?',
    type: 'choice',
    options: ['Yes', 'No'],
    labels: /\bnegotiab/i,
  },
  {
    key: 'travel',
    question: 'How much can you travel for work?',
    type: 'choice',
    // Onboarding shows "No travel" as "None".
    options: ['No travel', 'Up to 25%', 'Up to 50%', 'Any'],
    labels:
      /\b(willing|able|open|prepared|available)\b.{0,40}\btravel\b|\btravel (requirements?|percentage)\b|\bpercentage of travel\b|\bhow much (can you )?travel\b/i,
  },
  {
    // Text fields asking when you can start get the notice period; this fills date pickers.
    key: 'earliest_start_date',
    question: 'What is the earliest date you could start (YYYY-MM-DD)?',
    type: 'date',
    labels:
      /\b(earliest|expected|desired|preferred|possible)\s+(possible\s+)?start(ing)?\s+date\b|^\s*start(ing)? date\s*\??\s*$|\bdate (you can|available to) start\b/i,
  },
  // Asked in "Apply preferences" (web, first Apply). Seeded 2026-11-21 from the questions that
  // stopped the extension for the seeker plus common Greenhouse / Lever / Workday / UK forms.
  {
    key: 'preferred_name',
    question: 'What first name do you go by, if not your legal one?',
    type: 'text',
    labels:
      /\b(preferred|known as|nick ?name|go(es)? by)\b.{0,20}\bname\b|\bpreferred (first|last)\b/i,
  },
  {
    key: 'work_setup',
    question: 'Which work setups do you accept?',
    type: 'choice',
    options: [
      'Remote only',
      'Remote or hybrid',
      'Remote, hybrid or on-site',
      'On-site or hybrid only',
    ],
    labels: /\b(on-?site|in[- ](the )?office|hybrid|commut)/i,
  },
  {
    key: 'shifts',
    question: 'Can you work evenings, weekends or shifts when a job needs it?',
    type: 'choice',
    options: ['Yes', 'Sometimes', 'No'],
    labels: /\b(weekends?|evenings?|night|shifts?|overtime|on-?call)\b/i,
  },
  {
    key: 'over_18',
    question: 'Are you 18 or older?',
    type: 'choice',
    options: ['Yes', 'No'],
    labels:
      /\b(18|eighteen) (years|or older)|\bover (18|eighteen)\b|\bage of (18|majority)\b|\bat least 18\b/i,
  },
  {
    key: 'background_check',
    question: 'Will you agree to a background check if you get an offer?',
    type: 'choice',
    options: ['Yes', 'No'],
    labels: /\bbackground (check|screen|verification)/i,
  },
  {
    key: 'drug_test',
    question: 'Will you take a drug test if a job requires it?',
    type: 'choice',
    options: ['Yes', 'No'],
    labels: /\bdrug (test|screen)/i,
  },
  {
    key: 'non_compete',
    question: 'Are you bound by a non-compete or non-solicitation agreement?',
    type: 'choice',
    options: ['Yes', 'No'],
    labels: /\bnon-?compete|\bnon-?solicit|\brestrictive covenant/i,
  },
  {
    // ponytail: one answer for every company; "ask me" leaves it to the seeker per job.
    key: 'relatives',
    question: 'Do relatives of yours work at companies you apply to?',
    type: 'choice',
    options: ['No', 'Sometimes: ask me for that job'],
    labels:
      /\brelatives?\b|\bfamily members?\b.{0,30}\b(work|employ)|\brelated to (an?|any) (employee|staff)/i,
  },
  {
    key: 'security_clearance',
    question: 'Your security clearance, if any (write "None" if you have none)',
    type: 'text',
    labels: /\bsecurity clearance\b|\bclearance level\b/i,
  },
  {
    key: 'work_style',
    question: 'Do you work best independently or in a team?',
    type: 'choice',
    options: ['Independently', 'In a team', 'Both equally'],
    labels:
      /\bindependent(ly)?\b.{0,40}\bteam\b|\bteam\b.{0,40}\bindependent|\bwork(ing)? style\b/i,
  },
  {
    key: 'three_words',
    question: 'Three words that describe you at work',
    type: 'text',
    labels: /\b(three|3) words\b/i,
  },
  {
    // the seeker's own voice for motivation / personality essays; the AI still writes each answer for the job
    key: 'motivation',
    question:
      'In a few sentences: what do you want in your next job, and what motivates you?',
    type: 'paragraph',
    labels:
      /\bwhat motivates you\b|\bwhat are you looking for in (your next|a) (role|job)\b|\bideal (job|role|work environment)\b/i,
  },
  // --- Sensitive: optional, never inferred ---
  {
    key: 'criminal_record',
    question:
      'Some forms ask about criminal convictions. How should I answer? (optional)',
    type: 'choice',
    options: ['No', 'Yes', 'Prefer not to say'],
    sensitive: true,
    labels:
      /\bconvict|\bcriminal (record|offen[cs]e|history|conviction)|\bfelony/i,
  },
  {
    key: 'gender',
    question: 'Some forms require gender. How should I answer? (optional)',
    type: 'choice',
    options: ['Male', 'Female', 'Prefer not to say'],
    sensitive: true,
    labels: /^\s*gender\b|\byour gender\b|\bsex\b/i,
  },
  {
    key: 'pronouns',
    question:
      'Some forms ask for pronouns / title (Mr., Ms.). How should I answer? (optional)',
    type: 'text',
    sensitive: true,
    labels: /\bpronouns?\b|\bsalutation\b|^\s*title\s*$/i,
  },
  {
    key: 'date_of_birth',
    question: 'Some forms require your date of birth (YYYY-MM-DD). (optional)',
    type: 'date',
    sensitive: true,
    labels: /\bdate of birth\b|\bbirth ?date\b|\bd\.?o\.?b\b/i,
  },
  {
    key: 'marital_status',
    question: 'Some forms in the region ask marital status. (optional)',
    type: 'choice',
    options: ['Single', 'Married', 'Prefer not to say'],
    sensitive: true,
    labels: /\bmarital\b/i,
  },
  {
    key: 'military_status',
    question: 'Some forms in the region ask military status. (optional)',
    type: 'choice',
    options: ['Completed', 'Exempted', 'Postponed', 'Not applicable'],
    sensitive: true,
    labels: /\bmilitary\b/i,
  },
];

export const intakeFor = (label: string) =>
  INTAKE.find((q) => q.labels.test(label));

// "N/A" is NOT a decline: for military status it is a claim about the person.
const DECLINE =
  /prefer not|rather not|decline|do(n't| not) wish|not (to )?(say|disclose|specify|answer)/i;

// The form's own way of not answering, when it offers one.
export const declineOption = (options?: string[]) =>
  options?.find((o) => DECLINE.test(o));

// A stored fact expressed as one of THIS form's options ("Male" -> "Male",
// "Completed" -> "Complete the service Military").
export function matchOption(
  options: string[],
  fact: AnswerValue,
): string | undefined {
  if (typeof fact !== 'string') return undefined;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
  const want = norm(fact);
  return (
    options.find((o) => norm(o) === want) ??
    options.find((o) => norm(o).includes(want) || want.includes(norm(o))) ??
    // Same word, different ending: "Completed" vs "Complete the service",
    // "Exempted" vs "Exemption".
    (want.length >= 6
      ? options.find((o) => norm(o).includes(want.slice(0, want.length - 2)))
      : undefined) ??
    // Pronouns / salutation asked as "Him/Mr." vs "Her/Ms.".
    (/^(he|him|mr|male)/i.test(fact)
      ? options.find((o) => /\b(him|he|mr)\b/i.test(o))
      : /^(she|her|ms|mrs|female)/i.test(fact)
        ? options.find((o) => /\b(her|she|ms|mrs)\b/i.test(o))
        : undefined)
  );
}
