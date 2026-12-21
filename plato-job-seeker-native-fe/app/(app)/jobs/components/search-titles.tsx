"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { AxiosError } from "axios"
import { BellPlus, Check, Plus, Search, X } from "lucide-react"
import { apiClient } from "@/lib/api-client"
import { nameOf } from "@/lib/countries"
import { createAlert } from "@/lib/insights/api"
import { getTokenEstimates } from "@/lib/credits/api"
import { replayOf, type DiscoveryRun } from "@/lib/jobs/api"

const MAX = 8 // titles one search takes (server: startRunSchema)
const FEW = 10

const said = (e: unknown, other: string) => {
  const m = e instanceof AxiosError ? (e.response?.data as { message?: unknown } | undefined)?.message : null
  return typeof m === "string" ? m : other
}
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * What this search looked for, above its results: every title can be taken off or another added (other work the
 * seeker has done is offered, never searched by itself). A search that found little says so, with ways to find more.
 */
export function SearchTitles({ run, found }: { run: DiscoveryRun; found: number | null }) {
  const router = useRouter()
  const q = run.query
  const why = new Map((q.titlePlan ?? []).map((t) => [t.title, t.reason]))
  const [titles, setTitles] = useState(q.titles)
  const [adding, setAdding] = useState<string | null>(null) // the text being typed; null = closed
  const [cost, setCost] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [alert, setAlert] = useState<"idle" | "busy" | "on">("idle")

  const changed = titles.length !== q.titles.length || titles.some((t) => !q.titles.includes(t))
  const offered = (q.suggestedTitles ?? []).filter((s) => !titles.some((t) => same(t, s.title)))
  const asked = (q.requestedTitles?.length ? q.requestedTitles : q.titles)[0] ?? ""
  const place = (q.countries ?? []).map(nameOf).join(", ")
  const narrowed = !!q.level || !!q.postedWithinDays || (q.remoteTypes.length > 0 && !q.remoteTypes.includes("any"))
  const few = found !== null && found < FEW

  useEffect(() => {
    if (!changed && !(few && narrowed)) return
    getTokenEstimates()
      .then((e) => setCost(e.estimates.find((x) => x.action === "deep_search")?.about ?? 0))
      .catch(() => undefined)
  }, [changed, few, narrowed])

  const add = (title: string) => {
    const t = title.trim()
    if (t && titles.length < MAX && !titles.some((x) => same(x, t))) setTitles([...titles, t])
  }
  async function search(wider = false) {
    if (busy || !titles.length || !run.thread_id) return
    setBusy(true)
    setError(null)
    try {
      const { data } = await apiClient.post<DiscoveryRun>("/job-seeker/discover", replayOf(run, titles, wider))
      router.push(`/jobs/search?thread=${run.thread_id}&run=${data.id}`)
    } catch (e) {
      setError(said(e, "The search could not start. Try again."))
      setBusy(false)
    }
  }
  async function alertMe() {
    setAlert("busy")
    setError(null)
    try {
      await createAlert({ kind: "FIELD", title: asked, location: place.split(", ")[0] || null })
      setAlert("on")
    } catch (e) {
      setError(said(e, "The alert could not be saved. Try again."))
      setAlert("idle")
    }
  }
  const tokens = cost ? ` · about ${cost} tokens` : ""

  return (
    <section className="st" aria-label="What this search looked for">
      <div className="st-row">
        <span className="st-label">Looking for</span>
        {titles.map((t) => (
          <span key={t} className="st-chip" title={why.get(t)}>
            {t}
            {titles.length > 1 && (
              <button type="button" aria-label={`Remove ${t}`} onClick={() => setTitles(titles.filter((x) => x !== t))}>
                <X size={13} aria-hidden />
              </button>
            )}
          </span>
        ))}
        {titles.length < MAX &&
          (adding === null ? (
            <button type="button" className="st-add" onClick={() => setAdding("")}>
              <Plus size={14} aria-hidden />
              Add a job title
            </button>
          ) : (
            <input
              autoFocus
              className="st-input"
              aria-label="Job title to add"
              placeholder="Job title, then Enter"
              maxLength={60}
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
              onBlur={() => (add(adding), setAdding(null))}
              onKeyDown={(e) => {
                if (e.key === "Enter") (add(adding), setAdding(""))
                if (e.key === "Escape") setAdding(null)
              }}
            />
          ))}
      </div>
      {offered.length > 0 && titles.length < MAX && (
        <div className="st-row">
          <span className="st-label">You also worked in</span>
          {offered.map((s) => (
            <button key={s.title} type="button" className="st-add" title={s.reason} onClick={() => add(s.title)}>
              <Plus size={14} aria-hidden />
              {s.title}
            </button>
          ))}
        </div>
      )}
      {few && !changed && (
        <div className="st-row">
          <p className="st-few">
            {found === 0 ? "No open jobs" : `Only ${found} open ${found === 1 ? "job" : "jobs"}`} for this{place ? ` in ${place}` : ""} right now.
          </p>
          {narrowed && (
            <button type="button" className="btn btn-s st-btn" disabled={busy} onClick={() => void search(true)}>
              <Search size={15} aria-hidden />
              Any level, work style and date{tokens}
            </button>
          )}
          <button type="button" className="btn btn-s st-btn" disabled={alert !== "idle"} onClick={() => void alertMe()}>
            {alert === "on" ? <Check size={15} aria-hidden /> : <BellPlus size={15} aria-hidden />}
            {alert === "on" ? "We'll tell you about new ones" : "Tell me when new ones open"}
          </button>
        </div>
      )}
      {changed && (
        <div className="st-row">
          <button type="button" className="btn btn-p st-btn" disabled={busy || !titles.length} onClick={() => void search()}>
            <Search size={15} aria-hidden />
            {busy ? "Starting…" : `Search again${tokens}`}
          </button>
          <button type="button" className="jb-link muted" onClick={() => setTitles(q.titles)}>
            Undo
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="st-err">
          {error}
        </p>
      )}
    </section>
  )
}
