import { AuthShell } from "@/components/auth/auth-shell"
import { AuthForm } from "@/components/auth-form"
import { pageMeta } from "@/lib/site"

export const metadata = pageMeta({
  title: "Log In | Plato Job Seeker",
  description: "Log in to Plato to see your job matches, your applications and the CVs made for each job.",
  path: "/login",
})

export default function LoginPage() {
  return (
    <AuthShell>
      <AuthForm mode="login" />
    </AuthShell>
  )
}
