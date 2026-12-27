import type { Metadata } from "next"
import { EmailCallback } from "./email-callback"

// The address holds a single-use code: no Referer from here (next.config.ts sends the header too), no indexing.
// Outside the (app) layout, so page activity (UsageBeacon) never runs on it.
export const metadata: Metadata = { title: "Connecting your email | Plato Job Seeker", referrer: "no-referrer", robots: { index: false, follow: false } }

export default function EmailCallbackPage() {
  return (
    <main className="theme-app flex min-h-dvh items-center justify-center bg-background bg-[radial-gradient(circle_at_1px_1px,var(--border)_1px,transparent_0)] bg-[size:22px_22px] px-4 py-10 text-foreground">
      <EmailCallback />
    </main>
  )
}
