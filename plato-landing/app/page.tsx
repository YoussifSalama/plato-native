import { APP, CONTACT, PRIVACY } from "@/components/links";
import { Beams, Closing } from "@/components/sections";
import { JsonLd, pageMeta, SITE } from "@/components/seo";

export const metadata = pageMeta({
  title: "Plato | AI Job Search and Hiring in Egypt, KSA & UAE",
  description: "Plato matches people and jobs in Egypt, Saudi Arabia and the UAE. Job seekers upload a CV, see matching jobs and apply with AI. Employers: coming soon.",
  path: "/",
  keywords: ["Plato hiring", "AI hiring platform", "AI job search", "recruitment in Egypt", "recruitment in Saudi Arabia", "recruitment in UAE", "jobs in Egypt", "jobs in Saudi Arabia", "jobs in UAE"],
});

const FAQ: [string, string][] = [
  ["What is Plato?", "Plato is a hiring and job search company for Egypt, Saudi Arabia and the UAE. Its first product, Plato Job Seeker, finds the jobs that match your CV and applies to the ones you pick. Plato for employers is being built."],
  ["Who can use Plato today?", "Anyone looking for a job in Egypt, Saudi Arabia or the UAE. The first search needs no account: upload a CV and see your best matches in about a minute."],
  ["When is Plato for employers coming?", `It is in development and has no date yet. If you hire and want to hear first, write to ${CONTACT}.`],
  ["Is my CV safe with Plato?", "Your CV is kept in private storage and is sent to an employer only when you apply to their job. Plato does not sell data or show ads."],
];

const ORG = `${SITE}/#organization`;
const GRAPH = [
  { "@type": "Organization", "@id": ORG, name: "Plato", url: `${SITE}/`, logo: `${SITE}/logo.png`, email: CONTACT, description: "Hiring and job search for Egypt, Saudi Arabia and the UAE.", areaServed: ["Egypt", "Saudi Arabia", "United Arab Emirates"].map((name) => ({ "@type": "Country", name })) },
  { "@type": "WebSite", "@id": `${SITE}/#website`, name: "Plato", url: `${SITE}/`, inLanguage: "en", publisher: { "@id": ORG } },
  { "@type": "FAQPage", "@id": `${SITE}/#faq`, mainEntity: FAQ.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })) },
];

// platohiring.com, the company site: what Plato is, the job-seeker product (jobs.platohiring.com), and Plato for
// employers, which comes here later. Say only what is true today.
export default function Home() {
  return (
    <main>
      <JsonLd graph={GRAPH} />
      <header className="hero" id="top">
        <Beams />
        <div className="hero-center">
          <span className="badge"><b>Soon</b>Plato for employers</span>
          <h1>Hiring and job search, <span className="grad">done in the open</span>.</h1>
          <p className="sub">Plato matches people and jobs in Egypt, Saudi Arabia and the UAE. Looking for a job? Upload your CV, see the jobs that fit you, and let Plato apply.</p>
          <div className="cta"><a className="btn white lg" href={APP}>Find a job with Plato</a></div>
        </div>
      </header>

      <section className="sec" id="job-seekers">
        <div className="wrap">
          <span className="eyebrow">For job seekers</span>
          <h2 className="h2" style={{ maxWidth: "18ch" }}>An AI job search that starts from your CV.</h2>
          <div className="steps4">
            {[
              ["1", "Upload your CV", "PDF or Word. Plato reads your roles, skills and experience."],
              ["2", "See matching jobs", "From LinkedIn and employers' own career sites, each with a match score."],
              ["3", "Get a CV for each job", "Tailored to the job post, with a cover letter to go with it."],
              ["4", "Let Plato apply", "It fills the applications you pick and asks when it needs you."],
            ].map(([n, t, d]) => <div key={n}><span className="n num">{n}</span><h3>{t}</h3><p>{d}</p></div>)}
          </div>
          <div className="cta" style={{ marginTop: 32 }}><a className="btn white lg" href={`${APP}/search`}>Find jobs from your CV</a></div>
        </div>
      </section>

      <section className="sec paper" id="employers">
        <div className="wrap">
          <div className="center">
            <span className="eyebrow">For employers · coming soon</span>
            <h2 className="h2">Hiring that starts from the right people.</h2>
            <p className="lead">We&apos;re building Plato for employers in Egypt, Saudi Arabia and the UAE. Want to hear first when it opens? Write to <a href={`mailto:${CONTACT}`} style={{ textDecoration: "underline" }}>{CONTACT}</a>.</p>
          </div>
        </div>
      </section>

      <section className="sec" id="faq">
        <div className="wrap">
          <span className="eyebrow">Questions</span>
          <h2 className="h2" style={{ maxWidth: "18ch" }}>What people ask about Plato.</h2>
          <div className="faq">{FAQ.map(([q, a], i) => <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>)}</div>
          <p className="lead">More on your data: <a href="/security/" style={{ textDecoration: "underline" }}>the rules Plato follows</a> and the <a href={PRIVACY} style={{ textDecoration: "underline" }}>privacy policy</a>.</p>
        </div>
      </section>

      <Closing />
    </main>
  );
}
