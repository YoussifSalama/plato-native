"use client"

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowRight, Bookmark, ChevronLeft, ChevronRight, ExternalLink, Plus, RotateCw, Search, SearchX, SlidersHorizontal, Sparkles, X } from "lucide-react"
import { BoardMark, CompanyTile, JobsIco } from "@/components/board-ui"
import { getProfile } from "@/lib/documents/api"
import { COVERED_COUNTRIES, codeOf, nameOf } from "@/lib/countries"
import {
  checkJobsOpen,
  getDiscoveryStats,
  getFollowingCounts,
  getJobList,
  listThreads,
  setSaved,
  type BoardLevel,
  type BoardStyle,
  type BoardTab,
  type JobListQuery,
  type JobMatch,
  type MatchFilters,
  type MatchSort,
  type ThreadSummary,
  type UiCommand,
} from "@/lib/jobs/api"
import { runTitle, searchHref, tabFromParam, timeAgo } from "@/lib/jobs/links"
import { ApplyChoose } from "./apply-choose"
import { FitDrawer } from "./fit-drawer"
import { SearchTitles } from "./search-titles"
import { whereLabel, whyLine, withinDays } from "./job-text"
import "../jobs.css"

// Board 2b "All jobs: your searches on the left, tick jobs or Apply to top N", with the 2c choice on Apply.
// /jobs shows every search; /jobs/<threadId> the same page with that search picked on the left.
const PAGE = 6
const TOP = 10

// The board's filters, on the engine's own results: match %, found by the searched role's name, place, age, style, level.
// ponytail: job type and easy apply left the panel (office jobs are near all full-time; Plato applies either way);
// the server still takes them, so a filter can come back with one chip row.
type F = { places: string[]; egy: boolean; styles: BoardStyle[]; levels: BoardLevel[]; days: number; fit: number; role: boolean; roleFirst: boolean }
const EMPTY: F = { places: [], egy: false, styles: [], levels: [], days: 0, fit: 0, role: false, roleFirst: false }
// Show first: the highest match %, newest first on a tie (the default), or the role searched for, then near roles and skills.
const ORDER_OPTS: [string, number][] = [
  ["Highest match %", 0],
  ["Role I searched", 1],
]
const FIT_OPTS: [string, number][] = [
  ["Any", 0],
  ["60%+", 60],
  ["70%+", 70],
  ["80%+", 80],
]
const STYLE_OPTS: [BoardStyle, string][] = [
  ["REMOTE", "Remote"],
  ["HYBRID", "Hybrid"],
  ["ONSITE", "On-site"],
]
const LEVEL_OPTS: [BoardLevel, string][] = [
  ["entry", "Entry"],
  ["mid", "Mid"],
  ["senior", "Senior"],
  ["lead", "Lead / Manager"],
  ["director", "Director+"],
]
const POSTED_OPTS: [string, number][] = [
  ["Any time", 0],
  ["24 hours", 1],
  ["3 days", 3],
  ["Week", 7],
  ["Month", 30],
]
// An old link's own number (?days=10, ?fit=65) lands on the next wider choice, so one chip is always lit.
const snap = (v: number, opts: [string, number][]) => (v > 0 ? (opts.find(([, d]) => d >= v) ?? opts[opts.length - 1])[1] : 0)

// The view lives in the URL, so refresh, back and a shared link open the same thing (owner, 15 Dec):
// ?tab=saved|following (For you: none) &q= &page=2 &sel=<job ids> and, once the filters differ from the search's own,
// &country=<code>|any &loc= &style= &lvl= &days= &fit= &role=1 &order=role. Written with replace, never push.
// A search opens on its own matches, as many as its number on the left: its level, places, work style, job types
// and age were already applied by the search's own (looser) rules, so copying them in as board filters hid jobs
// the search found (119 on the left, 34 in the list, 15 Dec). Only "jobs I can apply to from <country>" starts on.
// Off for a seeker living outside the served countries (owner, 23 Dec): every job here is in Egypt, Saudi Arabia
// or the UAE, and they mostly look to move there; on, it would hide every "residents only" posting from them.
const livesInServed = (country: string) => COVERED_COUNTRIES.includes(codeOf(country) ?? country.toUpperCase())
const seedOf = (country: string, alertId: string | undefined): F => ({ ...EMPTY, egy: !!country && !alertId && livesInServed(country) })
const csvOf = (v: string | null) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : [])
const pick = <T extends string>(opts: [T, string][], v: string | null) => csvOf(v).filter((x): x is T => opts.some(([k]) => k === x))
function filtersFromUrl(p: URLSearchParams, country: string): F | null {
  const c = p.get("country")
  if (c === null) return null
  const num = (k: string) => Math.max(0, Math.round(Number(p.get(k)) || 0))
  return { places: csvOf(p.get("loc")).slice(0, 10), egy: c !== "any" && !!country, styles: pick(STYLE_OPTS, p.get("style")), levels: pick(LEVEL_OPTS, p.get("lvl")), days: snap(num("days"), POSTED_OPTS), fit: snap(num("fit"), FIT_OPTS), role: p.get("role") === "1", roleFirst: p.get("order") === "role" }
}

