"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { AxiosError } from "axios"
import { Check, Plus, Search, X } from "lucide-react"
import { CompanyTile } from "@/components/board-ui"
import { apiClient } from "@/lib/api-client"
import { nameOf } from "@/lib/countries"
import { createAlert, getHiringCompanies, type CompanySuggestion } from "@/lib/insights/api"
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
export function SearchTitles({ run, found, own }: { run: DiscoveryRun; found: number | null; own: number | null }) {
  const router = useRouter()
  const q = run.query
  const why = new Map((q.titlePlan ?? []).map((t) => [t.title, t.reason]))
  const [titles, setTitles] = useState(q.titles)
  const [adding, setAdding] = useState<string | null>(null) // the text being typed; null = closed
  const [cost, setCost] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A search that found little: employers hiring this work, each to follow (owner, 22 Dec: alerts follow companies).
  const [hiring, setHiring] = useState<CompanySuggestion[]>([])
  const [follows, setFollows] = useState<Record<string, "busy" | "on">>({})

  const changed = titles.length !== q.titles.length || titles.some((t) => !q.titles.includes(t))
  const offered = (q.suggestedTitles ?? []).filter((s) => !titles.some((t) => same(t, s.title)))
  const asked = (q.requestedTitles?.length ? q.requestedTitles : q.titles)[0] ?? ""
  const place = (q.countries ?? []).map(nameOf).join(", ")
  const narrowed = !!q.level || !!q.postedWithinDays || (q.remoteTypes.length > 0 && !q.remoteTypes.includes("any"))
  const few = found !== null && found < FEW
  // Few jobs of the work asked for (near work and skill finds left out): the employers hiring it, to follow.
  const fewOwn = own !== null && own < FEW

  const places = q.locations.length ? q.locations : (q.countries ?? []).map(nameOf)
  const placesKey = places.join("|")
  useEffect(() => {
    if (!fewOwn || !asked) return
    let live = true
    getHiringCompanies(asked, placesKey ? placesKey.split("|") : [])
      .then((r) => live && setHiring(r.items))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [fewOwn, asked, placesKey])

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
  async function follow(c: CompanySuggestion) {
    if (follows[c.key]) return
    setFollows((f) => ({ ...f, [c.key]: "busy" }))
    setError(null)
    try {
      await createAlert({ kind: "COMPANY", company: c.name })
      setFollows((f) => ({ ...f, [c.key]: "on" }))
    } catch (e) {
      setError(said(e, "That company could not be followed. Try again."))
      setFollows((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== c.key)))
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
        </div>
      )}
      {fewOwn && !changed && hiring.length > 0 && (
        <div className="st-hire">
          <span className="st-label">Hiring this work · follow to hear of new jobs</span>
          <ul className="st-cos">
            {hiring.map((c) => {
              const state = follows[c.key]
              return (
                <li key={c.key} className={`st-co${state === "on" ? " on" : ""}`}>
                  <CompanyTile name={c.name} logo={c.logo} domain={c.domain} className="st-co-logo" />
                  <span className="st-co-text">
                    <strong title={c.name}>{c.name}</strong>
                    <span>
                      {c.jobs} open {c.jobs === 1 ? "role" : "roles"}
                    </span>
                  </span>
                  <button type="button" className="st-co-btn" disabled={!!state} aria-pressed={state === "on"} aria-label={state === "on" ? `Following ${c.name}` : `Follow ${c.name}`} onClick={() => void follow(c)}>
                    {state === "on" ? <Check size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
                    {state === "on" ? "Following" : state ? "…" : "Follow"}
                  </button>
                </li>
              )
            })}
          </ul>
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
