import { apiClient } from "@/lib/api-client"

// Job alerts: new jobs in a field, or at companies the seeker follows, sent
// together in one digest on their cadence. Free; how many depends on the plan.
export type Cadence = "DAILY" | "EVERY_3_DAYS" | "WEEKLY"
// new_count: a company's jobs new since the last alert went out; a title's jobs new this week (job index only).
export type JobAlert = { id: string; kind: "FIELD" | "COMPANY"; title: string | null; location: string | null; remote_only: boolean; company: string | null; paused: boolean; sent: number; new_week?: number; new_count?: number; new_since?: string; open?: number; for_you?: number; where?: string | null; logo?: string | null; domain?: string | null; created_at: string }
export type AlertSettings = { cadence: Cadence; email: boolean; in_app: boolean; emailAvailable: boolean }
export type InsightsOverview = {
  plan: string
  limits: { field: number; company: number }
  used: { field: number; company: number }
  alerts: JobAlert[]
  settings: AlertSettings
  pending: number
  lastDigestAt: string | null
  nextDigestAt: string | null
  newSince?: string
}
export type DigestJob = { id: string; title: string; company: string; company_logo?: string | null; company_domain?: string | null; location: string | null; remote: boolean; posted_at: string | null; url: string; closed: boolean; match_percent?: number | null }
export type Digest = { id: string; headline: string; at: string; emailed: boolean; jobs: DigestJob[] }
// basis "fit": `jobs` = open roles matching the seeker's titles, level and places; "hiring": all its open roles.
export type CompanySuggestion = { name: string; key: string; jobs: number; example?: string | null; logo?: string | null; domain?: string | null; basis?: "fit" | "hiring" }
export type TitleSuggestion = { title: string; location: string | null; remote_only: boolean; open: number }
export type NewAlert = { kind: "FIELD"; title: string; location?: string | null; remote_only?: boolean } | { kind: "COMPANY"; company: string }

export const CADENCES: { value: Cadence; label: string; hint: string }[] = [
  { value: "DAILY", label: "Daily", hint: "One digest a day" },
  { value: "EVERY_3_DAYS", label: "Every 3 days", hint: "Recommended" },
  { value: "WEEKLY", label: "Weekly", hint: "One digest a week" },
]

export const getInsights = async () => (await apiClient.get<InsightsOverview>("/job-seeker/insights")).data
export const createAlert = async (a: NewAlert) => (await apiClient.post<JobAlert>("/job-seeker/insights/alerts", a)).data
export const updateAlert = async (id: string, patch: Partial<Pick<JobAlert, "paused" | "title" | "location" | "remote_only">>) => (await apiClient.patch<JobAlert>(`/job-seeker/insights/alerts/${id}`, patch)).data
export const deleteAlert = async (id: string) => (await apiClient.delete(`/job-seeker/insights/alerts/${id}`)).data
export const saveAlertSettings = async (patch: Partial<Omit<AlertSettings, "emailAvailable">>) => (await apiClient.patch<AlertSettings>("/job-seeker/insights/settings", patch)).data
export const getDigests = async (limit = 10) => (await apiClient.get<Digest[]>("/job-seeker/insights/digests", { params: { limit } })).data
// "More companies to follow": the companies behind most of the seeker's own matches, not followed yet.
export const getSuggestedCompanies = async (skip = 0, take = 12) => (await apiClient.get<CompanySuggestion[]>("/job-seeker/insights/companies/suggested", { params: { skip, take } })).data
export const searchCompanies = async (q: string, skip = 0, take = 12) => (await apiClient.get<CompanySuggestion[]>("/job-seeker/insights/companies", { params: { q, skip, take } })).data
// Job titles to follow: typed ("Product Designer in Cairo") = that title and place first, then similar open titles.
export const getTitleSuggestions = async (q = "") => (await apiClient.get<{ typed: TitleSuggestion | null; items: TitleSuggestion[] }>("/job-seeker/insights/titles", { params: { q } })).data
// The email's unsubscribe link: no login, the token is the proof.
export const unsubscribe = async (token: string) => (await apiClient.post<{ ok: boolean; in_app?: boolean }>("/insights/unsubscribe", { token })).data
