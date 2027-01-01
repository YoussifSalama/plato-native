import type { Metadata } from "next"
import Link from "next/link"
import { StatusPage } from "@/components/status-page"

export const metadata: Metadata = { title: "Page not found | Plato Job Seeker" }

export default function NotFound() {
  return (
    <StatusPage title="Page not found" text="This link is old or mistyped. Nothing of yours is lost.">
      <Link href="/" className="inline-flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover">
        Go to Home
      </Link>
    </StatusPage>
  )
}
