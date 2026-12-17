import { apiClient } from "@/lib/api-client"

// Job alerts: new jobs in a field, or at companies the seeker follows, sent
// together in one digest on their cadence. Free; how many depends on the plan.
export type Cadence = "DAILY" | "EVERY_3_DAYS" | "WEEKLY"
// open / new_count: open job-index jobs (the Jobs page's Following tab lists exactly these), new since new_since
// (a company: since the last alert went out; a title: this week).
export type JobAlert = { id: string; kind: "FIELD" | "COMPANY"; title: string | null; location: string | null; remote_only: boolean; company: string | null; paused: boolean; new_count?: number; new_since?: string; open?: number; logo?: string | null; domain?: string | null; created_at: string }
export type AlertSettings = { cadence: Cadence; email: boolean; in_app: boolean; emailAvailable: boolean }
// The Following page's header: the follows themselves come a page at a time (listAlerts).
export type InsightsOverview = {
  plan: string
  limits: { field: number; company: number }
  used: { field: number; company: number }
  settings: AlertSettings
  newSince?: string
}
// Every list on the Following page is paged by the server: skip/take in, the page and whether more follow out.
export type Page<T> = { items: T[]; hasMore: boolean; total?: number }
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
// One page of followed companies or job titles, newest first; q narrows by name. total = all that match.
export const listAlerts = async (kind: JobAlert["kind"], q = "", skip = 0, take = 8) => (await apiClient.get<Page<JobAlert> & { total: number }>("/job-seeker/insights/alerts", { params: { kind, q, skip, take } })).data
// The new follow as the page shows it, its jobs counted.
export const createAlert = async (a: NewAlert) => (await apiClient.post<JobAlert>("/job-seeker/insights/alerts", a)).data
export const deleteAlert = async (id: string) => (await apiClient.delete(`/job-seeker/insights/alerts/${id}`)).data
export const saveAlertSettings = async (patch: Partial<Omit<AlertSettings, "emailAvailable">>) => (await apiClient.patch<AlertSettings>("/job-seeker/insights/settings", patch)).data
// "Suggested for you": companies whose open roles fit the seeker (else hiring most), not followed yet.
export const getSuggestedCompanies = async (skip = 0, take = 12) => (await apiClient.get<Page<CompanySuggestion>>("/job-seeker/insights/companies/suggested", { params: { skip, take } })).data
// Any company in the job index by name, not followed yet, most open roles first.
export const searchCompanies = async (q: string, skip = 0, take = 12) => (await apiClient.get<Page<CompanySuggestion>>("/job-seeker/insights/companies", { params: { q, skip, take } })).data
// Job titles to follow: typed ("Product Designer in Cairo") = that title and place first (first page), then similar open titles.
export const getTitleSuggestions = async (q = "", skip = 0, take = 12) => (await apiClient.get<Page<TitleSuggestion> & { typed: TitleSuggestion | null }>("/job-seeker/insights/titles", { params: { q, skip, take } })).data
// The email's unsubscribe link: no login, the token is the proof.
export const unsubscribe = async (token: string) => (await apiClient.post<{ ok: boolean; in_app?: boolean }>("/insights/unsubscribe", { token })).data
