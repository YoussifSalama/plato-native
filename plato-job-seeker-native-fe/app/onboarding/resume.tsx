"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { getMe } from "@/lib/auth/api"
import { Ico, ICONS } from "@/app/onboarding/components/onboarding-header"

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
    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#4A5B73", background: "#F3F7FB" }}>
      <Ico d={ICONS.spinner} size={24} className="ob-spin" />
    </div>
  )
}
