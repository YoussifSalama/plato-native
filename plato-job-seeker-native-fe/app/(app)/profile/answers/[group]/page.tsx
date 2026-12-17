import { Suspense } from "react"
import { notFound } from "next/navigation"
import { ANSWER_SLUGS } from "@/app/onboarding/profile/questions"
import { ProfileView } from "../../profile-view"

// Profile → Form answers → one group: /profile/answers/personal, /education, /experience, /work-rights,
// /availability. The Profile page with that group open in its Form answers section (answers-group.tsx).
export default async function AnswersGroupPage({ params }: { params: Promise<{ group: string }> }) {
  const i = (ANSWER_SLUGS as readonly string[]).indexOf((await params).group)
  if (i < 0) notFound()
  return (
    <Suspense fallback={null}>
      <ProfileView sec="answers" group={i} />
    </Suspense>
  )
}
