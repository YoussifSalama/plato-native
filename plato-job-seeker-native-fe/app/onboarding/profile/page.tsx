import { Suspense } from "react"
import { AnswersForm } from "./answers-form"

// Onboarding step 2 of 3: the form answers (answers-form.tsx; the same form edits them later at /profile/answers/<group>).
export default function ProfilePage() {
  return (
    <Suspense fallback={null}>
      <AnswersForm />
    </Suspense>
  )
}
