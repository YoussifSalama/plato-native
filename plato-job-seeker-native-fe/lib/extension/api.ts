import { apiClient } from "@/lib/api-client"

export type PairingCode = { code: string; expires_at: string }
export type ExtensionDevice = { id: string; label: string; ext_version: string | null; created_at: string; last_used_at: string | null; expires_at: string }

// Cookie-authenticated web routes. The extension itself never uses these.
export const startPairing = async () => (await apiClient.post<PairingCode>("/extension/pairing/start")).data
export type ResumeMode = "profile" | "tailored"
// resumeAsk false = "Do this every time" on the Jobs apply choice (2c): resumeMode is used without asking (newer servers).
export const getExtensionSettings = async () => (await apiClient.get<{ createAccounts: boolean; resumeMode: ResumeMode; resumeAsk?: boolean; resumeReview?: boolean }>("/extension/settings")).data
// The same saved choice as the extension's "Resume to upload" (its default for every job without its own)
// resumeReview = "Tailor, but let me check each CV first" (Profile, Settings): Plato waits for an OK on every tailored CV.
export const saveResumeMode = async (resumeMode: ResumeMode, resumeAsk?: boolean, resumeReview?: boolean) => (await apiClient.post("/extension/settings", { resumeMode, resumeAsk, resumeReview })).data
// Asking each time starts clean: no saved wish to check every CV is left behind the question.
export const saveResumeAsk = async (resumeAsk: boolean) => (await apiClient.post("/extension/settings", { resumeAsk, ...(resumeAsk && { resumeReview: false }) })).data
export const listDevices = async () => (await apiClient.get<ExtensionDevice[]>("/extension/devices")).data
export const removeAllDevices = async () => (await apiClient.post<{ revoked: number }>("/extension/devices/revoke-all")).data

export type ExtensionProgress = {
  online: boolean // a linked browser spoke to the server in the last 90 s
  linked: boolean
  counts: { waiting: number; working: number; needsYou: number; submitted: number; failed: number; skipped: number }
  active: number
  recent: { id: string; application_id: string | null; title: string; company: string; logo: string | null; domain: string | null; stage: string; step: string; resume_choice: string | null; state: string; note: string | null; updated_at: string }[]
  today?: { sent: number; tailored: number; found: number } // since this browser's midnight
}
export const getExtensionProgress = async () => (await apiClient.get<ExtensionProgress>("/extension/progress", { params: { since: new Date(new Date().setHours(0, 0, 0, 0)).toISOString() } })).data
// Put jobs in the extension's queue: each becomes a waiting job in the panel. Jobs whose site the
// extension cannot apply on (or already queued / applied) come back in `rejected` with the reason.
// `reapply`: the seeker confirmed applying again to jobs Plato already marked as sent.
export const createApplyBatch = async (jobIds: string[], resumes?: Record<string, "profile" | "tailored">, reapply?: boolean, hold?: boolean) =>
  (await apiClient.post<{ batch_id: string | null; items: { id: string; job_id: string }[]; rejected: { job_id: string; reason: string }[] }>("/extension/apply-batches", { jobIds, ...(resumes && { resumes }), ...(reapply && { reapply }), ...(hold && { hold }) })).data
