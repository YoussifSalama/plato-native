import type { Viewport } from "next"
import { cn } from "cn"
import { JsonLd } from "@/components/json-ld"
import { FormDemo } from "@/components/site/form-demo"
import { Boat, OliveTree, Plane, Sea, SiteLogo, Temple } from "@/components/site/scene"
import { Initial, pill, Strip, Tick } from "@/components/site/ui"
import { UploadButton } from "@/components/site/upload-button"
import { COMPANY_SITE, pageMeta, SITE } from "@/lib/site"
import { SUPPORT_EMAIL } from "@/lib/support"
import { APPLIED, COUNTRIES, FOOTER, FORM_ANSWERS, NOTICES, PRIVACY, QUESTIONS, TERMS } from "./content"
import { Header } from "./header"
import { Pricing } from "./pricing"

// The job-seeker landing: what signed-out visitors see at jobs.platohiring.com/ (proxy.ts rewrites / here when there
// is no session). The business owner's design (Jan 2027). Every upload button picks the file here and /search takes it on.
export const metadata = pageMeta({
  title: "AI Job Search in Egypt, Saudi Arabia & UAE | Plato",
  description: "Upload your resume (CV) and see the jobs that match it in Egypt, Saudi Arabia and the UAE. Plato tailors it to each job, fills in the forms and applies.",
  path: "/",
  keywords: ["AI job search", "auto apply to jobs", "AI job application", "CV job match", "tailored CV", "AI cover letter", "jobs in Egypt", "jobs in Saudi Arabia", "jobs in UAE", "jobs in Cairo", "jobs in Riyadh", "jobs in Dubai"],
})

export const viewport: Viewport = { themeColor: "#4db8f7" }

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
  { "@type": "FAQPage", "@id": `${SITE}/#faq`, mainEntity: QUESTIONS.map((q) => ({ "@type": "Question", name: q.ask, acceptedAnswer: { "@type": "Answer", text: q.answer } })) },
]

function AgreeNote() {
  return (
    <p className="mx-auto mt-[18px] max-w-[420px] text-center text-[15px] leading-[1.6] text-balance [&_a]:underline">
      See your matching jobs before you sign up. By uploading, you agree to our <a href={TERMS}>Terms</a> and <a href={PRIVACY}>Privacy policy</a>.
    </p>
  )
}

function Hero() {
  return (
    <section id="top" className="px-3.5 pt-3.5">
      <div className="relative min-h-[860px] overflow-hidden rounded-[40px] bg-day max-md:min-h-[930px]">
        <div aria-hidden>
          <Sea className="bottom-[100px]" />
          <Boat className="bottom-[178px] left-[28%] max-md:hidden" />
          <OliveTree className="bottom-[88px] left-[1.5%] w-[clamp(170px,23vw,330px)] max-md:hidden" />
          <Temple className="right-0 bottom-[104px] w-[clamp(128px,26vw,372px)]" />
          <div className="absolute inset-x-0 bottom-0 h-28 bg-terrace" />
          <Plane className="top-[17%] left-[14%] w-[92px] max-md:hidden" />
          <Plane move="late" className="top-[13%] right-[30%] w-[58px]" />
          <Plane move="fly" className="bottom-[170px] left-[20%] w-[74px]" />
        </div>
        <div className="relative flex flex-col items-center px-6 pt-[168px] text-center">
          <h1 className="text-[clamp(46px,7.4vw,104px)] leading-[.98] font-bold tracking-[-.055em]">
            Pick the jobs.
            <br />
            Plato applies.
          </h1>
          <p className="mt-[26px] max-w-[500px] text-xl leading-normal font-medium text-balance">It tailors your resume, fills in every form and sends it. You get your evenings back.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <UploadButton size="large">Upload your resume</UploadButton>
            <a href="#how" className={pill({ tone: "white", size: "large" })}>
              See how it works
            </a>
          </div>
          <AgreeNote />
        </div>
        <div className="absolute inset-x-0 bottom-[30px]">
          <Strip>
            {APPLIED.map(([role, city], i) => (
              <div key={role} className="flex items-center gap-[11px] rounded-full bg-white py-[9px] pr-3 pl-2.5 text-base whitespace-nowrap shadow-[0_10px_24px_-12px_#0a3c7880]">
                <Initial name={role} index={i} className="size-[38px] rounded-full text-base" />
                <span>
                  <strong>{role}</strong> in {city}
                </span>
                <span className="rounded-full bg-primary-soft px-[13px] py-1.5 text-[15px] leading-normal font-bold text-[#1f4dbb]">Applied</span>
              </div>
            ))}
          </Strip>
        </div>
      </div>
    </section>
  )
}

