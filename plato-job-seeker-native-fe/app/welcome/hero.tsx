import { ArrowRight, Check } from "lucide-react"
import { SEARCH } from "./_lp/links"

// Hero of the job-seeker landing ("Plato — the honest applier"): the promise and one form on the left, a real match
// card on the right (the PwC run of resume-v2: bullet verbatim from the CV, QA passed). No JS: the form is a plain GET
// to the search.
export function Hero() {
  return (
    <section className="mx-auto grid max-w-6xl gap-12 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-2 lg:items-center lg:gap-16 lg:pb-24 lg:pt-16">
      <div className="min-w-0">
        <p className="text-[13px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Plato — The honest applier</p>
        <h1 className="mt-4 text-[42px] font-bold leading-[1.1] tracking-[-0.03em] text-foreground lg:text-[56px]">
          We apply for you. Only where you <span className="text-primary">truly fit.</span>
        </h1>
        <p className="mt-5 max-w-[520px] text-[17px] leading-relaxed text-muted-foreground">
          Paste what you built. We search, we build an honest CV from your facts, and we apply for you — only to roles that fit. And we show you why.
        </p>

        <form action={SEARCH} method="get" className="mt-8 flex max-w-[560px] flex-col gap-3 sm:flex-row">
          <label htmlFor="hero-built" className="sr-only">
            What you built
          </label>
          <input
            id="hero-built"
            type="text"
            autoComplete="off"
            placeholder="I built about 70% of the NestJS backend for..."
            className="h-[52px] w-full min-w-0 rounded-[10px] border border-border bg-primary-tint px-4 text-[15px] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:bg-white sm:flex-1"
          />
          <button type="submit" className="inline-flex h-[52px] shrink-0 items-center justify-center gap-2 rounded-[10px] bg-primary px-6 text-[15px] font-semibold text-white transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Find my fit <ArrowRight className="size-4" aria-hidden />
          </button>
        </form>
        <p className="mt-3 text-[13px] text-muted-foreground">Free to try · No CV needed to start · We show you every application</p>
      </div>

      <MatchCard />
    </section>
  )
}

function MatchCard() {
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-white p-5 shadow-[0_8px_24px_rgba(14,27,44,0.06)]">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Plato match</span>
        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-success">
          <span className="size-2 rounded-full bg-success" aria-hidden />
          QA: PASS
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[18px] font-bold text-foreground">Full Stack Developer</h2>
        <span className="rounded-full bg-primary px-3 py-1 text-[13px] font-semibold text-white">83 / 100</span>
      </div>

      <div className="mt-4 rounded-[10px] border border-border bg-primary-tint p-3.5">
        <p className="text-[14px] leading-relaxed text-foreground">
          Sole developer of the 45–50-page Next.js operations dashboard with real-time events, and of the bilingual (AR/EN) marketing site managed from it.
        </p>
      </div>

      <ul className="mt-4 space-y-2">
        {["No Kubernetes added", "No years invented", "Built from your facts only"].map((t) => (
          <li key={t} className="flex items-center gap-2 text-[13px] text-foreground">
            <Check className="size-4 shrink-0 text-success" aria-hidden />
            {t}
          </li>
        ))}
      </ul>

      <a href="#how" className="mt-5 inline-flex items-center gap-1.5 text-[14px] font-semibold text-primary hover:text-primary-hover">
        See the application we sent <ArrowRight className="size-4" aria-hidden />
      </a>
    </div>
  )
}
