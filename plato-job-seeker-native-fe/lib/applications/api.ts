import { apiClient } from "@/lib/api-client"
import type { FieldReview } from "@/lib/jobs/api"

// The Applications page (board 4a), Plato at work (3b) and Check each CV (3a) read the same rows from the server,
// so the same job always says the same thing on every page.
export type Group = "progress" | "needs" | "sent" | "failed" | "skipped"
export type Stage = "needs" | "working" | "ready" | "tailoring" | "sent" | "failed" | "skipped" | "cancelled"
// place: which form field it is, in words; shot: the key of its picture (the server's field-context.ts / field-shots.service.ts)
export type AskQuestion = { id: string; label: string; type: "boolean" | "choice" | "multi" | "text" | "textarea"; options?: string[]; other?: boolean; why?: string; required?: boolean; suggested?: string; place?: string; shot?: string; solo?: boolean
  // what the form's field accepts: the card uses the matching input and checks the answer before it is sent
  input?: "number" | "date" | "email" | "url" | "phone"; min?: string; max?: string; maxLength?: number; pattern?: string
}
export type Need = { kind: "ask" | "review" | "captcha" | "site" | "stop" | "verify"; text: string; code?: string; questions?: AskQuestion[]; review?: FieldReview }
export type AppRow = {
  key: string
  item_id: string | null // the extension's job; null = Plato's own worker applies
  application_id: string | null
  job_id: string
  title: string
  company: string
  location: string | null
  logo: string | null
  domain: string | null
  url: string | null
  stage: Stage
  percent: number
  step: string
  need: Need | null
  answered: boolean // answered (or told to go on) on the web; the browser has not carried on yet
  round_questions?: number // its questions are in the finished batch's box (answered with the AI check): how many are left
  resume: { id: string; approved: boolean } | null
  resume_choice: "tailored" | "profile" | null
  cv_sent: "tailored" | "profile" | null
  failure_kind: string | null
  label: string // the chip's words: why it didn't go through, else the step (the extension panel shows the same)
  code: string | null // the error code of a server problem (PL-XXXXXX), for support
  error: string | null
  engine: "EXTENSION" | "LEGACY" | null
  created_at: string | null
  at: string
}
export type Page = { items: AppRow[]; total: number }
// counts: what each column says, the same numbers the extension panel shows (needs = every job that waits on you + the CV card)
export type Board = Record<Group, Page> & { cvs_to_check: number; counts: Record<Group, number> }
export type Live = Page & {
  running: boolean
  started_at: string | null
  hold: boolean
  online: boolean
  linked: boolean
  counts: { total: number; sent: number; working: number; needs: number; ready: number; tailoring: number; failed: number }
  cvs: { total: number; ready: number; to_check: number; settled: number; made: number }
  skip: number // where this page starts; asked with `job`, the page that job is on
}

const get = async <T>(path: string, params: Record<string, unknown>) => (await apiClient.get<T>(`/job-seeker/applications/${path}`, { params })).data
// each: the Needs you column lists the jobs whose questions are in the round box too, to answer one job at a time
export const getBoard = (take: number) => get<Board>("board", { take, each: 1 })
export const listGroup = (group: Group, skip: number, take: number) => get<Page>("list", { group, skip, take, ...(group === "needs" && { each: 1 }) })
// Every job with its own questions: the activity panel has no question box on top.
export const listNeeds = (take: number) => get<Page>("list", { group: "needs", skip: 0, take, each: 1 })
export const getLive = (skip: number, take: number, only?: "cvs", job?: string) => get<Live>("live", { skip, take, only, job })
export const getRow = (applicationId: string) => get<AppRow>(`${applicationId}/row`, {})

export const setRoundHold = async (hold: boolean) => (await apiClient.post<{ hold: boolean }>("/extension/round/hold", { hold })).data
export const chooseItemResume = async (itemId: string, choice: "profile" | "tailored") => (await apiClient.post(`/extension/items/${itemId}/resume`, { choice })).data
// The picture of the form field a question is about: the seeker's own, private, so fetched with credentials (a blob URL).
export const getFieldShot = async (key: string) => URL.createObjectURL((await apiClient.get<Blob>(`/extension/field-shots/${encodeURIComponent(key)}`, { responseType: "blob" })).data)
export const answerItem = async (itemId: string, answers: { id: string; value: string }[]) => (await apiClient.post<{ saved: number }>(`/extension/items/${itemId}/answers`, { answers })).data
export const settleItem = async (itemId: string, sent: boolean) => (await apiClient.post(`/extension/items/${itemId}/settle`, { sent })).data
// "Try again" / "I did it, continue"; `submit`: the filled answers were checked, send it.
export const continueItem = async (itemId: string, submit?: boolean) => (await apiClient.post(`/extension/items/${itemId}/continue`, { submit })).data
export const skipItem = async (itemId: string) => (await apiClient.post(`/extension/items/${itemId}/release`)).data

// The server's own sentence when it wrote one ("Still unanswered: …"), else what the page says.
export const errorText = (e: unknown, fallback: string) => {
  const m = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message
  return typeof m === "string" ? m : fallback
}
// The sidebar badge and any open page count again.
export const applicationsChanged = () => window.dispatchEvent(new Event("plato:applications-changed"))

// The batch the extension finished: each question once for every form that asked it, and the jobs that wait on the site.
export type RoundJob = { item_id: string; title: string; company: string; logo: string | null; domain: string | null; url?: string | null }
// alert: the last answer did not fit that form (the AI check), why and what to write instead; last = the next answer
// that passes the free checks is taken as typed
export type RoundQuestion = Omit<AskQuestion, "id"> & { key: string; asked_by: RoundJob[]; alert?: { reason: string; suggestion?: string; answer?: string; last: boolean } }
export type RoundResult = { key: string; verdict: "ok" | "fixed" | "wrong"; fixed: { item_id: string; job?: string; value: string }[]; reason?: string; suggestion?: string; sent: number }
export type Round = {
  finished: boolean
  counts: { total: number; sent: number; waiting: number }
  questions: { items: RoundQuestion[]; total: number }
  jobs?: (RoundJob & { questions: number })[] // every job with questions left, and how many (to answer one job at a time)
  site: { items: (RoundJob & { kind: Need["kind"]; text: string })[]; total: number }
}
/** `item`: only the questions that job's form asked; an answer still goes to every form that asked the same. */
export const getRound = async (skip: number, take: number, item?: string) => (await apiClient.get<Round>("/extension/round/questions", { params: { skip, take, item } })).data
export const answerRound = async (key: string, value: string) => (await apiClient.post<{ sent: number }>("/extension/round/questions/answer", { key, value })).data
/** Every answer on the card at once: one check for all of them; the ones that did not fit come back as questions. */
export const answerRoundAll = async (answers: { key: string; value: string }[]) =>
  (await apiClient.post<{ checked: true; results: RoundResult[] } | { checked: false; invalid: { key: string; error: string }[] }>("/extension/round/questions/answers", { answers })).data
export const skipRound = async (key: string) => (await apiClient.post<{ skipped: number }>("/extension/round/questions/skip", { key })).data
