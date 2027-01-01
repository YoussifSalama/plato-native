import { apiClient } from "@/lib/api-client"

export type NotificationTone = "success" | "warning" | "error" | "info"

// Derived server-side from search runs, applications and job-alert digests. `id` encodes the
// state (`app:{id}:{status}`), so a status change arrives as a new item.
export type SeekerNotification = {
  id: string
  // queue: live-only batch messages (ETA when 5+ are queued, summary when done).
  // alert: a job-alert digest (many new jobs in one notification).
  // reminder: something left waiting. account: money, a mailbox to reconnect.
  kind: "run" | "application" | "queue" | "alert" | "reminder" | "account"
  status: string
  tone: NotificationTone
  title: string
  body: string
  href: string
  at: string
}

export const listNotifications = async () => (await apiClient.get<SeekerNotification[]>("/job-seeker/notifications")).data
// What was read, kept on the account so every browser agrees; null = this account was never asked.
export const getReadIds = async () => (await apiClient.get<{ ids: string[] | null }>("/job-seeker/notifications/read")).data.ids
export const saveReadIds = async (ids: string[]) => void (await apiClient.post("/job-seeker/notifications/read", { ids: ids.slice(-500) }))
export const notificationEventsUrl = () => `${apiClient.defaults.baseURL}/job-seeker/notifications/events`
