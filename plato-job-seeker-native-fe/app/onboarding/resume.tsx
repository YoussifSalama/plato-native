"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { LoaderCircle } from "lucide-react"
import { getMe } from "@/lib/auth/api"

// /onboarding with no step: back to the furthest step this seeker reached (the server works it out:
// no CV yet → documents, a CV → profile, a confirmed profile → connect).
export function ResumeOnboarding({ query }: { query: string }) {
  const router = useRouter()
  useEffect(() => {
    const go = (step: string) => router.replace(`/onboarding/${step}${query ? `?${query}` : ""}`)
    getMe().then(
      (me) => go(me.onboarding_step ?? "documents"),
      () => go("documents")
    )
  }, [router, query])
  return (
    <div role="status" aria-label="Opening your onboarding" style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#0A57B8", background: "#F3F7FB" }}>
      <LoaderCircle size={28} className="ob-spin" />
    </div>
  )
}
