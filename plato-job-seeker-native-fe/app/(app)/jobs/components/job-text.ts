import type { JobMatch } from "@/lib/jobs/api"

// How the boards write a job's place, age and Plato's one line.

// "Riyadh · Hybrid", "Remote", "Jeddah, KSA" (on-site: the place alone).
export function whereLabel(job: Pick<JobMatch["job"], "location" | "remote_type" | "work_arrangement">) {
  const style = (job.work_arrangement ?? "").toLowerCase()
  const remote = style.includes("remote") || job.remote_type === "REMOTE"
  const hybrid = style.includes("hybrid") || job.remote_type === "HYBRID"
  const place = (job.location ?? "").replace(/\s*\((remote|hybrid)\)\s*/gi, "").trim()
  if (remote) return "Remote"
  if (hybrid) return place ? `${place.split(",")[0]} · Hybrid` : "Hybrid"
  return place
}

const daysSince = (iso: string) => (Date.now() - new Date(iso).getTime()) / 864e5
export const withinDays = (iso: string, days: number) => daysSince(iso) < days

// Rows on Jobs (2b): "2h ago", "yesterday", "4d ago".
export function postedShort(iso: string) {
  const d = daysSince(iso)
  if (d < 1) return `${Math.max(1, Math.round(d * 24))}h ago`
  if (d < 2) return "yesterday"
  return `${Math.floor(d)}d ago`
}

// Cards on Home (2a): "Yesterday", "2 days ago".
export function postedLong(iso: string) {
  const d = daysSince(iso)
  if (d < 1) return "Today"
  if (d < 2) return "Yesterday"
  return `${Math.floor(d)} days ago`
}

// "Companies you follow are hiring" (2a): "2h ago", "yesterday", "3d ago".
export const agoShort = postedShort

// The list beside an event on Home (2a): "2h", "5h", "1d".
export function ageTag(iso: string) {
  const d = daysSince(iso)
  if (d < 1 / 24) return `${Math.max(1, Math.round(d * 1440))}m`
  if (d < 1) return `${Math.round(d * 24)}h`
  return `${Math.floor(d)}d`
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`)

// Plato's one line on why the job suits the seeker: the re-rank's reason, else the skills it shares, else the label.
export function whyLine(m: Pick<JobMatch, "ai_reason" | "reasons" | "match_label" | "match_score">) {
  if (m.ai_reason) return m.ai_reason
  if (m.reasons?.length) return `Matches your ${list(m.reasons.slice(0, 3))}`
  // Not scored (a job from what the seeker follows): no match label to claim.
  return m.match_score === null ? "From what you follow" : m.match_label
}
