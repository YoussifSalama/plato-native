import { answersHref } from "@/app/onboarding/profile/questions"

// "Complete my details": the Profile page that holds the first missing detail: the CV, the phone (About you),
// or the form answers group that asks it. Never onboarding.
export const detailsHref = (missing: { key: string }[]) => {
  const first = missing[0]?.key
  return first === "resume" ? "/profile/cv" : first === "phone" ? "/profile/about" : answersHref(first)
}
