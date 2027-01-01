import type { ReactNode } from "react"
import Link from "next/link"
import { JobsDemo } from "@/components/site/form-demo"
import { Boat, OliveTree, Plane, Sea, SiteLogo } from "@/components/site/scene"

// Login, signup and the small account pages wear the landing's coast: the scene with the jobs ticking over on one
// side, the form on white on the other. On a desktop the page is locked to the viewport and only the form scrolls;
// phones and tablets get the scene as a short band and scroll as usual.
const FORM =
  "[&_[data-slot=input]]:h-[52px] [&_[data-slot=input]]:rounded-[14px] [&_[data-slot=input]]:border-[1.5px] [&_[data-slot=input]]:px-4 [&_[data-slot=input]]:text-base [&_[data-slot=input]:hover:not(:focus)]:border-primary-line [&_[data-slot=field-label]]:text-[15px] [&_[data-slot=button]]:rounded-full [&_h1]:text-[clamp(32px,3.2vw,44px)] [&_h1]:leading-[1.06] [&_h1]:font-bold [&_h1]:tracking-[-.045em] [&_.type-body]:text-[17px]"

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="theme-site grid min-h-dvh w-full grid-cols-1 bg-white text-foreground lg:h-dvh lg:overflow-hidden lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <aside className="relative isolate m-3.5 mb-0 flex min-h-[250px] flex-col overflow-hidden rounded-[36px] bg-day px-7 pt-6 lg:mr-0 lg:mb-3.5 lg:min-h-0 lg:rounded-[40px] lg:px-10 lg:pt-8">
        <div aria-hidden className="absolute inset-0 -z-10">
          <Sea className="bottom-0 max-lg:h-[90px]" />
          <Boat className="bottom-[78px] left-[82%] max-lg:bottom-[36px] max-lg:left-[70%] max-lg:w-9" />
          <OliveTree className="bottom-0 left-[-4%] w-[clamp(200px,20vw,290px)] max-lg:hidden" />
          <Plane className="top-[9%] right-[9%] w-[92px] max-lg:w-[60px]" />
          <Plane move="late" className="top-[24%] left-[7%] w-[58px] max-lg:hidden" />
        </div>
        <Link href="/" aria-label="Plato home" className="w-fit rounded-full bg-white/94 px-5 py-2.5 shadow-[0_14px_34px_-18px_#0a3c7880]">
          <SiteLogo height={28} />
        </Link>
        <div className="flex min-h-0 flex-1 flex-col items-center gap-9 pt-6 pb-16 text-center lg:justify-center lg:pt-4 lg:pb-10">
          {/* not a heading: the form beside it has the page's own h1 */}
          <p className="text-[clamp(36px,4.6vw,72px)] leading-[.98] font-bold tracking-[-.055em]">
            Pick the jobs.
            <br />
            Plato applies.
          </p>
          <JobsDemo className="w-full max-w-[430px] max-lg:hidden [@media(max-height:760px)]:hidden" />
        </div>
        <p className="absolute inset-x-0 bottom-3.5 text-center text-[13px] font-medium text-white max-lg:hidden [@media(max-height:760px)]:hidden">Example jobs</p>
      </aside>

      <main className="scroll-thin flex flex-col px-6 py-10 sm:px-10 lg:min-h-0 lg:overflow-y-auto lg:px-12 xl:px-16">
        <div className={`mx-auto my-auto flex w-full max-w-[460px] flex-col ${FORM}`}>{children}</div>
      </main>
    </div>
  )
}
