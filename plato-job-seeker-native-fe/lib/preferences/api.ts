import { AxiosError } from "axios"
import { apiClient } from "@/lib/api-client"
import { messageOf } from "@/lib/documents/api"
import type { PreferenceEstimate, Preferences, PreferencesEditPayload, ProfileAnswers, ProfileAnswersState } from "./schema"

async function request<T>(promise: Promise<{ data: T }>): Promise<T> {
  try {
    return (await promise).data
  } catch (error) {
    if (error instanceof AxiosError) throw new Error(messageOf(error.response?.data?.message))
    throw error
  }
}

function getPreferences(): Promise<Preferences> {
  return request(apiClient.get("/job-seeker/preferences"))
}

// confirm: false saves without marking the preferences confirmed (Profile > Links); onboarding's Continue confirms.
function savePreferences(data: PreferencesEditPayload & { confirm?: boolean }): Promise<Preferences> {
  return request(apiClient.patch("/job-seeker/preferences", data))
}

// Live while the seeker edits onboarding: no AI, no tokens.
// Level, job type, words to avoid and visa narrow the count the same way the search does (all optional).
type EstimateExtra = { seniority_levels?: string[]; preferred_job_types?: string[]; avoid_words?: string[]; visa_sponsorship_required?: boolean }
function estimatePreferences(draft: Pick<Preferences, "roles" | "preferred_locations" | "work_setup" | "willing_to_relocate" | "salary_min" | "salary_max" | "salary_currency" | "salary_period"> & EstimateExtra): Promise<PreferenceEstimate> {
  return request(apiClient.post("/job-seeker/preferences/estimate", draft))
}

// Onboarding step 2 (design board 1b). Followed companies (wish) and the photo are changed through their own APIs.
function getProfileAnswers(): Promise<ProfileAnswersState> {
  return request(apiClient.get("/job-seeker/preferences/answers"))
}
function saveProfileAnswers(data: { answers: Omit<ProfileAnswers, "wish" | "photo">; other: ProfileAnswersState["other"]; confirm?: boolean; skipped?: string[] }): Promise<ProfileAnswersState> {
  return request(apiClient.put("/job-seeker/preferences/answers", data))
}

// Profile → About you (design board 4c): name and phone are the account's (PATCH /auth/me), the rest is here.
export type About = { headline: string; city: string; linkedin: string; website: string; contact_email: string; whatsapp: string; summary: string; email_me: boolean }
const getAbout = () => request<About>(apiClient.get("/job-seeker/preferences/about"))
const saveAbout = (data: Omit<About, "summary" | "email_me">) => request<About>(apiClient.put("/job-seeker/preferences/about", data))
// Profile → Settings → Notifications: "Email me when something needs me".
const saveEmailMe = (email_me: boolean) => request<{ email_me: boolean }>(apiClient.put("/job-seeker/preferences/notifications", { email_me }))

export { getPreferences, savePreferences, estimatePreferences, getProfileAnswers, saveProfileAnswers, getAbout, saveAbout, saveEmailMe }
