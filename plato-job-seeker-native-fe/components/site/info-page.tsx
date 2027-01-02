import type { ReactNode } from "react"
import Link from "next/link"
import { JsonLd } from "@/components/json-ld"
import { Boat, Plane, Sea } from "@/components/site/scene"
import { Footer } from "@/app/welcome/footer"
import { Header } from "@/app/welcome/header"
import { breadcrumbs } from "@/lib/site"
import { SUPPORT_EMAIL } from "@/lib/support"

// The public site's reading pages (Privacy, Terms, Rules and data): the landing's sky with the title, then the text.

export function InfoPage({ path, name, title, lead, children }: { path: string; name: string; title: ReactNode; lead: string; children: ReactNode }) {
  return (
    <div className="theme-site w-full overflow-clip bg-white text-[17px] leading-[1.55] text-foreground">
      <JsonLd graph={[breadcrumbs([name, path])]} />
      <Header />
      <main>
        <div className="px-3.5 pt-3.5">
          <div className="relative min-h-[440px] overflow-hidden rounded-[40px] bg-day max-md:min-h-[400px]">
            <div aria-hidden>
              <Sea className="bottom-0 h-[110px] max-md:h-[80px]" />
              <Boat className="bottom-[58px] left-[78%] max-md:bottom-[38px] max-md:w-10" />
              <Plane className="top-[30%] left-[9%] w-[84px] max-lg:hidden" />
              <Plane move="late" className="top-[25%] right-[10%] w-[58px] max-md:hidden" />
            </div>
            <div className="relative flex flex-col items-center px-6 pt-[136px] pb-[140px] text-center max-md:pb-[110px]">
              <nav aria-label="Breadcrumb" className="text-[15px] font-semibold">
                <ol className="flex items-center gap-2">
                  <li>
                    <Link href="/" className="underline-offset-4 hover:underline">
                      Home
                    </Link>
                  </li>
                  <li aria-hidden>/</li>
                  <li aria-current="page">{name}</li>
                </ol>
              </nav>
              <h1 className="mt-4 max-w-[900px] type-site-title">{title}</h1>
              <p className="mt-5 max-w-[600px] text-xl leading-normal font-medium text-balance max-md:text-lg">{lead}</p>
            </div>
          </div>
        </div>
        {children}
      </main>
      <Footer />
    </div>
  )
}

/** Where to write to us. */
export const Contact = () => (SUPPORT_EMAIL ? <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> : <>our support address</>)

const PROSE =
  "[&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_b]:font-semibold [&_b]:text-foreground [&_code]:rounded-md [&_code]:bg-primary-soft [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[.9em] [&_h2]:mb-3.5 [&_h2]:text-[28px] [&_h2]:leading-[1.2] [&_h2]:font-bold [&_h2]:tracking-[-.035em] [&_h2]:text-foreground [&_li]:relative [&_li]:pl-6 [&_li]:before:absolute [&_li]:before:top-[.62em] [&_li]:before:left-1 [&_li]:before:size-2 [&_li]:before:rounded-full [&_li]:before:bg-sky [&_p+p]:mt-3.5 [&_p+ul]:mt-3.5 [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-3 [&_ul+p]:mt-3.5"

export type LegalSection = { id: string; title: string; body: ReactNode }

/** Privacy and Terms: a contents list that stays in view beside text sized to read. The ids are linked from outside. */
export function Legal({ updated, sections, other, ...page }: { path: string; name: string; title: string; lead: string; updated: string; sections: LegalSection[]; other: { href: string; label: string } }) {
  return (
    <InfoPage {...page}>
      <div className="mx-auto grid max-w-[1120px] gap-x-16 gap-y-8 px-6 pt-16 max-md:pt-10 lg:grid-cols-[270px_minmax(0,1fr)]">
        <aside>
          <nav aria-label="Contents" className="scroll-thin rounded-[26px] bg-primary-tint p-5 text-base lg:sticky lg:top-[122px] lg:max-h-[calc(100dvh-146px)] lg:overflow-y-auto">
            <p className="px-3 pb-2 font-semibold">On this page</p>
            <ol className="max-lg:columns-2 max-sm:columns-1">
              {sections.map((s) => (
                <li key={s.id} className="break-inside-avoid">
                  <a href={`#${s.id}`} className="block rounded-xl px-3 py-2 leading-[1.35] text-text-secondary transition-colors hover:bg-white hover:text-primary">
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </aside>
        <article className={`max-w-[720px] text-[#3e4855] ${PROSE}`}>
          <p className="w-fit rounded-full bg-primary-soft px-4 py-1.5 text-[15px] font-semibold text-foreground">Last updated {updated}</p>
          {sections.map((s) => (
            <section key={s.id} id={s.id} className="scroll-mt-[122px] pt-11">
              <h2>{s.title}</h2>
              {s.body}
            </section>
          ))}
          <p className="mt-12 border-t border-border pt-6">
            See also the <a href={other.href}>{other.label}</a>.
          </p>
        </article>
      </div>
    </InfoPage>
  )
}
