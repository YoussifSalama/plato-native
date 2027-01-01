"use client"

import { useEffect } from "react"
import Link from "next/link"
import { StatusPage } from "@/components/status-page"

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error(error), [error])
  return (
    <StatusPage title="Something went wrong" text="This page could not open. Your data is safe. Try again, or go back to Home.">
      <button type="button" onClick={reset} className="inline-flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover">
        Try again
      </button>
      <Link href="/" className="inline-flex h-11 items-center rounded-xl border border-border px-5 text-sm font-semibold transition-colors duration-200 hover:bg-primary-soft">
        Go to Home
      </Link>
    </StatusPage>
  )
}
