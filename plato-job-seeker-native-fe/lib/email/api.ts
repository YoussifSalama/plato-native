import { useEffect, useSyncExternalStore } from "react"
import { apiClient } from "@/lib/api-client"

// Connect your email (Gmail / Outlook): the same shapes as the backend's modules/email/email.types.ts.
export type EmailProvider = "gmail" | "outlook"
export type EmailKind = "received" | "follow_up" | "interview" | "offer" | "rejection"
export type EmailStatus = {
  available: EmailProvider[] // set up on this server
  connection: { provider: EmailProvider; address: string; status: "active" | "reconnect"; lastSyncAt: string | null } | null
}
export type ApplicationEmail = { id: string; kind: EmailKind; fromName: string | null; fromAddress: string; subject: string; body: string; receivedAt: string; meetingUrl: string | null }
export type ApplicationEmailPage = { items: ApplicationEmail[]; total: number; page: number; limit: number }

export const PROVIDER_NAME: Record<EmailProvider, string> = { gmail: "Gmail", outlook: "Outlook" }

// The server's own sentence when it sent one ("This link has expired."), else a plain one.
export function emailError(e: unknown, fallback: string) {
  const m = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message
  return typeof m === "string" && m ? m : fallback
}

const AUTH_HOSTS = ["accounts.google.com", "login.microsoftonline.com"]
/** Only the two sign-in pages, over https: the browser is never sent anywhere else. */
export function isAuthUrl(url: string) {
  try {
    const u = new URL(url)
    return u.protocol === "https:" && AUTH_HOSTS.includes(u.host) && !u.username && !u.password
  } catch {
    return false
  }
}
/** A meeting link to show: https only, with the host the seeker reads before opening it. */
export function meetingLink(url: string | null) {
  try {
    const u = new URL(url ?? "")
    return u.protocol === "https:" ? { href: u.href, host: u.host.replace(/^www\./, "") } : null
  } catch {
    return null
  }
}

export async function startEmailConnect(provider: EmailProvider) {
  const { url } = (await apiClient.post<{ url: string }>("/integrations/email/start", { provider })).data
  if (!isAuthUrl(url)) throw new Error("Unexpected sign-in address")
  return url
}
export const getApplicationEmails = async (applicationId: string, page: number, limit = 5) =>
  (await apiClient.get<ApplicationEmailPage>(`/integrations/email/applications/${encodeURIComponent(applicationId)}`, { params: { page, limit } })).data

// ---- One copy of the status for Profile, the shell's strength card and the application page.
type Snap = { status: EmailStatus | null; failed: boolean }
const EMPTY: Snap = { status: null, failed: false }
const FRESH_MS = 60_000
let snap = EMPTY
let readAt = 0
let reading: Promise<EmailStatus> | null = null
let writes = 0 // a connect or disconnect while a read is on its way: that read is old
const subs = new Set<() => void>()
const put = (s: Snap) => {
  snap = s
  subs.forEach((f) => f())
}
const keep = (status: EmailStatus) => {
  writes++
  readAt = Date.now()
  put({ status, failed: false })
  return status
}

export function readEmailStatus(force = false): Promise<EmailStatus> {
  if (!force && snap.status && Date.now() - readAt < FRESH_MS) return Promise.resolve(snap.status)
  if (reading) return reading
  const at = writes
  reading = apiClient
    .get<EmailStatus>("/integrations/email")
    .then((r) => (at === writes || !snap.status ? keep(r.data) : snap.status))
    .catch((e) => {
      put({ ...snap, failed: true })
      throw e
    })
    .finally(() => {
      reading = null
    })
  return reading
}
export const finishEmailConnect = async (code: string, state: string) => keep((await apiClient.post<EmailStatus>("/integrations/email/finish", { code, state })).data)
export const disconnectEmail = async () => keep((await apiClient.delete<EmailStatus>("/integrations/email")).data)

const subscribe = (f: () => void) => {
  subs.add(f)
  return () => void subs.delete(f)
}
export function useEmailStatus() {
  const s = useSyncExternalStore(subscribe, () => snap, () => EMPTY)
  useEffect(() => void readEmailStatus().catch(() => undefined), [])
  return s
}

// "Gmail connected…": left by the callback page, said once by Profile when it opens.
let justConnected: EmailProvider | null = null
export const noteConnected = (p: EmailProvider) => {
  justConnected = p
}
export const takeConnected = () => {
  const p = justConnected
  justConnected = null
  return p
}
