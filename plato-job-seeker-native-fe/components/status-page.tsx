"use client"

import type { ReactNode } from "react"
import { PlatoMark } from "@/components/plato-orb"
import { SUPPORT_EMAIL } from "@/lib/support"

// A page that is missing or broke: what happened, a way on, and who to write to.
export function StatusPage({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <main className="theme-app flex min-h-dvh flex-1 items-center justify-center p-4 text-foreground">
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-border bg-card p-8 text-center">
        <PlatoMark className="size-12" />
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="text-sm leading-6 text-text-secondary">{text}</p>
        <div className="flex flex-wrap justify-center gap-3">{children}</div>
        {SUPPORT_EMAIL && (
          <p className="text-sm text-text-secondary">
            Need help?{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-primary hover:text-primary-hover">
              Write to us
            </a>
          </p>
        )}
      </div>
    </main>
  )
}
