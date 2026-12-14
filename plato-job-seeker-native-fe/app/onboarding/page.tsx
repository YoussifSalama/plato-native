import { redirect } from "next/navigation"

// Onboarding has one address per step: /onboarding/documents → /onboarding/profile → /onboarding/connect.
// Older links (?step=1|2|3|4|connect, with ?return= and ?focus=) land on the matching step.
export default async function OnboardingIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const one = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined)
  const step = one("step")
  const path = step === "connect" || step === "4" ? "connect" : step === "2" || step === "3" ? "profile" : "documents"
  const keep = new URLSearchParams()
  for (const k of ["return", "focus"]) if (one(k)) keep.set(k, one(k)!)
  const q = keep.toString()
  redirect(`/onboarding/${path}${q ? `?${q}` : ""}`)
}
