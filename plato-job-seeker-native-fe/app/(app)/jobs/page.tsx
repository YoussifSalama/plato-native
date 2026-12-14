"use client"

import { Suspense, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { threadHref } from "@/lib/jobs/links"
import { JobsBoard } from "./components/jobs-board"

// Board 2b, All jobs: every search's matches, the searches on the left, tick jobs or apply to the top ones.
function JobsContent() {
  const router = useRouter()
  const params = useSearchParams()
  // Old links (/jobs?search=<id>) open that search: the same board with it picked on the left.
  const searchId = params.get("search")
  useEffect(() => {
    if (searchId) router.replace(threadHref(searchId))
  }, [searchId, router])
  if (searchId) return null
  return <JobsBoard />
}

export default function JobsPage() {
  return (
    <Suspense>
      <JobsContent />
    </Suspense>
  )
}
