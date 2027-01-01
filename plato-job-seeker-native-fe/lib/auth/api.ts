import { AxiosError } from "axios"
import { apiClient } from "@/lib/api-client"
import type { GooglePhoneValues, LoginFormValues, SignupFormValues } from "./schema"

export type AuthUser = {
  id: string
  full_name: string
  email: string
  phone: string
  onboarding_completed?: boolean
  // Where /onboarding resumes: the furthest step reached.
  onboarding_step?: "documents" | "profile" | "connect"
  // Confirmed through the link in the welcome email.
  email_verified?: boolean
  has_photo?: boolean
  language?: string
  no_password?: boolean // signed up with Google and chose no password yet
  password_changed_at?: string | null // null: never changed since sign-up (created_at)
  created_at?: string
  updated_at?: string
}

async function request<T>(promise: Promise<{ data: T }>): Promise<T> {
  try {
    return (await promise).data
  } catch (error) {
    if (error instanceof AxiosError) {
      // Validation errors come back as a list of zod issues: show the first one's words.
      const m = error.response?.data?.message
      throw new Error((Array.isArray(m) ? m[0]?.message : m) ?? "Request failed")
    }
    throw error
  }
}

function signup(input: SignupFormValues): Promise<AuthUser> {
  const { fullName, email, phone, password } = input
  return request(apiClient.post("/auth/signup", { full_name: fullName, email, phone, password }))
}

function login(input: LoginFormValues): Promise<AuthUser> {
  return request(apiClient.post("/auth/login", input))
}

// Google's ID token, checked by the server. The phone and name come with the second call, for an email with no account.
function loginWithGoogle(idToken: string, more?: GooglePhoneValues): Promise<{ user: AuthUser; created: boolean } | { needs_phone: true; email: string; name: string }> {
  return request(apiClient.post("/auth/google", { id_token: idToken, ...(more && { phone: more.phone, full_name: more.fullName }) }))
}

function logout(): Promise<{ success: boolean }> {
  return request(apiClient.post("/auth/logout"))
}

function getMe(): Promise<AuthUser> {
  return request(apiClient.get("/auth/me"))
}

// Password reset and email confirmation (links sent by email).
const forgotPassword = (email: string) => request<{ ok: boolean }>(apiClient.post("/auth/forgot-password", { email }))
const resetPassword = (token: string, password: string) => request<{ ok: boolean }>(apiClient.post("/auth/reset-password", { token, password }))
const verifyEmail = (token: string) => request<{ ok: boolean; email?: string }>(apiClient.post("/auth/verify-email", { token }))
const resendVerification = () => request<{ sent: boolean }>(apiClient.post("/auth/resend-verification"))

// Settings.
const updateMe = (patch: { full_name?: string; phone?: string; language?: "en" }) => request<AuthUser>(apiClient.patch("/auth/me", patch))
// Profile photo: JPG / PNG / WebP up to 5 MB. Read as a blob (the API is on another origin; the cookie goes with it).
const uploadPhoto = (file: File) => {
  const body = new FormData()
  body.append("file", file)
  return request<AuthUser>(apiClient.post("/auth/me/photo", body))
}
const removePhoto = () => request<AuthUser>(apiClient.delete("/auth/me/photo"))
const getPhotoUrl = async () => URL.createObjectURL(await request<Blob>(apiClient.get("/auth/me/photo", { responseType: "blob" })))
// Settings changed the account: the top bar's avatar follows without a reload.
const USER_CHANGED_EVENT = "plato:user-changed"
const reportUserChanged = (u: AuthUser) => window.dispatchEvent(new CustomEvent<AuthUser>(USER_CHANGED_EVENT, { detail: u }))
const changeEmail = (email: string, password: string) => request<{ sent: boolean }>(apiClient.post("/auth/change-email", { email, password }))
const changePassword = (current: string, next: string) => request<{ ok: boolean }>(apiClient.post("/auth/change-password", { current, next }))
const logoutEverywhere = () => request<{ success: boolean }>(apiClient.post("/auth/logout-all"))
const deleteAccount = (password: string) => request<{ ok: boolean }>(apiClient.delete("/auth/account", { data: { password } }))
// Profile → Settings → Delete account: a link to the account's email; the account goes when it is opened.
const requestAccountDelete = () => request<{ sent: boolean }>(apiClient.post("/auth/account/delete-request"))
const confirmAccountDelete = (token: string) => request<{ ok: boolean }>(apiClient.post("/auth/account/delete-confirm", { token }))
const exportUrl = () => `${apiClient.defaults.baseURL}/auth/account/export`

// Where to go after logging in: only a path on this site ("/jobs?x=1"), never "//evil.com" or "https://…".
function safeNext(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null
  try {
    const u = new URL(raw, "http://x")
    return u.origin === "http://x" && !u.pathname.startsWith("/login") ? u.pathname + u.search + u.hash : null
  } catch {
    return null
  }
}

export { signup, login, loginWithGoogle, logout, getMe, forgotPassword, resetPassword, verifyEmail, resendVerification, updateMe, uploadPhoto, removePhoto, getPhotoUrl, USER_CHANGED_EVENT, reportUserChanged, changeEmail, changePassword, logoutEverywhere, deleteAccount, requestAccountDelete, confirmAccountDelete, exportUrl, safeNext }
