import { AxiosError } from "axios"
import { apiClient } from "@/lib/api-client"
import type { Every, PlanPrice } from "./periods"

// Plato tokens: one balance for every paid action (AI replies, the AI ranking
// of a search, voice interviews), refilled each month. The server never sends
// dollars, only tokens.
// One line of history: many calls of one kind (count) arrive as one line; an open "hold" is tokens reserved for a call or run in progress.
export type TokenMove = { id: string; kind: "grant" | "consume" | "hold" | "release" | "adjust" | "topup"; amount: number; balanceAfter: number; feature: string | null; category: string | null; label: string; count: number; at: string }
// spent: this period's spending, summed on the server by kind of work. nextBefore: pass it back for the next page of history.
// A plan paid by card. pastDue: the last payment failed. endsAt: cancelled, runs until then. nextPlan, nextEvery: what it renews as, when that changes. every: how often it is paid; renewsAt: the next payment (tokens refill every month, resetsAt).
export type Subscription = { every?: Every; renewsAt?: string; nextEvery?: Every | null; pastDue: boolean; endsAt: string | null; nextPlan: string | null; nextPlanLabel: string | null }
// billing: has a Stripe page with a card and invoices.
export type TokenAccount = { subscription?: Subscription | null; billing?: boolean; plan: string; planLabel?: string; balance: number; topup: number; monthly: number; periodStart: string; resetsAt: string; paidUntil: string | null; awaitingEmail: boolean; spent: { total: number; byCategory: Record<string, number> }; history: TokenMove[]; nextBefore: string | null; usage?: TokenUsage }
// This period's tokens and count for three kinds of work (Profile → Plan and tokens).
export type TokenUsage = Record<"tailored" | "applied" | "answers", { tokens: number; count: number }>
// What the admin panel has on sale (the plans collection): nothing about plans is fixed in the app.
// onlinePayment: Upgrade and Buy open the payment page; off, they send a request to the Plato team.
export type TokenPrices = { onlinePayment?: boolean; plans: Record<string, PlanPrice>; topups: Record<string, { label: string; tokens: number; priceUsd: number }> }
// A plan or pack the seeker asked for while online payment is closed; the Plato team sets it up by email.
export type PlanRequest = { id: string; kind: "plan" | "topup"; key: string; every?: Every | null; label: string; tokens: number; priceUsd: number; at: string }
// Rounded figures from the server (the same ones the assistant uses): "about" is usual, "upTo" the most.
export type EstimateAction = "search_message" | "career_message" | "resume" | "mock_interview" | "research" | "cv_analysis" | "voice_minute" | "voice_scorecard" | "interview_start" | "interview_answer" | "interview_answer_coach" | "deep_search" | "quiz" | "candidate_report"
export type TokenEstimate = { action: EstimateAction; label: string; about: number; upTo: number; note?: string }
export type TokenEstimates = { plan: string; balance: number; awaitingEmail?: boolean; monthly: number; refillsOn: string; estimates: TokenEstimate[] }
// The body of a 402 from any paid route. email_unverified: the free tokens wait for a confirmed email.
export type OutOfTokens = { code: "insufficient_tokens" | "email_unverified"; message: string; balance: number; resetsAt: string; needed?: number }

export const getTokens = async (limit = 20, before?: string) => (await apiClient.get<TokenAccount>("/job-seeker/credits", { params: { limit, before } })).data
export const getTokenPrices = async () => (await apiClient.get<TokenPrices>("/job-seeker/credits/prices")).data
export const getTokenEstimates = async () => (await apiClient.get<TokenEstimates>("/job-seeker/credits/estimates")).data
// Start paying: Stripe's page, or (a cheaper plan, or keeping the one being cancelled) a change booked for the next renewal.
export type CheckoutResult = { url: string } | { scheduled: { plan: string; label: string; every?: Every; at: string } }
export type CheckoutItem = { plan: string; every?: Every } | { pack: string }
export const startCheckout = async (item: CheckoutItem) => (await apiClient.post<CheckoutResult>("/job-seeker/credits/checkout", item)).data
// Upgrade / Buy: the checkout URL once payment opens; until then the server records a request (asking twice
// returns the same one) and answers 503 payments_unavailable with it.
export async function requestPlan(item: CheckoutItem): Promise<CheckoutResult | { request: PlanRequest; duplicate: boolean }> {
  try {
    return await startCheckout(item)
  } catch (e) {
    const body = e instanceof AxiosError ? (e.response?.data as { code?: string; request?: PlanRequest; duplicate?: boolean } | undefined) : undefined
    if (body?.code === "payments_unavailable" && body.request) return { request: body.request, duplicate: !!body.duplicate }
    throw e
  }
}
// Back from Stripe's page (?paid=<session>): applies the payment if Stripe has the money, else "processing": ask again.
export type PaymentConfirmed = { status: "done" | "processing"; kind: "plan" | "topup"; label: string; tokens: number }
export const confirmPayment = async (session: string) => (await apiClient.post<PaymentConfirmed>("/job-seeker/credits/confirm", { session })).data
// Stripe's page for the card, the invoices and cancelling.
export const openPortal = async () => (await apiClient.post<{ url: string }>("/job-seeker/credits/portal")).data
// What the seeker paid, newest first. amount and refunded are in cents. review: paid, and the team is looking at it.
export type PaymentRow = { id: string; label: string; amount: number; refunded: number; currency: string; status: "applied" | "review" | "refunded"; at: string }
export const getPayments = async (before?: string) => (await apiClient.get<{ items: PaymentRow[]; nextBefore: string | null }>("/job-seeker/credits/payments", { params: { before } })).data
// Stripe's page for one payment, with the PDF. Asked for when it is opened, so the link never goes stale.
export const getInvoiceUrl = async (id: string) => (await apiClient.get<{ url: string }>(`/job-seeker/credits/payments/${encodeURIComponent(id)}/invoice`)).data.url
export const getPlanRequests = async () => (await apiClient.get<{ items: PlanRequest[] }>("/job-seeker/credits/requests")).data.items
export const cancelPlanRequest = async (id: string) => (await apiClient.delete<{ ok: true }>(`/job-seeker/credits/requests/${id}`)).data

export const isOutOfTokens = (status: number | undefined, data: unknown): data is OutOfTokens => status === 402 && ["insufficient_tokens", "email_unverified"].includes((data as { code?: string } | null)?.code ?? "")

// Window events, so any request anywhere can tell the balance and the dialog.
export const OUT_OF_TOKENS_EVENT = "plato:out-of-tokens"
export const TOKENS_CHANGED_EVENT = "plato:tokens-changed"
export const reportOutOfTokens = (body: OutOfTokens) => window.dispatchEvent(new CustomEvent<OutOfTokens>(OUT_OF_TOKENS_EVENT, { detail: body }))
export const reportTokensChanged = () => window.dispatchEvent(new Event(TOKENS_CHANGED_EVENT))

export const formatTokens = (n: number) => Math.round(n).toLocaleString("en-US")

