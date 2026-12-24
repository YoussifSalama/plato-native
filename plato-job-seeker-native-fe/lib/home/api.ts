import { apiClient } from "@/lib/api-client"
import type { JobEligibility, JobMatch } from "@/lib/jobs/api"

// The signed-in Home (design board 2a) in one read. Server: plato-native-be src/modules/home.
// Every number carries its period in days (SPEC D5): this week = the last 7 days, the funnel = the last 30.

export type HomeJob = { id: string; title: string; company: string; company_logo: string | null; company_domain: string | null }
export type HomeEventKind = "offer" | "interview" | "viewed" | "rejected" | "sent" | "applying" | "queued" | "needs_you" | "failed" | "skipped"
export type HomeMatch = Pick<JobMatch, "id" | "match_percent" | "match_label" | "reasons" | "saved"> & {
  job_id: string
  match_score: number | null
  ai_reason: string | null
  // The absolute fit score's reasons (newer servers).
  match_reasons?: string[] | null
  job: HomeJob & Pick<JobMatch["job"], "location" | "remote_type" | "posted_at"> & { work_arrangement: string | null; eligibility?: JobEligibility }
}
export type HomeData = {
  first_name: string
  stats: { new_matches: Period; sent: Period; interviews: Period }
  goal: { target: number; done: number; days: number }
  // What Plato did lately, for the greeting line.
  activity: { since: string; sent: number; applying_now: { company: string; title: string } | null; working: number; in_line: number }
  live: { linked: boolean; online: boolean; working: number; waiting: number }
  // What the apply flow needs from the seeker (the amber "Waiting for you" strip).
  waiting: {
    total: number
    items: { application_id: string; reason: string; message: string | null; questions: string[]; question_count: number; at: string; job: HomeJob }[]
  }
  matches: { total: number; items: HomeMatch[] }
  applications: {
    total: number
    funnel: { days: number; sent: number; viewed: number; interview: number }
    recent: { application_id: string; kind: HomeEventKind; at: string; job: HomeJob }[]
  }
  following: {
    companies: number
    total: number
    items: (Omit<HomeJob, "id"> & Pick<JobMatch["job"], "location" | "remote_type" | "posted_at"> & { job_id: string; work_arrangement: string | null; match_percent: number | null })[]
  }
  badges: { new_matches: number; needs_you: number }
}
type Period = { value: number; days: number }

export const getHome = async () => (await apiClient.get<HomeData>("/job-seeker/home")).data
export const setWeeklyGoal = async (target: number) => (await apiClient.patch<{ target: number }>("/job-seeker/home/goal", { target })).data
