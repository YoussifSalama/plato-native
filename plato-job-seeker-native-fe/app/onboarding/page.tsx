import { redirect } from "next/navigation"
import { ResumeOnboarding } from "./resume"

// Onboarding has one address per step: /onboarding/documents → /onboarding/profile → /onboarding/connect.
// Older links (?step=1|2|3|4|connect, with ?return= and ?focus=) land on the matching step; no step
// resumes where the seeker stopped.
export default async function OnboardingIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const one = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined)
  const step = one("step")
  const keep = new URLSearchParams()
  for (const k of ["return", "focus"]) if (one(k)) keep.set(k, one(k)!)
  const q = keep.toString()
  if (!step) return <ResumeOnboarding query={q} />
  const path = step === "connect" || step === "4" ? "connect" : step === "2" || step === "3" ? "profile" : "documents"
  redirect(`/onboarding/${path}${q ? `?${q}` : ""}`)
}
