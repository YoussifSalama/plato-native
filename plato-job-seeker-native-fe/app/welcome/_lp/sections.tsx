import type { ReactNode } from "react";
import { SEARCH, SOURCES } from "./links";
export { Plans } from "./plans";

export function Beams({ n = 4 }: { n?: number }) {
  return <>{["b1", "b2", "b3", "b4"].slice(0, n).map((b) => <span key={b} className={`beam ${b}`} aria-hidden />)}</>;
}

export function PageHero({ eyebrow, title, sub, children }: { eyebrow: string; title: ReactNode; sub: string; children?: ReactNode }) {
  return (
    <header className="hero short">
      <Beams n={3} />
      <div className="hero-center page-head" style={{ paddingBottom: 0 }}>
        <span className="badge"><b>Plato</b>{eyebrow}</span>
        <h1>{title}</h1>
        <p className="sub">{sub}</p>
        {children}
      </div>
    </header>
  );
}

export function Marquee() {
  const row = [...SOURCES, ...SOURCES];
  return (
    <div className="marquee" aria-label="Job sources Plato searches">
      <div className="lbl">Jobs from LinkedIn and employers&apos; own career sites</div>
      <div className="track">
        {row.map(([n, c], i) => <span className="src" key={i}><i style={{ background: c }}>{n[0]}</i>{n}</span>)}
      </div>
    </div>
  );
}

export const RULES: [string, string][] = [
  ["Only the jobs you picked", "Plato applies to the jobs you chose, up to ten in a batch, and nothing else."],
  ["One Submit per application", "The limit is enforced in the extension's code, not left to the AI. One press, then it moves on."],
  ["Human checks stay yours", "When a site asks you to prove you're human, Plato stops and tells you which tab."],
  ["It asks instead of guessing about you", "A question your CV and profile can't answer comes to you. Your answer is saved for next time."],
  ["Sent means confirmed", "An application counts as sent only when the site's own confirmation is on the page, or when you confirm it."],
  ["The extension talks only to Plato", "Its network access is fixed to Plato's server in its security policy. No analytics, no third-party code."],
];

export function Rules({ title = "The rules Plato follows on every application." }: { title?: string }) {
  return (
    <section className="sec">
      <div className="wrap">
        <span className="eyebrow">Rules</span>
        <h2 className="h2" style={{ maxWidth: "16ch" }}>{title}</h2>
        <div className="rules">{RULES.map(([b, s]) => <div key={b}><b>{b}</b><span>{s}</span></div>)}</div>
      </div>
    </section>
  );
}

export function Faq({ items }: { items: [string, string][] }) {
  return <div className="faq">{items.map(([q, a], i) => <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>)}</div>;
}

export function Closing({ title = "Start with your CV." }: { title?: string }) {
  return (
    <section className="sec">
      <div className="closing">
        <Beams n={2} />
        <span className="eyebrow">Free first search</span>
        <h2 className="h2">{title}</h2>
        <p className="lead" style={{ marginInline: "auto" }}>Upload it and see the jobs that fit you. No account needed; sign up later and your CV and results come with you.</p>
        <div className="cta"><a className="btn white lg" href={SEARCH}>Find jobs from your CV</a><a className="btn text" href="#story">See how it works</a></div>
      </div>
    </section>
  );
}

export const FAQ_HOME: [string, string][] = [
  ["What is Plato?", "Plato is an AI job search for Egypt, Saudi Arabia and the UAE. It reads your CV, finds the open jobs that match it, writes a CV and cover letter for each job, and applies to the ones you pick."],
  ["Do I need an account to try it?", "No. Upload your CV and Plato runs a first search for the roles in it. You see your two best matches; create a free account to see all of them and apply. Your CV and the search come with you."],
  ["Where do the jobs come from?", "LinkedIn and employers' own career sites. Plato checks them every night, adds new jobs and removes the ones that closed. The same job posted twice shows once."],
  ["Which countries does Plato cover?", "Egypt, Saudi Arabia and the United Arab Emirates, with on-site, hybrid and remote jobs."],
  ["Can AI apply to jobs for me?", "Yes. Pick up to ten jobs and press Start. Plato fills each application from your profile and submits it once. It stops and asks you when a form needs something only you know, and when a site asks for a human check."],
  ["Which sites can it apply on?", "Employers' career sites, including the ones that run on Greenhouse, Lever, Ashby, Workable, SmartRecruiters, BambooHR, Recruitee, Teamtailor, Personio and JazzHR."],
  ["How does the match score work?", "Plato compares each job with the roles, skills and experience in your CV and gives it a score. You see what matched, and the best matches come first."],
  ["Does it create accounts on job sites?", "When a site needs an account to apply, Plato can create one for you if you allow it. It hands over to you for email codes, single sign-on and accounts it didn't create."],
  ["How much does Plato cost?", "The Free plan gives 1,000 tokens a month, with every feature included and no card. Searching, ranking, CVs and applying use tokens. When you need more, top up; tokens you buy never expire."],
];
