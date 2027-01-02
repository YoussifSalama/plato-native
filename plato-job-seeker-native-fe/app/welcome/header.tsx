"use client"

import Link from "next/link"
import { SiteLogo } from "@/components/site/scene"
import { pill } from "@/components/site/ui"
import { NAV } from "./content"

export function Header() {
  return (
    <header className="sticky top-[30px] z-20 h-0">
      <div className="mx-auto flex min-h-[68px] w-[calc(100%-60px)] max-w-[1080px] items-center justify-between gap-4 rounded-full bg-white/94 py-2 pr-2.5 pl-[26px] shadow-[0_14px_34px_-18px_#0a3c7880] max-sm:w-[calc(100%-44px)] max-sm:gap-2 max-sm:pl-5">
        <Link href="/" aria-label="Plato home" className="shrink-0">
          <SiteLogo />
        </Link>
        <nav aria-label="Main" className="flex items-center gap-[30px] text-base font-semibold max-md:gap-1.5">
          {NAV.map((l) => (
            <Link key={l.label} href={l.href} className="transition-colors hover:text-primary max-md:hidden">
              {l.label}
            </Link>
          ))}
          <Link href="/search" className={pill({ size: "small", className: "max-sm:px-4" })}>
            Search<span className="max-[380px]:hidden">&nbsp;as a guest</span>
          </Link>
          {/* Phones: the same links behind one button. */}
          <details
            className="group relative md:hidden"
            onClick={(e) => (e.target as HTMLElement).closest("a") && e.currentTarget.removeAttribute("open")}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && e.currentTarget.removeAttribute("open")}
            onKeyDown={(e) => e.key === "Escape" && e.currentTarget.removeAttribute("open")}
          >
            <summary aria-label="Menu" className="grid size-[50px] cursor-pointer list-none place-items-center rounded-full bg-primary-soft [&::-webkit-details-marker]:hidden">
              <svg aria-hidden viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round">
                <path d="M5 9h14M5 15h14" className="group-open:hidden" />
                <path d="M6 6l12 12M18 6 6 18" className="hidden group-open:block" />
              </svg>
            </summary>
            <div className="absolute top-[64px] right-0 flex w-60 flex-col rounded-[26px] bg-white p-3 shadow-[0_24px_48px_-18px_#0a3c7880]">
              {NAV.map((l) => (
                <Link key={l.label} href={l.href} className="rounded-2xl px-4 py-3 hover:bg-primary-tint">
                  {l.label}
                </Link>
              ))}
            </div>
          </details>
        </nav>
      </div>
    </header>
  )
}
