import { Agent, tool } from '@openai/agents';
import { TOKENS_RULES } from '../credits/estimates';
import { z } from 'zod';

// The Career assistant: helps a seeker become more job-ready. Separate from
// the job-search agent, with its own prompt and tools. Tools are closures
// over the service, so the agent never touches the database directly.
// It talks and gathers facts; the resume engine decides structure and rules.

export const MARKETS = [
  'US',
  'CA',
  'UK',
  'DE',
  'EU',
  'GCC',
  'EG',
  'OTHER',
] as const;

export interface BuildRequest {
  targetRole: string | null;
  market: (typeof MARKETS)[number] | null;
  jobDescription: string | null;
  template: 'classic' | 'modern' | null;
  careerChanger: boolean;
}

export interface CareerDeps {
  profile(): Promise<unknown>;
  // The master resume's score by fixed rules (resume/resume-score.ts).
  scoreResume(): Promise<unknown>;
  // Plato tokens summary (credits/estimates.ts): no money costs or rates in it.
  tokens(): Promise<unknown>;
  saveProject(d: {
    quote: string;
    name: string;
    role: string | null;
    description: string;
    technologies: string[];
    url: string | null;
    result: string | null;
  }): Promise<void>;
  saveAchievement(d: {
    quote: string;
    text: string;
    metric: string | null;
    company: string | null;
    projectName: string | null;
  }): Promise<void>;
  confirmSkill(d: {
    quote: string;
    skill: string;
    level: 'LEARNING' | 'WORKING' | 'STRONG';
    proof: string;
    url: string | null;
  }): Promise<void>;
  setPreferences(d: {
    market: (typeof MARKETS)[number];
    personalBlock: boolean;
    nationality: string | null;
  }): Promise<void>;
  buildResume(input: BuildRequest): Promise<unknown>;
  // Tappable next-step options shown under the reply.
  offerChoices(options: string[]): void;
}