const isClosed = (m: JobMatch) => !!m.job.expired_at
// The note under the list after a save: Undo puts the job back as it was.
type Note = { text: string; undo?: JobMatch; view?: boolean; bad?: boolean }

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()

export function JobsBoard({ threadId, command, onState, tourState }: { threadId?: string; command?: UiCommand | null; onState?: (s: { items: JobMatch[]; filters: MatchFilters; sort: MatchSort }) => void; tourState?: string }) {
  const router = useRouter()
  const params = useSearchParams()
  const tab: BoardTab = tabFromParam(params.get("tab"))
  const setTab = (next: BoardTab) => {
    const p = new URLSearchParams(params.toString())
    if (next === "discover") p.delete("tab")
    else p.set("tab", next)
    // A Following card's link opens one follow; changing tab goes back to everything, on its first page.
    for (const k of ["alert", "since", "company", "page", "sel"]) p.delete(k)
    const base = threadId ? `/jobs/${threadId}` : "/jobs"
    router.replace(p.toString() ? `${base}?${p}` : base, { scroll: false })
  }

  // A Following card opens the Following tab for that one follow (?alert=), from where its "N new" starts (?since=).
  const alertId = tab === "following" ? params.get("alert") || undefined : undefined
  const since = alertId ? params.get("since") || undefined : undefined
  const [text, setText] = useState(params.get("company")?.trim() || params.get("q")?.trim() || "")
  const [q, setQ] = useState(text)
  const [threads, setThreads] = useState<ThreadSummary[] | null>(null)
  const [stats, setStats] = useState<{ newThisWeek?: number; saved: number } | null>(null)
  const [fol, setFol] = useState<{ total: number; new: number } | null>(null)
  const [country, setCountry] = useState<string | null>(null)
  const [f, setF] = useState<F | null>(null)
  const [fOpen, setFOpen] = useState(false)
  const [note, setNote] = useState<Note | null>(null)
  const [why, setWhy] = useState<JobMatch | null>(null) // the job whose % is explained in the side panel
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fPanel = useRef<HTMLElement>(null)
  const fBtn = useRef<HTMLButtonElement>(null)
  const closeFilters = () => {
    setFOpen(false)
    fBtn.current?.focus() // back where the seeker was
  }
  // The panel takes focus when it opens, so Esc and Tab work at once.
  useEffect(() => {
    if (fOpen) fPanel.current?.focus()
  }, [fOpen])
  const [skip, setSkip] = useState(() => Math.max(0, Math.round(Number(params.get("page")) || 1) - 1) * PAGE)
  const [data, setData] = useState<{ total: number; closed?: number; own?: number; items: JobMatch[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [picked, setPicked] = useState<string[]>(() => csvOf(params.get("sel")).filter((x) => /^[0-9a-f]{24}$/i.test(x)).slice(0, 50))
  const [choose, setChoose] = useState<string[] | null>(null)

  useEffect(() => {
    listThreads()
      .then(setThreads)
      .catch(() => setThreads([]))
    getDiscoveryStats()
      .then(setStats)
      .catch(() => setStats(null))
    getFollowingCounts()
      .then(setFol)
      .catch(() => setFol(null))
    getProfile()
      .then((p) => setCountry(p.location?.country || null))
      .catch(() => setCountry(null))
      .finally(() => setCountry((c) => c ?? ""))
  }, [])

  // Filters start blank with "Only jobs I can apply to from <country>" on, as the list always opened (seedOf).
  useEffect(() => {
    if (country === null) return
    // One follow opens with every job it counted on the Following page, so the country switch starts off.
    // A link with its own filters (?country=…) opens with those.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- seeded once the seeker's country is known
    setF(filtersFromUrl(new URLSearchParams(window.location.search), country) ?? seedOf(country, alertId))
  }, [country, alertId])
  const seedKey = country !== null ? JSON.stringify(seedOf(country, alertId)) : null

  const query = useMemo<JobListQuery | null>(
    () =>
      f && {
        tab,
        threadId: tab === "following" ? undefined : threadId,
        q: q.trim() || undefined,
        sort: f.roleFirst ? "role" : "best",
        acceptsCountry: f.egy && country ? country : undefined,
        postedWithinDays: f.days || undefined,
        places: f.places,
        styles: f.styles,
        levels: f.levels,
        minFit: f.fit || undefined,
        roleOnly: f.role,
        alertId,
        since,
      },
    [f, tab, threadId, q, country, alertId, since],
  )
  const queryKey = JSON.stringify(query)
  // The first list keeps the page and ticks the URL opened with; later changes start over.
  const firstList = useRef(true)
  useEffect(() => {
    if (!query) return
    if (firstList.current) {
      firstList.current = false
      return
    }
    setSkip(0) // a new list starts on its first page
    // eslint-disable-next-line react-hooks/exhaustive-deps -- queryKey stands for query
  }, [queryKey])
  const listKey = `${tab}|${threadId ?? ""}`
  const lastList = useRef(listKey)
  useEffect(() => {
    if (lastList.current === listKey) return
    lastList.current = listKey
    setPicked([]) // the board clears the ticks when the list changes
  }, [listKey])

  // Mirror the view into the URL (replace, so typing and paging never fill the history).
  useEffect(() => {
    if (!f || seedKey === null) return
    const p = new URLSearchParams(window.location.search)
    const put = (k: string, v: string) => (v ? p.set(k, v) : p.delete(k))
    const custom = JSON.stringify(f) !== seedKey
    put("q", q.trim())
    put("country", custom ? (f.egy && country ? country : "any") : "")
    put("loc", custom ? f.places.join(",") : "")
    put("style", custom ? f.styles.join(",") : "")
    put("lvl", custom ? f.levels.join(",") : "")
    put("days", custom && f.days ? String(f.days) : "")
    put("fit", custom && f.fit ? String(f.fit) : "")
    put("role", custom && f.role ? "1" : "")
    put("order", custom && f.roleFirst ? "role" : "")
    p.delete("type") // old links' filters the panel no longer has
    p.delete("easy")
    put("page", skip ? String(Math.floor(skip / PAGE) + 1) : "")
    put("sel", picked.join(","))
    // Old tab names (?tab=discover, ?tab=apply, ?tab=for-you) are For you: dropped from the URL.
    if (p.has("tab") && p.get("tab") !== "saved" && p.get("tab") !== "following") p.delete("tab")
    const next = p.toString()
    if (next === window.location.search.replace(/^\?/, "")) return
    router.replace(next ? `${window.location.pathname}?${next}` : window.location.pathname, { scroll: false })
  }, [f, seedKey, q, skip, picked, country, router])
  useEffect(() => {
    if (!query) return
    let alive = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the list shows it is loading until the page arrives
    setLoading(true)
    getJobList({ ...query, skip, take: PAGE })
      .then((r) => {
        if (!alive) return
        // A page past the end (an old link, or the last page emptied by an apply): show the last page instead.
        if (!r.items.length && skip > 0 && r.total > 0) return setSkip(Math.floor((r.total - 1) / PAGE) * PAGE)
        setData(r)
        setError(null)
      })
      .catch(() => alive && setError("Plato could not load your jobs. Check your connection and try again."))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- queryKey stands for query
  }, [queryKey, skip, retry])

  // The extension applied to a job, or a search finished: the same page read again, without the loading state.
  const shownKey = useRef("")
  const quiet = useRef<() => void>(() => undefined)
  useEffect(() => {
    quiet.current = () => {
      if (!query || loading) return
      const key = queryKey + skip
      getJobList({ ...query, skip, take: PAGE })
        .then((r) => shownKey.current === key && r.items.length > 0 && setData(r))
        .catch(() => undefined)
    }
    shownKey.current = queryKey + skip
  })
  useEffect(() => {
    const on = () => quiet.current()
    window.addEventListener("plato:applications-changed", on)
    return () => window.removeEventListener("plato:applications-changed", on)
  }, [])

  // An old search or a saved job may have been taken down since: ask about the jobs on screen, once per page shown.
  const openIds = (data?.items ?? []).filter((m) => !isClosed(m)).map((m) => m.job.id)
  const pageKey = (data?.items ?? []).map((m) => m.job.id).join(",")
  useEffect(() => {
    if (!openIds.length) return
    let alive = true
    checkJobsOpen(openIds)
      .then(({ closed }) => {
        if (!alive || !closed.length) return
        const now = new Date().toISOString()
        setData((d) => d && { ...d, closed: (d.closed ?? 0) + closed.length, items: d.items.map((m) => (closed.includes(m.job.id) ? { ...m, job: { ...m.job, expired_at: now } } : m)) })
        setPicked((p) => p.filter((id) => !closed.includes(id)))
      })
      .catch(() => undefined) // the list still works; Apply looks again before anything is queued
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pageKey stands for the jobs on screen
  }, [pageKey])

  // What the list shows, for the Plato AI panel on a search's page.
  useEffect(() => {
    if (data) onState?.({ items: data.items, filters: { q: q || undefined }, sort: f?.roleFirst ? "role" : "best" })
  }, [data, onState, q, f?.roleFirst])

  // The assistant's list commands: a search text, or "apply to these / the top N".
  const handled = useRef<number | null>(null)
  useEffect(() => {
    if (!command || handled.current === command.id || !data || !query) return
    handled.current = command.id
    const e = command.event
    if (e.type === "apply_filter" && e.q !== undefined) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-off command from the assistant
      setText(e.q)
      setQ(e.q)
    } else if (e.type === "propose_apply") {
      if (e.positions?.length) setChoose(e.positions.map((p) => data.items[p - 1]).filter((m) => m && !isClosed(m)).map((m) => m.job.id))
      else
        void getJobList({ ...query, skip: 0, take: Math.min(e.top ?? TOP, 50) })
          .then((r) => setChoose(r.items.filter((m) => !isClosed(m)).map((m) => m.job.id)))
          .catch(() => undefined)
    }
  }, [command, data, query])

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const [topBusy, setTopBusy] = useState(false)
  const liveKey = useRef(queryKey)
  useEffect(() => {
    liveKey.current = queryKey
  }, [queryKey])
  const selectTop = () => {
    if (!query || topBusy) return
    setTopBusy(true)
    const asked = queryKey
    void getJobList({ ...query, skip: 0, take: TOP })
      .then((r) => liveKey.current === asked && setPicked(r.items.filter((m) => !isClosed(m)).map((m) => m.job.id)))
      .catch(() => undefined)
      .finally(() => setTopBusy(false))
  }
  // Save for later: the bookmark answers at once (a note with Undo, and "View saved" from the other tabs).
  // In Saved, a job taken out leaves the list.
  const tell = (n: Note) => {
    if (noteTimer.current) clearTimeout(noteTimer.current)
    setNote(n)
    noteTimer.current = setTimeout(() => setNote(null), 5000)
  }
  useEffect(() => () => void (noteTimer.current && clearTimeout(noteTimer.current)), [])
  const save = (m: JobMatch, undo = false) => {
    const on = !m.saved
    const flip = (v: boolean) => setData((d) => d && { ...d, items: d.items.map((x) => (x.job.id === m.job.id ? { ...x, saved: v } : x)) })
    flip(on)
    setStats((s) => s && { ...s, saved: s.saved + (on ? 1 : -1) })
    setSaved(m.job.id, on)
      .then(() => {
        if (tab === "saved") setRetry((r) => r + 1)
        if (undo) setNote(null)
        else tell({ text: on ? "Saved for later" : "Removed from saved", undo: { ...m, saved: on }, view: on && tab !== "saved" })
      })
      .catch(() => {
        flip(!on)
        setStats((s) => s && { ...s, saved: s.saved + (on ? -1 : 1) })
        tell({ text: on ? "Couldn't save the job. Try again." : "Couldn't remove the job. Try again.", bad: true })
      })
  }
  const submitSearch = () => setQ(text)

  const set = <K extends keyof F>(k: K, v: F[K]) => setF((x) => x && { ...x, [k]: v })
  const flipIn = <T,>(xs: T[], v: T) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v])
  const fCount = f ? [f.places.length > 0, f.egy, f.styles.length > 0, f.levels.length > 0, f.days > 0, f.fit > 0, f.role, f.roleFirst].filter(Boolean).length : 0

  // Filters the seeker set here: with them on, a short list says nothing about the search itself.
  const fOther = fCount - (f?.egy ? 1 : 0) > 0

  const total = data?.total ?? 0
  const closed = data?.closed ?? 0
  const openTotal = Math.max(0, total - closed)
  const items = data?.items ?? []
  const n = picked.length
  const jobWord = n === 1 ? "job" : "jobs"
  const searches = (threads ?? []).filter((t) => t.discovery_runs.length > 0).sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at))
  const thisRun = threadId ? searches.find((t) => t.id === threadId)?.discovery_runs[0] : undefined
  // No search yet: the empty list is a start, not a filter miss (the Egypt filter is on by default).
  const noSearch = tab === "discover" && !threadId && !!threads && !searches.length
  const firstEarlier = searches.findIndex((t) => !isToday(t.updated_at))
  const fresh = stats?.newThisWeek ?? 0
  const closedNote = `${closed} closed. Best match first, tick jobs to apply.`
  const subtitle = tab === "following" ? (data ? `${total} ${since ? "new " : ""}${total === 1 ? "job" : "jobs"} from ${alertId ? "this company" : "the companies you follow"} in your line of work, best match first.` : " ") : data ? (tab === "saved" ? closed ? `${openTotal} saved still open, ${closedNote}` : `${total} saved ${total === 1 ? "job" : "jobs"} to decide on, best match first. Filter them, tick and apply in one go.` : closed ? `${openTotal} ${openTotal === 1 ? "match" : "matches"} still open, ${closedNote}` : `${total} ${total === 1 ? "match" : "matches"} from ${threadId ? "this search" : "your searches"}, best match first. Tick jobs to apply.`) : " "
  const countryName = country ? nameOf(country) : ""
  const tabs: { id: BoardTab; label: string; badge: string }[] = [
    { id: "discover", label: "For you", badge: "" },
    { id: "saved", label: `Saved · ${stats?.saved ?? 0}`, badge: "" },
    { id: "following", label: "Following", badge: fol?.new ? `${fol.new} new` : "" },
  ]
  const rowClick = (e: MouseEvent, id: string, closed: boolean) => {
    if (closed) return
    if ((e.target as HTMLElement).closest("button, a, input, label")) return
    toggle(id)
  }

  const one = (opts: [string, number][], on: number, pick: (v: number) => void, label: string) => (
    <div className="fpo" role="radiogroup" aria-label={label}>
      {opts.map(([text, v]) => (
        <button key={v} type="button" role="radio" className={`fpc${on === v ? " on" : ""}`} aria-checked={on === v} onClick={() => pick(v)}>
          {text}
        </button>
      ))}
    </div>
  )
  const chips = <T extends string>(opts: [T, string][], on: T[], pick: (v: T) => void) => (
    <div className="fpo">
      {opts.map(([k, label]) => (
        <button key={k} type="button" className={`fpc${on.includes(k) ? " on" : ""}`} aria-pressed={on.includes(k)} onClick={() => pick(k)}>
          {label}
        </button>
      ))}
    </div>
  )

  return (
    <div className="pb pb-jobs" data-tour-state={tourState ?? (data ? `jobs.${tab}${items.length ? "" : ".empty"}` : undefined)} style={{ position: "relative", display: "flex", flexDirection: "column" }}>
      <main className="pb-pad" style={{ flex: 1, minWidth: 0, minHeight: 0, padding: "18px 32px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="pb-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: "-.02em" }}>Jobs</h1>
            <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73", whiteSpace: "pre-wrap" }}>{subtitle}</p>
          </div>
          <div className="pb-head jb-tools" style={{ display: "flex", alignItems: "center", gap: 10, flex: "none" }}>
            <label className="pb-search" style={{ display: "flex", alignItems: "center", gap: 10, width: 420, height: 46, padding: "0 6px 0 14px", borderRadius: 14, background: "#fff", border: "1px solid #D5DFEA", color: "#4A5B73" }}>
              <Search size={18} aria-hidden />
              <span className="sr">Search jobs</span>
              <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submitSearch()} placeholder="Search, e.g. partnerships manager in Dubai" style={{ flex: 1, minWidth: 0, border: 0, outline: "none", background: "transparent" }} />
              <button type="button" className="btn btn-p" onClick={submitSearch} style={{ height: 36, padding: "0 14px", fontSize: 13.5 }}>
                Search
              </button>
            </label>
            <button ref={fBtn} type="button" className={`btn btn-s${fCount > 0 ? " fon" : ""}`} onClick={() => setFOpen((o) => !o)} aria-expanded={fOpen} aria-controls="fpanel" style={{ height: 46 }}>
              <SlidersHorizontal size={18} aria-hidden />
              Filters
              {fCount > 0 && <span style={{ minWidth: 22, height: 22, padding: "0 6px", borderRadius: 999, background: "#0A57B8", color: "#fff", fontSize: 12, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{fCount}</span>}
            </button>
          </div>
        </div>

        <div className="pb-split jb-split" style={{ display: "flex", gap: 18 }}>
          <nav className="spn" aria-label="Your searches">
            <Link href="/jobs/new" data-ai="jobs.new-search" className="btn btn-p" style={{ height: 44, width: "100%", flex: "none" }}>
              <Plus size={17} aria-hidden />
              New search
            </Link>
            <Link href="/jobs" className={`sit${threadId ? "" : " on"}`} aria-current={threadId ? "false" : "page"}>
              <span style={{ flex: "none", color: "#0A57B8", display: "inline-flex" }}>
                <JobsIco size={18} />
              </span>
              <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
                <span style={{ fontSize: 14.5, fontWeight: 700 }}>All jobs</span>
              </span>
              {fresh > 0 && (
                <span className="cnt" style={{ color: "#0A57B8", background: "#E8F1FC" }}>
                  +{fresh}
                </span>
              )}
            </Link>
            <div className="jb-hide-m" style={{ height: 1, background: "#EEF2F7", margin: "4px 0", flex: "none" }} />
            <div className="jb-hide-m" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px" }}>
              <span className="eyebrow">Your searches</span>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "#4A5B73" }}>{threads ? searches.length : ""}</span>
            </div>
            {!threads &&
              [0, 1, 2].map((k) => (
                <span key={k} aria-hidden style={{ display: "flex", flexDirection: "column", gap: 6, padding: "9px 10px", minWidth: 150 }}>
                  <span className="sk" style={{ height: 13, width: "80%" }} />
                  <span className="sk" style={{ height: 10, width: "50%" }} />
                </span>
              ))}
            {threads && !searches.length && (
              <p className="jb-hide-m" style={{ margin: 0, padding: "2px 4px", fontSize: 13, lineHeight: 1.5, color: "#4A5B73" }}>Your searches show here. Each one keeps its own matches.</p>
            )}
            {searches.map((t, i) => {
              const run = t.discovery_runs[0]!
              const place = run.query.locations?.[0] || (run.query.countries?.[0] ? nameOf(run.query.countries[0]) : run.query.remoteTypes?.includes("remote") ? "Remote" : "")
              const day = i === 0 && isToday(t.updated_at) ? "Today" : i === firstEarlier ? "Earlier" : ""
              return (
                <span key={t.id} style={{ display: "contents" }}>
                  {day && <span className="jb-hide-m" style={{ padding: "4px 4px 0", fontSize: 12.5, color: "#4A5B73" }}>{day}</span>}
                  <Link href={searchHref(t)} data-ai={`jobs.search:${t.id}`} className={`sit${t.id === threadId ? " on" : ""}`} aria-current={t.id === threadId ? "page" : undefined}>
                    <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                      <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{runTitle(run)}</span>
                      <span style={{ fontSize: 12.5, color: "#4A5B73" }}>{[place, timeAgo(t.updated_at)].filter(Boolean).join(" · ")}</span>
                    </span>
                    {t.open_matches !== undefined && <span className="cnt">{t.open_matches}</span>}
                  </Link>
                </span>
              )
            })}
          </nav>

          <div className="jb-col">
            <div role="tablist" aria-label="Job lists" style={{ display: "flex", alignItems: "center", gap: 4, borderBottom: "1px solid #E1E8F0" }}>
              {tabs.map((t) => (
                <button key={t.id} type="button" data-ai={`jobs.tab.${t.id}`} className={`utab${tab === t.id ? " on" : ""}`} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                  {t.label}
                  {t.badge && <span style={{ fontSize: 11.5, fontWeight: 800, color: "#fff", background: "#0A57B8", padding: "2px 8px", borderRadius: 999 }}>{t.badge}</span>}
                </button>
              ))}
              <span style={{ marginLeft: "auto", fontSize: 13, color: "#4A5B73", paddingBottom: 8 }}>Best match first</span>
            </div>

            {thisRun?.status === "DONE" && tab === "discover" && <SearchTitles key={thisRun.id} run={thisRun} found={data && !loading && !q && !fOther ? openTotal : null} own={data && !loading && !q && !fOther ? (data.own ?? null) : null} />}

            <div className="jb-list" aria-busy={loading} style={{ opacity: loading && data ? 0.6 : 1, transition: "opacity .2s ease" }}>
              {error && !loading && (
                <div role="alert" className="jb-note err">
                  <span className="ni">
                    <RotateCw size={20} aria-hidden />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong>Jobs did not load</strong>
                    <p>{error}</p>
                  </span>
                  <button type="button" className="btn btn-s" onClick={() => setRetry((r) => r + 1)} style={{ height: 40 }}>
                    <RotateCw size={16} aria-hidden />
                    Try again
                  </button>
                </div>
              )}
              {!data &&
                !error &&
                Array.from({ length: PAGE }, (_, k) => (
                  <div key={k} className="row sk-row" aria-hidden>
                    <span className="sk" style={{ width: 19, height: 19, borderRadius: 5 }} />
                    <span className="sk" style={{ width: 40, height: 40, borderRadius: 11 }} />
                    <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                      <span className="sk" style={{ height: 14, width: `${58 - k * 4}%` }} />
                      <span className="sk" style={{ height: 11, width: `${40 + k * 3}%` }} />
                    </span>
                    <span className="sk" style={{ width: 52, height: 28, borderRadius: 999 }} />
                    <span className="sk" style={{ width: 82, height: 38, borderRadius: 12 }} />
                  </div>
                ))}
              {data && !items.length && !error && (
                <div className="jb-note">
                  <span className="ni">{tab === "saved" ? <Bookmark size={20} aria-hidden /> : <SearchX size={20} aria-hidden />}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong>{tab === "saved" ? "No saved jobs yet" : tab === "following" ? "Nothing new from who you follow" : noSearch ? "No searches yet" : fCount || q ? "No jobs match" : "No matches yet"}</strong>
                    <p>{tab === "saved" ? "Tap the bookmark on any job to keep it for later. Here you can filter your saved jobs, compare them and apply to several at once." : tab === "following" ? "New roles in your line of work at the companies you follow show up here." : noSearch ? "Search a job title and Plato ranks every open job for you, best match first." : fCount || q ? "Change or clear the filters to see more jobs." : "Start a new search and Plato ranks every job for you."}</p>
                  </span>
                  {tab === "discover" && (!noSearch && (fCount || q) ? (
                    <button type="button" className="btn btn-s" onClick={() => (setF(EMPTY), setText(""), setQ(""))} style={{ height: 40 }}>
                      Clear filters
                    </button>
                  ) : (
                    <Link href="/jobs/new" className="btn btn-p" style={{ height: 40 }}>
                      <Plus size={16} aria-hidden />
                      New search
                    </Link>
                  ))}
                </div>
              )}
              {items.map((m, i) => {
                const gone = isClosed(m)
                const on = !gone && picked.includes(m.job.id)
                const isNew = tab === "following" && !!m.discovered_at && withinDays(m.discovered_at, 7)
                const warn = m.job.eligibility?.status === "relocation" ? "Needs relocation" : m.job.eligibility?.status === "restricted" ? m.job.eligibility.note : ""
                const meta = [m.job.company, whereLabel(m.job)].filter(Boolean).join(" · ")
                const reasons = m.match_reasons?.filter(Boolean) ?? []
                // The fit score's reasons first ("9 of 12 skills · Your level"); the re-rank's sentence only when there are none.
                const why = reasons.length ? reasons.slice(0, 2).join(" · ") : m.ai_reason || whyLine(m)
                const view = m.job.url || m.job.apply_url
                return (
                  <article key={m.id} id={`job-row-${skip + i + 1}`} className={`row jb-in${on ? " on" : ""}${gone ? " gone" : ""}`} style={{ ["--i" as string]: i }} onClick={(e) => rowClick(e, m.job.id, gone)}>
                    <label className="sr" htmlFor={`cb${i}`}>
                      Select {m.job.title}
                    </label>
                    <input id={`cb${i}`} type="checkbox" checked={on} disabled={gone} onChange={() => toggle(m.job.id)} style={{ width: 19, height: 19, margin: 0, accentColor: "#0A57B8", flex: "none", cursor: gone ? "default" : "pointer" }} />
                    <CompanyTile name={m.job.company} logo={m.job.org_logo || m.job.company_logo} domain={m.job.org_domain || m.job.company_domain} style={{ background: "#fff" }} />
                    <div className="jb-main" style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 5 }}>
                      <span style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0, whiteSpace: "nowrap" }}>
                        <button type="button" className="jb-title" onClick={() => toggle(m.job.id)} aria-pressed={on} disabled={gone}>
                          {m.job.title}
                        </button>
                        <span style={{ fontSize: 13.5, color: "#4A5B73", overflow: "hidden", textOverflow: "ellipsis" }}>{meta}</span>
                        {isNew && <span style={{ flex: "none", fontSize: 11.5, fontWeight: 800, color: "#0A57B8", background: "#E8F1FC", padding: "2px 8px", borderRadius: 999 }}>New</span>}
                      </span>
                      <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, fontSize: 13, color: "#33445C", whiteSpace: "nowrap" }}>
                        <BoardMark size={17} radius={5} />
                        <span className="jb-why">{why}</span>
                        {warn && <span className="jb-old">{warn}</span>}
                        {!gone && m.job.maybe_closed && m.job.posted_at && (
                          <span className="jb-old" title="Plato can't check this site. Open View to be sure before you apply.">
                            Posted {timeAgo(m.job.posted_at)}, may be closed
                          </span>
                        )}
                      </span>
                    </div>
                    {m.match_score === null ? null : (
                      <button type="button" className="mpill" onClick={() => setWhy(m)} aria-haspopup="dialog" aria-label={`${m.match_percent}% match. Why this match`} title="Why this match">
                        {m.match_percent}%
                      </button>
                    )}
                    <span className="jb-acts">
                      <button type="button" data-ai={`results.save:${skip + i + 1}`} className="iconbtn" aria-label={m.saved ? `Remove ${m.job.title} from saved` : `Save ${m.job.title} for later`} aria-pressed={m.saved} title={m.saved ? "Saved. Tap to remove" : "Save for later"} onClick={() => save(m)} style={{ width: 38, height: 38 }}>
                        <Bookmark size={17} fill={m.saved ? "currentColor" : "none"} aria-hidden />
                      </button>
                      {view && (
                        <a href={view} target="_blank" rel="noopener noreferrer" data-ai={`jobs.job:${m.job.id}`} className="btn btn-s" aria-label={`View ${m.job.title} at ${m.job.company} (opens the job post)`} style={{ height: 38, padding: "0 14px", fontSize: 13.5 }}>
                          View
                          <ExternalLink size={14} aria-hidden />
                        </a>
                      )}
                      {gone ? (
                        <span className="jb-closed" title="The company took this job down">
                          Closed
                        </span>
                      ) : (
                        <button type="button" data-ai={`jobs.apply:${m.job.id}`} className="btn btn-p" onClick={() => setChoose([m.job.id])} aria-label={`Apply to ${m.job.title}`} style={{ height: 38, padding: "0 18px", fontSize: 13.5 }}>
                          Apply
                        </button>
                      )}
                    </span>
                  </article>
                )
              })}
            </div>

            <div className={`jb-bar${n ? " on" : ""}`} role="region" aria-label="Selected jobs" hidden={!!data && !items.length}>
              {n > 0 ? (
                <>
                  <span key={n} className="jb-count" aria-hidden>
                    {n}
                  </span>
                  <span style={{ fontSize: 14.5, fontWeight: 700 }} aria-live="polite">
                    <span className="sr">{n} </span>selected
                  </span>
                  <button type="button" className="jb-link muted" onClick={() => setPicked([])}>
                    Clear
                  </button>
                  <button type="button" data-ai="jobs.apply-selected" className="btn btn-p" onClick={() => setChoose(picked)} style={{ height: 40 }}>
                    Apply to {n} {jobWord}
                    <ArrowRight size={16} aria-hidden />
                  </button>
                </>
              ) : (
                <span style={{ fontSize: 14, color: "#4A5B73" }}>Tick jobs to apply to several at once.</span>
              )}
              <button type="button" data-ai="jobs.top-ten" className="jb-link" onClick={selectTop} disabled={topBusy || !openTotal}>
                <Sparkles size={15} aria-hidden />
                Select my top {Math.min(TOP, openTotal || TOP)}
              </button>
              <span className="jb-pages">
                <span className="jb-range" style={{ fontSize: 13, color: "#4A5B73" }}>{data ? `${total ? skip + 1 : 0}–${skip + items.length} of ${total}` : ""}</span>
                <button type="button" className="pg" aria-label="Previous page" disabled={skip === 0 || loading} onClick={() => setSkip((s) => Math.max(0, s - PAGE))}>
                  <ChevronLeft size={16} aria-hidden />
                </button>
                <button type="button" className="pg" aria-label="Next page" disabled={skip + PAGE >= total || loading} onClick={() => setSkip((s) => s + PAGE)}>
                  <ChevronRight size={16} aria-hidden />
                </button>
              </span>
            </div>
          </div>
        </div>
      </main>

      {fOpen && f && (
        <>
          <div className="fp-back" onClick={closeFilters} aria-hidden />
          <section id="fpanel" ref={fPanel} tabIndex={-1} className="fp" role="dialog" aria-modal="true" aria-labelledby="fp-title" onKeyDown={(e) => {
              if (e.key === "Escape") return closeFilters()
              if (e.key !== "Tab") return
              // Tab stays inside the panel while it is open.
              const all = e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input")
              const first = all[0], last = all[all.length - 1]
              const to = e.shiftKey ? (document.activeElement === first || document.activeElement === e.currentTarget ? last : null) : document.activeElement === last ? first : null
              if (!to) return
              e.preventDefault()
              to.focus()
            }}>
            <header className="fp-head">
              <div>
                <h2 id="fp-title">Filters</h2>
                <p>Narrow this list. It updates as you choose.</p>
              </div>
              <button type="button" className="jc-x" onClick={closeFilters} aria-label="Close filters">
                <X size={18} aria-hidden />
              </button>
            </header>
            <div className="fp-body">
              <div className="fp-col">
              <div className="fpg">
                <span className="fpl">Match</span>
                <span className="fph">How well the job fits your CV.</span>
                {one(FIT_OPTS, f.fit, (v) => set("fit", v), "Match")}
                <label className="fp-sw">
                  <span>
                    Only the role I searched
                    <small>Hide jobs found through a near role or a shared skill.</small>
                  </span>
                  <button type="button" className={`sw${f.role ? " on" : ""}`} role="switch" aria-checked={f.role} aria-label="Only the role I searched" onClick={() => set("role", !f.role)}>
                    <span />
                  </button>
                </label>
              </div>
              <div className="fpg">
                <span className="fpl">Show first</span>
                {one(ORDER_OPTS, f.roleFirst ? 1 : 0, (v) => set("roleFirst", v === 1), "Show first")}
              </div>
              <div className="fpg">
                <span className="fpl">Posted</span>
                {one(POSTED_OPTS, f.days, (v) => set("days", v), "Posted")}
              </div>
              </div>
              <div className="fp-col">
              <div className="fpg">
                <span className="fpl">Location</span>
                <div className="fp-loc">
                  {f.places.map((name, i) => (
                    <span key={`${name}-${i}`} className="fp-tag">
                      {name}
                      <button type="button" aria-label={`Remove ${name}`} onClick={() => set("places", f.places.filter((_, j) => j !== i))}>
                        <X size={12} aria-hidden />
                      </button>
                    </span>
                  ))}
                  {f.places.length < 10 && (
                    <input
                      aria-label="Add a city or country"
                      placeholder={f.places.length ? "Add another" : "Type a city or country, press Enter"}
                      enterKeyHint="done"
                      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                        const v = e.currentTarget.value.trim()
                        if (e.key === "Backspace" && !e.currentTarget.value && f.places.length) set("places", f.places.slice(0, -1))
                        if (e.key !== "Enter" || !v) return
                        e.preventDefault()
                        if (!f.places.some((x) => x.toLowerCase() === v.toLowerCase())) set("places", [...f.places, v])
                        e.currentTarget.value = ""
                      }}
                    />
                  )}
                </div>
                {countryName && (
                  <label className="fp-sw">
                    <span>Only jobs I can apply to from {countryName}</span>
                    <button type="button" className={`sw${f.egy ? " on" : ""}`} role="switch" aria-checked={f.egy} aria-label={`Only jobs I can apply to from ${countryName}`} onClick={() => set("egy", !f.egy)}>
                      <span />
                    </button>
                  </label>
                )}
              </div>
              <div className="fpg">
                <span className="fpl">Work style</span>
                {chips(STYLE_OPTS, f.styles, (v) => set("styles", flipIn(f.styles, v)))}
              </div>
              <div className="fpg">
                <span className="fpl">Experience level</span>
                {chips(LEVEL_OPTS, f.levels, (v) => set("levels", flipIn(f.levels, v)))}
              </div>
              </div>
            </div>
            <footer className="fp-foot">
              <button type="button" className="fp-clear" disabled={!fCount} onClick={() => setF(EMPTY)}>
                Clear all
              </button>
              <button type="button" className="btn btn-p" onClick={closeFilters} aria-live="polite" style={{ height: 44, padding: "0 22px", minWidth: 150 }}>
                {loading ? "Updating…" : total ? `Show ${total} ${total === 1 ? "job" : "jobs"}` : "No jobs, loosen a filter"}
              </button>
            </footer>
          </section>
        </>
      )}

      <div className="jb-toast-at" role="status" aria-live="polite">
        {note && (
          <div className={`jb-toast${note.bad ? " bad" : ""}`}>
            <span className="jb-toast-ico">{note.bad ? <X size={15} aria-hidden /> : <Bookmark size={15} fill={note.undo?.saved ? "currentColor" : "none"} aria-hidden />}</span>
            <span className="jb-toast-text">{note.text}</span>
            {note.view && (
              <button type="button" onClick={() => (setNote(null), setTab("saved"))}>
                View saved
              </button>
            )}
            {note.undo && (
              <button type="button" onClick={() => note.undo && save(note.undo, true)}>
                Undo
              </button>
            )}
            <button type="button" className="jb-toast-x" aria-label="Dismiss" onClick={() => setNote(null)}>
              <X size={14} aria-hidden />
            </button>
          </div>
        )}
      </div>

      <FitDrawer
        match={why}
        onClose={() => setWhy(null)}
        onApply={(id) => {
          setWhy(null)
          setChoose([id])
        }}
      />

      <ApplyChoose
        jobIds={choose}
        onClose={() => setChoose(null)}
        onStarted={() => {
          setChoose(null)
          setPicked([])
          // Jobs with Plato leave For you; reload the page of the list (and the searches' numbers on the left).
          setRetry((r) => r + 1)
          listThreads()
            .then(setThreads)
            .catch(() => undefined)
        }}
      />
    </div>
  )
}
