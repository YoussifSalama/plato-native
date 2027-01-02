import { AuthShell } from "@/components/auth/auth-shell"
import { AuthForm } from "@/components/auth-form"
import { APP, pageMeta } from "@/lib/site"

export const metadata = pageMeta({
  title: "Create Your Free Account | Plato Job Seeker",
  description: "Create a free Plato account: 1,000 tokens every month to find jobs that match your CV, tailor your CV and apply. No card needed.",
  path: `${APP}/signup`,
})

export default function SignupPage() {
  return (
    <AuthShell>
      <AuthForm mode="signup" />
    </AuthShell>
  )
}
