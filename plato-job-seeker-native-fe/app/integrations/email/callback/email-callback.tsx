"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Loader2, MailX } from "lucide-react"
import { PlatoMark } from "@/components/plato-orb"
import { StatIcon } from "@/components/plato-ui"
import { buttonVariants } from "@/components/ui/button"
import { emailError, finishEmailConnect, noteConnected, type EmailProvider } from "@/lib/email/api"
import { reportStrengthChanged } from "@/lib/profile-strength"

type Result = { ok: EmailProvider } | { title: string; text: string } | "login"
const FAILED = "Your email isn't connected"
const cleanUrl = () => window.history.replaceState(null, "", window.location.pathname)

async function finish(): Promise<Result> {
  const q = new URLSearchParams(window.location.search)
  const code = q.get("code")
  const state = q.get("state")
  const error = q.get("error")
  if (error || !code || !state) {
    cleanUrl()
    return error === "access_denied" ? { title: "You cancelled the connection", text: "Nothing was connected. You can try again whenever you like." } : { title: FAILED, text: "The sign-in didn't finish. Please try again." }
  }
  try {
    const s = await finishEmailConnect(code, state)
    cleanUrl()
    if (!s.connection) return { title: FAILED, text: "The sign-in didn't finish. Please try again." }
    noteConnected(s.connection.provider)
    reportStrengthChanged()
    return { ok: s.connection.provider }
  } catch (e) {
    // Signed out: the API client is already on its way to log in and back here, with this same address.
    if ((e as { response?: { status?: number } })?.response?.status === 401) return "login"
    cleanUrl()
    return { title: FAILED, text: emailError(e, "Something went wrong while connecting. Please try again.") }
  }
}

// The code works once, and effects can run twice (strict mode): both runs share this one request.
let running: Promise<Result> | null = null

export function EmailCallback() {
  const router = useRouter()
  const [bad, setBad] = useState<{ title: string; text: string } | null>(null)
  useEffect(() => {
    let alive = true
    const run = (running ??= finish())
    void run.then((r) => {
      if (!alive) return
      running = null // answered: a later visit is a new sign-in
      if (r === "login") return
      if ("ok" in r) router.replace("/profile/settings")
      else setBad(r)
    })
    return () => {
      alive = false
    }
  }, [router])

  return (
    <section aria-live="polite" aria-busy={!bad} className="flex w-full max-w-md flex-col items-center gap-5 rounded-2xl border bg-card p-8 text-center shadow-[0_30px_60px_-40px_rgba(0,91,167,0.6)]">
      <PlatoMark size={44} />
      {bad ? (
        <>
          <StatIcon icon={MailX} accent="amber" className="size-12 rounded-full [&_svg]:size-6" />
          <div className="flex flex-col gap-1.5">
            <h1 className="type-section-title text-[20px]">{bad.title}</h1>
            <p className="type-body text-text-secondary">{bad.text}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link href="/profile/settings" className={buttonVariants({ variant: "outline", className: "h-10 px-5" })}>
              Back to Settings
            </Link>
            <Link href="/profile/settings?connect=email" className={buttonVariants({ className: "h-10 px-5" })}>
              Try again
            </Link>
          </div>
        </>
      ) : (
        <>
          <Loader2 className="size-7 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
          <div className="flex flex-col gap-1.5">
            <h1 className="type-section-title text-[20px]">Connecting your email</h1>
            <p className="type-body text-text-secondary">This takes a few seconds.</p>
          </div>
        </>
      )}
    </section>
  )
}
