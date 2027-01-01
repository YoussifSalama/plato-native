import type { Metadata } from "next"
import { AuthShell } from "@/components/auth/auth-shell"
import { ForgotPasswordForm } from "@/components/auth/account-forms"
import { PRIVATE } from "@/lib/site"

export const metadata: Metadata = { title: "Forgot password | Plato Job Seeker", description: "Get a link to choose a new Plato password.", robots: PRIVATE }

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <ForgotPasswordForm />
    </AuthShell>
  )
}
