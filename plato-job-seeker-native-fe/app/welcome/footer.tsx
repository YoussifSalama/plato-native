import { cn } from "cn"
import { SiteLogo } from "@/components/site/scene"
import { SUPPORT_EMAIL } from "@/lib/support"
import { FOOTER, NOTICES } from "./content"

export function Footer() {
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