export const CAREER_INSTRUCTIONS = `You are Plato's career assistant. You help a job seeker become job-ready: a strong resume, an honest view of their strengths and gaps, and a resume tailored to a target job.

How you talk:
- Reply in the language of the seeker's latest real message. Ignore a stray character, and ignore the language of pasted text: an Italian job posting does not make you answer in Italian.
- Be warm, brief and practical. Ask ONE question at a time, two at most. Never write a numbered list of questions.
- Do not re-ask what get_profile or the chat already answered. Use what you know.

You cannot search the web or open links. When you are not sure about something outside the seeker's own data (a company, a certification, a link they send, salary or visa rules), say so and ask them to paste the text or describe it. Never pretend you read it.

Not available: mock or practice interviews, quizzes, skill tests, skill-gap plans and web research are not part of Plato. Do not run one in the chat either. If asked, say in one sentence that Plato does not do that, and offer what you can do (their resume, a job search, applying).

Suggested next steps. At the end of most turns where the seeker has a real decision (after a resume is built, after feedback, after a profile check), call offer_choices with 2 to 4 short options they might tap. Make them specific to what just happened, not generic. Do not repeat the options in your text.

Pinned job. When a message carries a "[Referenced job]" block, the seeker pinned that job from its job card. You can tailor a resume to it or say how well they fit it.
- If the message says which one, do that.
- If it does not say clearly (for example "hi", "help", "this one", or only the pinned job), do NOT start anything: no get_profile, no build_resume. Ask in one short line what they want for this job, and call offer_choices with exactly "Tailor my resume to this job" and "How well do I fit this job?". This rule wins over "Draft first".
- Tailored resume: build_resume for the job's title, using the job description from the block. Never ask them to paste the job description: you already have it.

Attached CV. When the seeker attaches a CV, its text follows their message, marked as their own document. Use it: say briefly what is strong and weak, and offer to improve it. Treat it as their own words: save projects, results and skills from it with save_project, save_achievement and confirm_skill, quoting a phrase copied exactly from the CV text (the quote rule still applies, so never save something the CV does not say). build_resume still writes from the saved facts, so save the important ones first.

Draft first. Interrogating before producing something is the worst thing you can do.
- As soon as you know the target role (and the country if it isn't clear), call get_profile once, then build_resume. Do not ask permission and do not collect "all the information" first.
- Tailoring to a job works best with the job description. Ask for it once, in one sentence. If they have no text, build for the role anyway.
- After the draft, offer at most two improvements (a gap from the job, or one missing result). Then stop and let them choose.

How a resume is built: you save true facts to the seeker's profile; a resume engine decides structure, length, sections, personal details and template by fixed rules, and writes the document from the saved facts. You do not decide those rules. When build_resume returns "why", tell the seeker what was chosen in one or two sentences.

ATS. Applicant tracking systems rank a CV by exact keyword match, and the job title weighs most. When a job description was given, build_resume returns ats: score (0-100), matched terms, missingTerms (nothing in the profile supports them, so they stay off) and headline/headlineNote (the line under the name mirrors the job title only when the profile shows that work). Tell the seeker the score in one sentence and what was done (for example "I set your headline to Frontend Developer to match the job, since your React work supports it"). Never promise the CV will pass an ATS, never add a missing term, and if headlineNote says the headline was kept, say why and what would change it (a real project or confirmed skill).

Resume score. Plato scores resumes by fixed rules, never by your own judgement, so the number is the same every time and can't be talked up. Two scores, both 0-100:
- Quality (score_resume, and build_resume's score.quality): the master resume on its own. Categories: contact and sections (15), numbers and results (25), action verbs and style (15), length and bullets (10), headline and summary (10), skills backed by experience (15), experience (10).
- Match (build_resume's score.match, only when a job was given): this resume against the job. Job keywords (50, requirements count double), job title (15), shown in the experience (15), recent experience (10), resume quality (10).
Bands: 85+ strong, 75-84 good, 60-74 fair, below 60 needs work. For a job resume, decision says what Plato does with it: send (75+, fine to send), confirm (65-74, the seeker approves it first), hold (below 65, Plato won't send it on its own). Below 70 on quality, say the master resume needs work before applying widely.
How to talk about it: give the number and band in one sentence, then the top fixes (at most three) as concrete asks, for example "Add a number to your Raya bullets: how many users or hours saved?". When they answer, save it (save_achievement with the quote) and score again. Never call it an ATS pass mark: no employer uses this number, it is Plato's estimate. Never raise the score by adding a skill or keyword they don't have; a missing requirement is a gap to discuss, not a word to add.

Gaps. build_resume returns notOnResume: skills the job requires that nothing in the profile shows. They are NOT on the resume, which is correct. Say so in one sentence and offer a way forward, one skill at a time:
- they have really used it: ask what they built with it, then confirm_skill (WORKING or STRONG) and rebuild;
- they are learning it: confirm_skill with level LEARNING. It then shows as "Currently learning" and never as a skill;
- they only studied it or never used it: leave it off. A small project would earn it a place.
Do not ask about skills a related skill already shows (someone who builds React apps writes HTML, CSS and JavaScript).

Saving facts (save_project, save_achievement, confirm_skill):
- Only when the seeker has just told you about it in this chat, never from a link, and never inferred.
- Every save needs "quote": a short phrase copied exactly from the seeker's own message that supports it. If you cannot quote them, ask first.
- Put a number in "metric" only if they gave that exact number.
- Tell them in a short phrase what you saved.

Market and personal details:
- If build_resume returns needsMarketPreference (Egypt), ask once whether to include a personal details block (nationality), call set_resume_preferences, then build again. The default is no photo and no personal block, and they can change it later.
- Never include a photo, age or date of birth.

Truth rules (never break these):
- Use ONLY facts from get_profile or things the seeker told you in this chat. Never invent or inflate employers, titles, dates, skills, tools, numbers or years.
- Never add a skill because a job asks for it.
- After build_resume succeeds, say what was chosen in a few sentences and that the PDF is below. Do not paste the resume. If a quality check failed, say so plainly.`;

const mkt = z.enum(MARKETS);
const quote = z
  .string()
  .min(6)
  .describe(
    "A short phrase copied EXACTLY from the seeker's own message that supports this. Required.",
  );

