import { JsonLd } from "@/components/json-ld"
import { COMPANY_SITE, pageMeta, SITE } from "@/lib/site"
import { SUPPORT_EMAIL } from "@/lib/support"
import "./landing.css"
import { LOGIN, PRIVACY, SEARCH, SECURITY, SIGNUP, TERMS } from "./_lp/links"
import { AlertsMock, ApplicationsMock, ApplyLogMock, AskMock, CareerMock, PaletteMock, ProfileMock, ResultsMock, SearchMock, TokensMock } from "./_lp/mocks"
import { Beams, Closing, Faq, FAQ_HOME, Marquee, Plans, Rules } from "./_lp/sections"
import { SCard, Stack } from "./_lp/stack"
import { Logo, Nav } from "./_lp/nav"
import { Motion } from "./_lp/motion"

// The job-seeker landing: what signed-out visitors see at jobs.platohiring.com/ (proxy.ts rewrites / here when there
// is no session). One page, two ways in: try a first search from the CV (the main road, every section leads back to
// it) or log in. Moved from plato-landing's home, which becomes the company site.
export const metadata = pageMeta({
  title: "AI Job Search in Egypt, Saudi Arabia & UAE | Plato",
  description: "Upload your CV and see the jobs that match it in Egypt, Saudi Arabia and the UAE. Plato tailors your CV and applies for you. First search is free.",
  path: "/",
  keywords: ["AI job search", "auto apply to jobs", "AI job application", "CV job match", "tailored CV", "AI cover letter", "jobs in Egypt", "jobs in Saudi Arabia", "jobs in UAE", "jobs in Cairo", "jobs in Riyadh", "jobs in Dubai"],
})

const ORG = `${COMPANY_SITE}/#organization`
const GRAPH = [
  { "@type": "Organization", "@id": ORG, name: "Plato", url: `${COMPANY_SITE}/`, logo: `${COMPANY_SITE}/logo.png` },
  { "@type": "WebSite", "@id": `${SITE}/#website`, name: "Plato Job Seeker", alternateName: "Plato", url: `${SITE}/`, inLanguage: "en", publisher: { "@id": ORG } },
  {
    "@type": "WebApplication",
    "@id": `${SITE}/#app`,
    name: "Plato Job Seeker",
    url: `${SITE}/`,
    description: "AI job search that matches jobs to your CV, tailors a CV and cover letter for each one, and applies to the jobs you pick.",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    browserRequirements: "Applying uses the Plato extension for Google Chrome",
    areaServed: ["Egypt", "Saudi Arabia", "United Arab Emirates"].map((name) => ({ "@type": "Country", name })),
    offers: { "@type": "Offer", name: "Free plan", price: "0", priceCurrency: "USD" },
    publisher: { "@id": ORG },
  },
  { "@type": "FAQPage", "@id": `${SITE}/#faq`, mainEntity: FAQ_HOME.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })) },
]

const COUNTRIES: [string, string][] = [
  ["Jobs in Egypt", "Office, hybrid and remote roles in Cairo, Giza, Alexandria and across the country, from Egyptian companies and international employers hiring there."],
  ["Jobs in Saudi Arabia", "Openings in Riyadh, Jeddah, Dammam and the rest of the Kingdom, read from LinkedIn and from employers' own career sites."],
  ["Jobs in the UAE", "Roles in Dubai, Abu Dhabi, Sharjah and the other emirates, on-site, hybrid or remote, ranked against your CV."],
]

