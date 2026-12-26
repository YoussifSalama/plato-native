import { apiClient } from "@/lib/api-client"

export type PairingCode = { code: string; expires_at: string }
export type ExtensionDevice = { id: string; label: string; ext_version: string | null; created_at: string; last_used_at: string | null; expires_at: string }

// Cookie-authenticated web routes. The extension itself never uses these.
export const startPairing = async () => (await apiClient.post<PairingCode>("/extension/pairing/start")).data
export type ResumeMode = "profile" | "tailored"
// The apply modal's "Send them for me" (auto) / "Let me check each one before it's sent" (review). Sent with each Apply
// and kept on that batch; the server keeps the last one as the next default. No Settings page edits it.
export type SubmitMode = "auto" | "review"
// resumeAsk false = "Do this every time" on the Jobs apply choice (2c): resumeMode is used without asking (newer servers).
export const getExtensionSettings = async () => (await apiClient.get<{ createAccounts: boolean; resumeMode: ResumeMode; resumeAsk?: boolean; resumeReview?: boolean; submitMode?: SubmitMode }>("/extension/settings")).data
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
// The balance covers only some of them: nothing starts until the seeker saw that and chose (TokensCoverDialog).
export type TokensCover = { code: "tokens_cover_part"; jobs: number; covers: number; inLine: number; needed: number; balance: number }
export const TOKENS_COVER_EVENT = "plato:tokens-cover"
export type TokensCoverAsk = { info: TokensCover; answer: (go: boolean) => void }
/** The seeker saw the warning and chose not to start: not a failure. */
export class NotStarted extends Error {
  constructor() {
    super("Nothing was started, and no tokens were used.")
  }
}
const askCover = (info: TokensCover) =>
  new Promise<boolean>((answer) => {
    // preventDefault = a dialog took it; without one, never start part of a batch silently
    if (window.dispatchEvent(new CustomEvent<TokensCoverAsk>(TOKENS_COVER_EVENT, { detail: { info, answer }, cancelable: true }))) answer(false)
  })
// `submitMode`: the apply modal's choice for this batch; none = the seeker's last choice (the chat's "tailor these").
export const createApplyBatch = async (jobIds: string[], resumes?: Record<string, "profile" | "tailored">, reapply?: boolean, hold?: boolean, submitMode?: SubmitMode) => {
  const send = async (covered?: boolean) =>
    (await apiClient.post<{ batch_id: string | null; items: { id: string; job_id: string }[]; rejected: { job_id: string; reason: string }[] }>("/extension/apply-batches", { jobIds, ...(resumes && { resumes }), ...(reapply && { reapply }), ...(hold && { hold }), ...(submitMode && { submitMode }), ...(covered && { covered }) })).data
  try {
    return await send()
  } catch (e) {
    const info = (e as { response?: { data?: TokensCover } })?.response?.data
    if (info?.code !== "tokens_cover_part") throw e
    if (!(await askCover(info))) throw new NotStarted()
    return send(true)
  }
}