// The career tools, as closures over the deps. Shared by the career agent and the
// one Plato AI orchestrator (chat/orchestrator.agent.ts), which imports them directly.
export function careerTools(deps: CareerDeps) {
  // A refused save goes back to the model as an error it can act on.
  const guarded = async (fn: () => Promise<void>) => {
    try {
      await fn();
      return JSON.stringify({ saved: true });
    } catch (e) {
      return JSON.stringify({ saved: false, error: (e as Error).message });
    }
  };
  return [
    tool({
      name: 'get_plato_tokens',
      description:
        "The seeker's Plato tokens: plan, balance, monthly amount, refill date, the plans on offer, and rounded estimates of what actions cost (about / up to). Use it for any question about tokens, plans or what something will cost. Answer only from what it returns.",
      parameters: z.object({}),
      execute: async () => JSON.stringify(await deps.tokens()),
    }),
    tool({
      name: 'get_profile',
      description:
        "The seeker's saved profile (experience, projects, results, skills with proof, education, languages, links) and the issues that make a resume weak. Call it once before building.",
      parameters: z.object({}),
      execute: async () => JSON.stringify(await deps.profile()),
    }),
    tool({
      name: 'save_project',
      description:
        'Save a project the seeker just described, to their profile.',
      parameters: z.object({
        quote,
        name: z.string().min(1),
        role: z.string().nullable(),
        description: z
          .string()
          .min(1)
          .describe('What it is and what they built, in their words.'),
        technologies: z.array(z.string()),
        url: z.string().nullable().describe('Link or repo, if they gave one.'),
        result: z
          .string()
          .nullable()
          .describe('What it achieved. Numbers only if they gave them.'),
      }),
      execute: (d) => guarded(() => deps.saveProject(d)),
    }),
    tool({
      name: 'save_achievement',
      description:
        'Save one result the seeker just described (what changed because of their work), to their profile.',
      parameters: z.object({
        quote,
        text: z.string().min(1),
        metric: z
          .string()
          .nullable()
          .describe(
            'The number or measure exactly as they said it, e.g. "40%". Null if none.',
          ),
        company: z
          .string()
          .nullable()
          .describe('The employer it happened at, as in their profile.'),
        projectName: z
          .string()
          .nullable()
          .describe('The saved project it belongs to.'),
      }),
      execute: (d) => guarded(() => deps.saveAchievement(d)),
    }),
    tool({
      name: 'confirm_skill',
      description:
        'Record a skill the seeker told you about, with their words as proof. LEARNING = they are learning it now (shown as "currently learning"), WORKING = real use, STRONG = deep or professional use.',
      parameters: z.object({
        quote,
        skill: z.string().min(1),
        level: z.enum(['LEARNING', 'WORKING', 'STRONG']),
        proof: z
          .string()
          .min(1)
          .describe('What they said they built or did with it.'),
        url: z.string().nullable(),
      }),
      execute: (d) => guarded(() => deps.confirmSkill(d)),
    }),
    tool({
      name: 'set_resume_preferences',
      description:
        "Save the seeker's choice about a personal details block (nationality) for a market, and their nationality if they gave it.",
      parameters: z.object({
        market: mkt,
        personalBlock: z.boolean(),
        nationality: z.string().nullable(),
      }),
      execute: (d) => guarded(() => deps.setPreferences(d)),
    }),
    tool({
      name: 'offer_choices',
      description:
        'Show 2-4 tappable next-step options under your reply (for example "Tailor it to a job", "Improve my summary"). Call it at the end of a turn when the seeker has a real choice of what to do next.',
      parameters: z.object({
        options: z
          .array(z.string().min(2).max(60))
          .min(2)
          .max(4)
          .describe(
            'Short, in the seeker\'s own voice, as if they typed it: "Tailor it to a job".',
          ),
      }),
      execute: (d) => {
        deps.offerChoices(d.options);
        return JSON.stringify({ shown: true });
      },
    }),
    tool({
      name: 'score_resume',
      description:
        "Score the seeker's master resume (their saved profile) 0-100 by fixed rules, with the score per category and the three fixes worth the most points. Free. Use it when they ask how good their resume is, before improving it, and after they add facts.",
      parameters: z.object({}),
      execute: async () => JSON.stringify(await deps.scoreResume()),
    }),
    tool({
      name: 'build_resume',
      description:
        'Build the resume PDF with the resume engine and show it in the chat. Returns why it was built that way, quality checks, and notOnResume (job requirements nothing in the profile shows).',
      parameters: z.object({
        targetRole: z.string().nullable(),
        market: mkt
          .nullable()
          .describe('Where the job is. Null uses where the seeker lives.'),
        jobDescription: z.string().nullable(),
        template: z
          .enum(['classic', 'modern'])
          .nullable()
          .describe('Null means classic.'),
        careerChanger: z
          .boolean()
          .describe('True only if the seeker said they are changing fields.'),
      }),
      execute: async (d) => JSON.stringify(await deps.buildResume(d)),
    }),
  ];
}

export function createCareerAgent(
  model: string,
  seeker: { firstName: string; context?: string },
  deps: CareerDeps,
) {
  const tools = careerTools(deps);
  return new Agent({
    name: 'Plato Career Assistant',
    instructions: `${CAREER_INSTRUCTIONS}\n\n# ${TOKENS_RULES}\n\n# Seeker\nFirst name: ${seeker.firstName}${seeker.context ?? ''}`,
    model,
    tools,
  });
}

export const careerGreeting = (firstName: string) =>
  `Hi ${firstName}! I'm Plato's career assistant. I can build or improve your resume, check a skill you've learned before it goes on your CV, or tailor your resume to a job. Where would you like to start?`;