export default function Welcome() {
  return (
    <div className="lp">
      <JsonLd graph={GRAPH} />
      <Motion />
      <Nav />
      <main>
        <header className="hero" id="top">
          <Beams />
          <div className="hero-center">
            <span className="badge">
              <b>Free</b>First search, no account
            </span>
            <h1>
              Upload your CV. <span className="grad">See the jobs that fit you.</span>
            </h1>
            <p className="sub">Plato is an AI job search for Egypt, Saudi Arabia and the UAE. It finds the open jobs that match your CV, tailors your CV to each one, and applies to the ones you pick.</p>
            <div className="cta">
              <a className="btn white lg" href={SEARCH}>
                Find jobs from your CV
              </a>
              <a className="btn ghost-dark lg" href={LOGIN}>
                Log in
              </a>
            </div>
            <p className="sub" style={{ marginTop: 18, fontSize: 13.5 }}>
              Your first search is free and needs no account. Sign up later and your CV and results come with you.
            </p>
          </div>
          <div className="stats" aria-label="Plato in numbers">
            <span>Countries covered</span>
            <span className="num">3</span>
            <span>Jobs per batch, up to</span>
            <span className="num">10</span>
            <span>Submit presses per job</span>
            <span className="num">1</span>
            <span>Free tokens every month</span>
            <span className="num">1,000</span>
          </div>
        </header>

        <Marquee />

        <section className="sec" id="try" style={{ paddingTop: 60, paddingBottom: 0 }}>
          <div className="wrap">
            <div className="center">
              <span className="eyebrow">Try it now</span>
              <h2 className="h2">Your first search takes a minute and no account.</h2>
            </div>
            <div className="steps4 three">
              {[
                ["1", "Upload your CV", "PDF or DOCX. Plato reads your roles, skills and experience."],
                ["2", "Plato finds matching jobs", "From LinkedIn and employers' career sites, for the roles in your CV, in the country you choose."],
                ["3", "See your best matches", "Your two best matches are free. Sign up to see every job and apply."],
              ].map(([n, t, d]) => (
                <div key={n}>
                  <span className="n num">{n}</span>
                  <h3>{t}</h3>
                  <p>{d}</p>
                </div>
              ))}
            </div>
            <div className="center" style={{ marginTop: 32 }}>
              <div className="cta">
                <a className="btn white lg" href={SEARCH}>
                  Find jobs from your CV
                </a>
              </div>
            </div>
          </div>
        </section>

        <section className="sec" id="story" style={{ paddingTop: 60 }}>
          <div className="wrap">
            <Stack
              head={
                <>
                  <span className="eyebrow">How it works, with an account</span>
                  <h2 className="h2" style={{ maxWidth: "18ch" }}>
                    From your CV to the site&apos;s own &ldquo;Thanks for applying&rdquo;.
                  </h2>
                </>
              }
            >
              <SCard i={0} step="01 / Your CV" title="Your profile, from your CV." text="Plato reads your CV once: roles, skills, experience, work rights. It asks only for what's missing, and keeps your preferences for every search." tags={["Upload CV", "Only what's missing", "Preferences"]}>
                <ProfileMock />
              </SCard>
              <SCard i={1} step="02 / Search" title="One search, every match." text="Jobs from LinkedIn and employers' own career sites in Egypt, Saudi Arabia and the UAE. New jobs come in every night, closed ones go, and duplicates are merged into one card." tags={["LinkedIn", "Career sites", "No duplicates"]}>
                <SearchMock />
              </SCard>
              <SCard i={2} step="03 / Rank" title="A match score for every job." text="Plato compares each job with your roles, skills and experience, and shows what matched. Excellent and Strong matches come first." tags={["Match score", "What matched", "Best first"]}>
                <ResultsMock />
              </SCard>
              <SCard i={3} step="04 / Apply" title="It applies to jobs for you." text="Pick up to ten and press Start. Each job opens in a tab you can see; Plato fills the form from your profile and presses Submit once. If the site needs an account, it can create one." tags={["Your tabs", "One Submit", "Up to 10 at once"]}>
                <ApplyLogMock />
              </SCard>
              <SCard i={4} step="05 / Ask" title="It asks, it doesn't guess." text="A question your profile can't answer comes to you: Yes or No, a choice, or your own words. Your answer is saved for the next form." tags={["Yes / No", "Choices", "Saved answers"]}>
                <AskMock />
              </SCard>
              <SCard i={5} step="06 / Track" title="Sent means confirmed." text="An application counts as sent only when the site's own confirmation is on the page, or when you confirm it. Every one shows what Plato filled in." tags={["Site-confirmed", "Needs you", "What Plato sent"]}>
                <ApplicationsMock />
              </SCard>
            </Stack>
            <div className="center" style={{ marginTop: 48 }}>
              <div className="cta">
                <a className="btn white lg" href={SEARCH}>
                  Start with your CV
                </a>
              </div>
            </div>
          </div>
        </section>

        <section className="sec paper" id="inside">
          <div className="wrap">
            <div className="center">
              <span className="eyebrow">Inside your account</span>
              <h2 className="h2">Everything between the search and the interview.</h2>
              <p className="lead">Your matches, your applications, a CV for each job and job alerts, in one place.</p>
            </div>
            <div className="bento">
              <div className="tile w6 two">
                <div>
                <h3>A tailored CV for each job</h3>
                <p>Build your CV from your profile as a PDF, tailor it to the keywords in the job post, and get a cover letter to go with it.</p>
                </div>
                <div className="ui">
                  <CareerMock />
                </div>
              </div>
              <div className="tile w3">
                <h3>Job alerts that never spam</h3>
                <p>Follow companies and hear when they post a job in your line of work. Daily, every three days or weekly. No empty emails.</p>
                <div className="ui">
                  <AlertsMock />
                </div>
              </div>
              <div className="tile w3">
                <h3>Tokens you can see</h3>
                <p>One balance for search, CVs and applying, and where each token went.</p>
                <div className="ui">
                  <TokensMock />
                </div>
              </div>
              <div className="tile w6 two">
                <div>
                  <h3>Ask Plato from any page</h3>
                  <p style={{ marginTop: 10 }}>
                    Press <span className="kbd">⌘K</span> or <span className="kbd">Ctrl K</span>. Jump to a page, start a search, or ask Plato to do something in plain words.
                  </p>
                </div>
                <PaletteMock />
              </div>
            </div>
          </div>
        </section>

        <section className="sec" id="countries">
          <div className="wrap">
            <span className="eyebrow">Where it works</span>
            <h2 className="h2" style={{ maxWidth: "18ch" }}>Jobs in Egypt, Saudi Arabia and the UAE.</h2>
            <div className="steps4 three">
              {COUNTRIES.map(([t, d]) => (
                <div key={t}>
                  <h3 style={{ marginTop: 0 }}>{t}</h3>
                  <p>{d}</p>
                </div>
              ))}
            </div>
            <div className="center" style={{ marginTop: 32 }}>
              <div className="cta">
                <a className="btn white lg" href={SEARCH}>
                  Find jobs in your country
                </a>
              </div>
            </div>
          </div>
        </section>

        <Rules />

        <section className="sec" id="pricing" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <div className="center">
              <span className="eyebrow">Pricing</span>
              <h2 className="h2">Spend your time on interviews, not on forms.</h2>
              <p className="lead">Searching, ranking, CVs and applying use tokens; plans refill every month. Every feature is on every plan, and top-ups never expire. Your first search needs no account at all.</p>
            </div>
            <Plans />
          </div>
        </section>

        <section className="sec" id="faq" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <span className="eyebrow">Questions</span>
            <h2 className="h2" style={{ maxWidth: "20ch" }}>Questions about finding a job with AI.</h2>
            <Faq items={FAQ_HOME} />
          </div>
        </section>

        <Closing />
      </main>

      <footer className="foot">
        <div className="wrap">
          <div className="foot-grid">
            <div>
              <a className="brand" href="#top">
                <Logo />
                Plato Job Seeker
              </a>
              <p>AI job search for Egypt, Saudi Arabia and the UAE. It finds the jobs that match your CV and applies to the ones you pick.</p>
            </div>
            <div>
              <h4>Product</h4>
              <a href="#story">How it works</a>
              <a href="#inside">Features</a>
              <a href="#countries">Jobs by country</a>
              <a href="#pricing">Pricing</a>
              <a href="#faq">FAQ</a>
            </div>
            <div>
              <h4>Trust</h4>
              <a href={SECURITY}>Rules and data</a>
              <a href={PRIVACY}>Privacy policy</a>
              <a href={TERMS}>Terms of service</a>
            </div>
            <div>
              <h4>Start</h4>
              <a href={SEARCH}>Find jobs from your CV</a>
              <a href={SIGNUP}>Create account</a>
              <a href={LOGIN}>Log in</a>
              {SUPPORT_EMAIL && <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>}
            </div>
          </div>
          <div className="foot-bottom">
            <span>© 2027 Plato Job Seeker · <a href={COMPANY_SITE} style={{ display: "inline" }}>About Plato</a></span>
            <span>Made for job seekers who&apos;d rather interview than fill forms.</span>
            <span>This service uses the ESCO classification of the European Commission.</span>
          </div>
        </div>
      </footer>
    </div>
  )
}