function FormAnswers() {
  return (
    <section className="pt-[140px]">
      <div className="px-6 text-center">
        <h2 className="mx-auto max-w-[900px] type-site-title">Every form asks the same things. Answer them once.</h2>
        <p className="mx-auto mt-[22px] max-w-[560px] text-[19px] text-balance text-text-secondary">If a form asks something new that only you know, Plato asks you and remembers your answer for the next one.</p>
      </div>
      <div className="mt-[34px]">
        {FORM_ANSWERS.map((row, i) => (
          <Strip key={i} seconds={i ? 72 : 60} back={i === 1} className="-mb-[18px] pt-2 pb-[26px]">
            {row.map(([ask, say]) => (
              <div key={ask} className="min-w-[230px] rounded-[22px] bg-white px-[22px] py-5 whitespace-nowrap shadow-(--site-lift)">
                <p className="text-[15px] text-text-tertiary">{ask}</p>
                <strong className="mt-[7px] flex items-center justify-between gap-[22px] text-xl tracking-[-.02em]">
                  {say}
                  <Tick />
                </strong>
              </div>
            ))}
          </Strip>
        ))}
      </div>
    </section>
  )
}

const PICKS: [string, string, boolean][] = [
  ["Accountant", "92%", true],
  ["Financial Analyst", "88%", true],
  ["Office Manager", "71%", false],
]
const STEPS = [
  {
    title: "Upload your resume",
    text: "Once. Then tell Plato the roles and places you want.",
    height: "lg:min-h-[230px]",
    picture: <div className="h-[248px] w-[196px] rounded-[14px] bg-paper shadow-[0_18px_36px_-18px_#0a467866]" />,
  },
  {
    title: "Pick the jobs you like",
    text: "Each one has a match score and the reasons behind it.",
    height: "lg:min-h-[320px]",
    picture: PICKS.map(([role, match, on]) => (
      <div key={role} className="flex w-full max-w-[330px] items-center gap-3 rounded-2xl bg-white px-4 py-[15px] text-base leading-normal font-semibold shadow-[0_12px_26px_-16px_#0a467880]">
        <span className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded-[8px] border-2", on ? "border-primary bg-primary" : "border-[#b9c6d3]")}>{on && <Tick size={15} className="text-white" />}</span>
        <span className="min-w-0 flex-1">{role}</span>
        <span className="text-[15px] text-primary">{match}</span>
      </div>
    )),
  },
  {
    title: "Plato applies",
    text: "Up to ten at a time, right in your Chrome browser.",
    height: "lg:min-h-[410px]",
    picture: (
      <div className="flex w-full max-w-[300px] flex-col items-center gap-4 rounded-[20px] bg-white px-[22px] py-[30px] text-center text-xl leading-[1.3] font-semibold tracking-[-.02em] text-balance shadow-[0_18px_36px_-18px_#0a467866]">
        <span className="inline-flex size-[68px] items-center justify-center rounded-full bg-sky">
          <Tick size={36} className="text-white" />
        </span>
        Plato applied to 10 jobs for you
      </div>
    ),
  },
]

function Steps() {
  return (
    <section className="px-3.5 pt-[110px]">
      <div className="overflow-hidden rounded-[40px] bg-[linear-gradient(#4db8f7,#7fcdfa_45%,#cdeeff_80%,#eaf7ff)] pt-[clamp(56px,7vw,96px)]">
        <h2 className="mx-auto max-w-[900px] px-6 text-center type-site-title">You choose the jobs. Plato does the rest.</h2>
        <ol className="mx-auto mt-14 grid max-w-[1180px] grid-cols-1 items-end px-[clamp(12px,2vw,24px)] max-lg:gap-9 max-lg:pb-3 lg:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <div aria-hidden className="flex flex-col items-center gap-3 px-[clamp(14px,2.4vw,34px)] pb-[22px]">
                {s.picture}
              </div>
              <div className={cn("border-t-12 border-white bg-[linear-gradient(90deg,#f7fbff,#e3eef8)] px-[clamp(20px,2.6vw,36px)] pt-[30px] pb-[34px] max-lg:rounded-b-3xl", s.height)}>
                <p aria-hidden className="text-[56px] leading-none font-bold tracking-[-.05em] text-primary">
                  {i + 1}
                </p>
                <h3 className="mt-4 text-[26px] leading-[1.2] font-bold tracking-[-.03em]">{s.title}</h3>
                <p className="mt-2.5 leading-normal text-[#3e4855]">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

function Countries() {
  return (
    <section id="countries" className="mx-auto max-w-[1208px] px-6 pt-[130px]">
      <h2 className="mx-auto max-w-[900px] text-center type-site-title">Open jobs in three countries, in one search</h2>
      <p className="mx-auto mt-[22px] max-w-[560px] text-center text-[19px] text-balance text-text-secondary">From LinkedIn and employers’ own career sites, with new jobs added every night.</p>
      <div className="mt-11 grid gap-[18px] md:grid-cols-3">
        {COUNTRIES.map((c) => (
          <div key={c.name} className="rounded-[30px] bg-primary-soft p-8">
            <h3 className="text-[26px] leading-[1.2] font-bold tracking-[-.03em]">{c.name}</h3>
            <p className="mt-2.5 text-[#3e4855]">{c.text}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

function Questions() {
  return (
    <section id="questions" className="mx-auto max-w-[848px] -scroll-mt-10 px-6 pt-[130px] max-sm:px-3.5">
      <h2 className="text-center type-site-title">Good questions</h2>
      <div className="mt-11 flex flex-col gap-3">
        {QUESTIONS.map((q, i) => (
          <details
            key={q.ask}
            open={i === 0}
            className="group rounded-[22px] bg-white px-[26px] shadow-(--site-lift) [interpolate-size:allow-keywords] details-content:h-0 details-content:overflow-clip details-content:transition-[height,content-visibility] details-content:duration-350 details-content:transition-discrete open:details-content:h-auto motion-reduce:details-content:transition-none"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-5 py-[22px] text-[19px] font-bold tracking-[-.02em] [&::-webkit-details-marker]:hidden">
              {q.ask}
              <span aria-hidden className="grid size-[34px] shrink-0 place-items-center rounded-full bg-primary-soft text-primary transition-transform duration-200 group-open:rotate-45">
                <svg viewBox="0 0 14 14" width={14} height={14} stroke="currentColor" strokeWidth={2}>
                  <path d="M7 .5v13M.5 7h13" />
                </svg>
              </span>
            </summary>
            <p className="pr-[50px] pb-6 leading-[1.6] text-text-secondary">
              {q.answer}
              {q.link && (
                <>
                  {" "}
                  <a href={q.link.href} className="text-primary underline">
                    {q.link.label}
                  </a>
                  .
                </>
              )}
            </p>
          </details>
        ))}
      </div>
    </section>
  )
}

function Closing() {
  return (
    <section className="px-3.5 pt-[130px]">
      <div className="relative min-h-[640px] overflow-hidden rounded-[40px] bg-day">
        <div aria-hidden>
          <Sea className="bottom-0" />
          <Boat className="bottom-[78px] left-[44%]" />
          <Plane className="bottom-[190px] left-[12%] w-[150px] max-md:hidden" />
          <Plane move="late" className="top-[9%] right-[12%] w-[84px]" />
          <Plane className="right-[26%] bottom-[220px] w-[54px] max-md:hidden" />
        </div>
        <div className="relative flex flex-col items-center px-6 pt-28 pb-[250px]">
          <h2 className="mb-[34px] text-center text-[clamp(44px,7vw,98px)] leading-[.98] font-bold tracking-[-.055em] text-balance">Stop filling in forms</h2>
          <UploadButton size="large">Upload your resume</UploadButton>
          <AgreeNote />
        </div>
      </div>
    </section>
  )
}

function Footer() {
  const small = "border-t border-border text-sm leading-[1.6] text-text-secondary"
  return (
    <footer className="mx-auto max-w-[1200px] px-6 pt-[88px] pb-14 text-base">
      <div className="flex flex-wrap gap-x-12 gap-y-11">
        <div className="min-w-0 flex-[2_1_320px] text-[17px]">
          <SiteLogo height={36} />
          <p className="mt-5 mb-4 max-w-[300px] text-text-secondary">Plato finds jobs, tailors your resume and applies for you.</p>
          {SUPPORT_EMAIL && (
            <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-primary">
              {SUPPORT_EMAIL}
            </a>
          )}
        </div>
        {FOOTER.map((c) => (
          <nav key={c.title} aria-label={c.title} className="flex min-w-0 flex-[1_1_170px] flex-col items-start">
            <h2 className="mb-2 font-semibold">{c.title}</h2>
            {c.links.map((l) => (
              <a key={l.label} href={l.href} className="inline-flex min-h-9 items-center transition-colors hover:text-primary">
                {l.label}
              </a>
            ))}
          </nav>
        ))}
      </div>
      <div className={cn(small, "mt-14 grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] gap-x-12 gap-y-[18px] pt-8")}>
        {NOTICES.map(([lead, text]) => (
          <p key={lead}>
            <strong className="font-semibold text-foreground">{lead}</strong> {text}
          </p>
        ))}
      </div>
      <div className={cn(small, "mt-8 flex flex-wrap justify-between gap-x-10 gap-y-2.5 pt-6")}>
        {/* ponytail: the registered name, commercial register and tax card go here once the owner gives them */}
        <span>© 2027 Plato. All rights reserved.</span>
        <span>This service uses the ESCO classification of the European Commission.</span>
      </div>
    </footer>
  )
}

export default function Welcome() {
  return (
    <div className="theme-site w-full overflow-clip bg-white text-[17px] leading-[1.55] text-foreground">
      <JsonLd graph={GRAPH} />
      <Header />
      <main>
        <Hero />
        <section id="how" className="px-6 pt-[120px] text-center max-sm:px-2.5">
          <h2 className="mx-auto max-w-[900px] type-site-title">Sit back and watch the form fill itself in</h2>
          <div className="text-left">
            <FormDemo />
          </div>
          <p className="mt-[18px] text-[15px] text-text-tertiary">Example jobs and details, here and above</p>
        </section>
        <FormAnswers />
        <Steps />
        <Countries />
        <Pricing />
        <Questions />
        <Closing />
      </main>
      <Footer />
    </div>
  )
}
