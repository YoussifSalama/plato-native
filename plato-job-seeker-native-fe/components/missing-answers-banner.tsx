"use client"

import Link from "next/link"
import { ArrowRight, ClipboardList } from "lucide-react"

// Every onboarding question is required, some only since 27 Dec 2026: an account that finished before that sees what is
// left on every page, until it is answered in Profile. Nothing is blocked, so it can't be hidden either.
export function MissingAnswersBanner({ left, href }: { left: number; href: string }) {
  return (
    <div role="status" data-ai="missing-answers" className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 border-b border-warning-line bg-warning-soft px-4 py-2 text-[13px] leading-5 text-text-secondary">
      <ClipboardList className="hidden size-4 shrink-0 sm:block text-warning-ink" strokeWidth={1.8} aria-hidden="true" />
      <span>
        <span className="font-semibold text-foreground">
          {left} required question{left === 1 ? " needs" : "s need"} your answer.
        </span>{" "}
        Plato uses {left === 1 ? "it" : "them"} to fill application forms without stopping.
      </span>
      <Link href={href} className="inline-flex h-7 items-center gap-1 rounded-md px-2 font-semibold whitespace-nowrap text-primary transition-colors duration-200 hover:bg-primary-soft">
        {left === 1 ? "Answer it" : "Answer them"}
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    </div>
  )
}
