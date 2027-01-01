import type { Metadata } from "next"
import { Suspense } from "react"
import { AuthShell } from "@/components/auth/auth-shell"
import { VerifyEmailCard } from "@/components/auth/account-forms"
import { PRIVATE } from "@/lib/site"

export const metadata: Metadata = { title: "Confirm your email | Plato Job Seeker", description: "Confirm the email on your Plato account.", robots: PRIVATE }

// The link from the welcome email. No login needed: the token is the proof.
export default function VerifyEmailPage() {
  return (
    <AuthShell>
      <Suspense>
        <VerifyEmailCard />
      </Suspense>
    </AuthShell>
  )
}
