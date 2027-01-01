import { SUPPORT_EMAIL } from "@/lib/support"
import { COMPANY_SITE } from "@/lib/site"

// Every word on the landing. Copy rules: jobs come from LinkedIn and employers' own career sites only; never say
// applying is free; numbers on plans come from the live prices (pricing.tsx).

export const LOGIN = "/login"
export const SIGNUP = "/signup"
export const TERMS = `${COMPANY_SITE}/terms/`
export const PRIVACY = `${COMPANY_SITE}/privacy/`
export const SECURITY = `${COMPANY_SITE}/security/`

export const NAV = [
  { label: "How it works", href: "#how" },
  { label: "Pricing", href: "#pricing" },
  { label: "Questions", href: "#questions" },
  { label: "Log in", href: LOGIN },
]

export const APPLIED = [
  ["Nurse", "Dubai"],
  ["Accountant", "Cairo"],
  ["Teacher", "Alexandria"],
  ["Civil Engineer", "Riyadh"],
  ["Graphic Designer", "Giza"],
  ["Sales Manager", "Jeddah"],
  ["Pharmacist", "Abu Dhabi"],
  ["Data Analyst", "Cairo"],
  ["Architect", "Sharjah"],
  ["HR Specialist", "Dammam"],
]

export const FORM_ANSWERS = [
  [
    ["Notice period?", "1 month"],
    ["Expected salary?", "Negotiable"],
    ["Willing to relocate?", "Yes, anywhere"],
    ["Highest degree?", "Bachelor’s"],
    ["Driving licence?", "Yes"],
    ["Years of experience?", "3 to 5"],
    ["Weekends or shifts?", "Sometimes"],
    ["Graduation year?", "2021"],
  ],
  [
    ["Need visa sponsorship?", "No"],
    ["Nationality?", "Egyptian"],
    ["Languages?", "Arabic, English"],
    ["Work travel?", "Up to 25%"],
    ["Military service?", "Completed"],
    ["Own a car?", "Yes"],
    ["References?", "On request"],
    ["Background check?", "That’s fine"],
  ],
]

export const COUNTRIES = [
  { name: "Jobs in Egypt", text: "Cairo, Giza, Alexandria and the rest of the country, from Egyptian companies and international employers hiring there." },
  { name: "Jobs in Saudi Arabia", text: "Riyadh, Jeddah, Dammam and across the Kingdom, from LinkedIn and employers’ own career sites." },
  { name: "Jobs in the UAE", text: "Dubai, Abu Dhabi, Sharjah and the other emirates: on-site, hybrid or remote." },
]

type Question = { ask: string; answer: string; link?: { label: string; href: string } }
export const QUESTIONS: Question[] = [
  { ask: "Does Plato apply without me?", answer: "Only to the jobs you picked. It sends each application once, and stops if a form needs something from you." },
  { ask: "What kind of jobs can it apply to?", answer: "Any kind, in any field: accounting, sales, design, engineering, teaching and more. Full-time, part-time, internships and remote." },
  { ask: "Where do the jobs come from?", answer: "LinkedIn and employers’ own career sites in Egypt, Saudi Arabia and the UAE. New jobs are added every night, and closed ones are removed." },
  { ask: "Do I need an account to try it?", answer: "No. Upload your resume and you see your two best matches. Create a free account to see all of them and let Plato apply. Your resume and results come with you." },
  { ask: "Can I watch what it does?", answer: "Yes. Applications in your browser run in a tab you can see, and Plato keeps a record of what it filled in for every job." },
  { ask: "How much does Plato cost?", answer: "You start on a free plan with 1,000 tokens every month and no card. Searching, tailoring resumes and applying use tokens. Move to a bigger plan or add tokens when you want more done. Paying for 3 months at once costs less." },
  { ask: "Can I cancel?", answer: "Yes, at any time. Your plan stops renewing and works until the end of the time you paid for." },
  { ask: "Where does my data go?", answer: "To the employers you apply to, and to the AI providers that rank jobs and write answers. Nothing is sold, and there are no ads.", link: { label: "See every destination", href: PRIVACY } },
]

export const FOOTER = [
  { title: "Plato", links: [NAV[0], { label: "Countries", href: "#countries" }, NAV[1], { label: "Create account", href: SIGNUP }, NAV[3]] },
  {
    title: "Help",
    links: [
      NAV[2],
      { label: "Delete my data", href: PRIVACY },
      ...(SUPPORT_EMAIL ? [{ label: "Report a problem", href: `mailto:${SUPPORT_EMAIL}` }] : []),
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Terms of service", href: TERMS },
      { label: "Privacy policy", href: PRIVACY },
      { label: "Rules and data", href: SECURITY },
      { label: "About Plato", href: COMPANY_SITE },
    ],
  },
]

export const NOTICES = [
  ["No job is guaranteed.", "Plato is not the employer for the jobs it finds. Applying does not guarantee a reply, an interview or a job."],
  ["You apply in your own name.", "You are responsible for your resume and answers being true. Plato uses AI, which can make mistakes, so please check them."],
  ["Other companies.", "Employers and job sites are not partners of Plato and do not endorse it. Their names and logos belong to them, and their own rules apply."],
  ["Payments.", "Stripe handles payments. Plans renew until you cancel. Nothing here takes away the rights the law gives you."],
]
