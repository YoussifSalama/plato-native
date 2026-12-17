import { Suspense } from "react"
import { notFound } from "next/navigation"
import "@/app/onboarding/onboarding.css"
import { AnswersForm } from "@/app/onboarding/profile/answers-form"
import { ANSWER_SLUGS } from "@/app/onboarding/profile/questions"

// Profile → Form answers → one group (/profile/answers/about-you, /education, /experience, /work-rights,
// /availability): the same form as onboarding's answers step, inside the app; Save and Cancel come back here.
export default async function AnswersGroupPage({ params }: { params: Promise<{ group: string }> }) {
  const i = (ANSWER_SLUGS as readonly string[]).indexOf((await params).group)
  if (i < 0) notFound()
  return (
    <div className="ob ob-app flex min-h-0 flex-1 flex-col">
      <Suspense fallback={null}>
        <AnswersForm edit={i} />
      </Suspense>
    </div>
  )
}
