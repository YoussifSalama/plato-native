"use client"

import { useEffect, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { keepCv } from "@/lib/jobs/pending-cv"
import { pill } from "./ui"

/** Pick a resume here; /search checks it, uploads it and carries on from there. */
export function UploadButton({ children, ...look }: { children: ReactNode } & Parameters<typeof pill>[0]) {
  const router = useRouter()
  useEffect(() => router.prefetch("/search"), [router])
  return (
    <label className={pill({ ...look, className: `relative ${look?.className ?? ""}` })}>
      {children}
      <input
        type="file"
        accept=".pdf,.docx"
        className="absolute size-px overflow-hidden opacity-0"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (!file) return
          keepCv(file)
          router.push("/search?step=upload")
        }}
      />
    </label>
  )
}
