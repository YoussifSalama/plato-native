import type { Metadata } from "next"
import { Suspense } from "react"
import { AuthShell } from "@/components/auth/auth-shell"
import { DeleteAccountCard } from "@/components/auth/account-forms"

export const metadata: Metadata = { title: "Delete your account | Plato Job Seeker", description: "Confirm deleting your Plato account." }

// The link from the delete-account email (Profile → Settings → Delete account).
export default function DeleteAccountPage() {
  return (
    <AuthShell>
      <Suspense>
        <DeleteAccountCard />
      </Suspense>
    </AuthShell>
  )
}
