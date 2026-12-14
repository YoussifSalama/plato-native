"use client"

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { BoardMark, CompanyTile, Ico, ICONS, JobsIco } from "@/components/board-ui"
import { getProfile } from "@/lib/documents/api"
import { nameOf } from "@/lib/countries"
import {
  getDiscoveryStats,
  getFollowingCounts,
  getJobList,
  listThreads,
  setSaved,
  type BoardJobType,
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
import { runTitle, searchHref, timeAgo } from "@/lib/jobs/links"
import { ApplyChoose } from "./apply-choose"
import { whereLabel, whyLine, withinDays } from "./job-text"

// Board 2b "All jobs: your searches on the left, tick jobs or Apply to top N", with the 2c choice on Apply.
// /jobs shows every search; /jobs/<threadId> the same page with that search picked on the left.
const PAGE = 6
const TOP = 10
const TAB_KEYS: BoardTab[] = ["discover", "saved", "following"]

type F = { places: string[]; egy: boolean; styles: BoardStyle[]; levels: BoardLevel[]; types: BoardJobType[]; days: number; easy: boolean }
const EMPTY: F = { places: [], egy: false, styles: [], levels: [], types: [], days: 0, easy: false }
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
const TYPE_OPTS: [BoardJobType, string][] = [
  ["full", "Full-time"],
  ["part", "Part-time"],
  ["contract", "Contract"],
  ["freelance", "Freelance"],
  ["intern", "Internship"],
]
const POSTED_OPTS: [string, number][] = [
  ["Any time", 0],
  ["Last 24 hours", 1],
  ["Last 3 days", 3],
  ["Last week", 7],
  ["Last 2 weeks", 14],
  ["Last month", 30],
]

// "Filled in from this search": the search's own places, work style, level, job types and age.
function fromSearch(t: ThreadSummary | undefined, egy: boolean): F {
  const q = t?.discovery_runs[0]?.query
  if (!q) return { ...EMPTY, egy }
  const remote = (q.remoteTypes ?? []).map((r) => r.toLowerCase())
  const styles = remote.includes("any") || remote.length >= 3 ? [] : STYLE_OPTS.map(([k]) => k).filter((k) => remote.includes(k === "ONSITE" ? "onsite" : k.toLowerCase()))
  const types = TYPE_OPTS.map(([k]) => k).filter((k) => (q.jobTypes ?? []).some((j) => new RegExp(k === "freelance" ? "freelanc" : k, "i").test(j)))
  const level = (q.level ?? "") as BoardLevel
  return { places: q.locations ?? [], egy, styles, levels: LEVEL_OPTS.some(([k]) => k === level) ? [level] : [], types, days: q.postedWithinDays ?? 0, easy: false }
}

const daysLabel = (d: number) => (!d ? "Any time" : d === 1 ? "Last 24 hours" : `Last ${d} days`)
const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()

export function JobsBoard({ threadId, command, onState, tourState }: { threadId?: string; command?: UiCommand | null; onState?: (s: { items: JobMatch[]; filters: MatchFilters; sort: MatchSort }) => void; tourState?: string }) {
  const router = useRouter()
  const params = useSearchParams()
  const tab: BoardTab = TAB_KEYS.find((t) => t === params.get("tab")) ?? "discover"
  const setTab = (next: BoardTab) => {
    const p = new URLSearchParams(params.toString())
    if (next === "discover") p.delete("tab")
    else p.set("tab", next)
    // A Following card's link opens one follow; changing tab goes back to everything.
    for (const k of ["alert", "since", "company"]) p.delete(k)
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
  const [skip, setSkip] = useState(0)
  const [data, setData] = useState<{ total: number; items: JobMatch[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string[]>([])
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

  // Filters start from the picked search (or blank for All jobs), with "Only jobs I can apply to from <country>"
  // on by default, as the list always opened.
  const thread = threads?.find((t) => t.id === threadId)
  useEffect(() => {
    if (threads === null || country === null) return
    // One follow opens with every job it counted on the Following page, so the country switch starts off.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- seeded once the search and the seeker's country are known
    setF(fromSearch(thread, !!country && !alertId))
  }, [threads, country, thread, alertId])

  const query = useMemo<JobListQuery | null>(
    () =>
      f && {
        tab,
        threadId: tab === "following" ? undefined : threadId,
        q: q.trim() || undefined,
        sort: "newest",
        acceptsCountry: f.egy && country ? country : undefined,
        postedWithinDays: f.days || undefined,
        places: f.places,
        styles: f.styles,
        levels: f.levels,
        jobTypes: f.types,
        easyApply: f.easy,
        alertId,
        since,
      },
    [f, tab, threadId, q, country, alertId, since],
  )
  const queryKey = JSON.stringify(query)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new list starts on its first page
    setSkip(0)
  }, [queryKey])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the board clears the ticks when the list changes
    setPicked([])
  }, [tab, threadId])
  useEffect(() => {
    if (!query) return
    let alive = true
    getJobList({ ...query, skip, take: PAGE })
      .then((r) => alive && (setData(r), setError(null)))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Could not load jobs"))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- queryKey stands for query
  }, [queryKey, skip])

  // What the list shows, for the Plato AI panel on a search's page.
  useEffect(() => {
    if (data) onState?.({ items: data.items, filters: { q: q || undefined }, sort: "newest" })
  }, [data, onState, q])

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
      if (e.positions?.length) setChoose(e.positions.map((p) => data.items[p - 1]?.job.id).filter((x): x is string => !!x))
      else
        void getJobList({ ...query, skip: 0, take: Math.min(e.top ?? TOP, 50) })
          .then((r) => setChoose(r.items.map((m) => m.job.id)))
          .catch(() => undefined)
    }
  }, [command, data, query])

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const selectTop = () =>
    query &&
    void getJobList({ ...query, skip: 0, take: TOP })
      .then((r) => setPicked(r.items.map((m) => m.job.id)))
      .catch(() => undefined)
  const save = (m: JobMatch) => {
    const flip = (v: boolean) => setData((d) => d && { ...d, items: d.items.map((x) => (x.id === m.id ? { ...x, saved: v } : x)) })
    flip(!m.saved)
    setStats((s) => s && { ...s, saved: s.saved + (m.saved ? -1 : 1) })
    setSaved(m.job.id, !m.saved).catch(() => {
      flip(m.saved)
      setStats((s) => s && { ...s, saved: s.saved + (m.saved ? 1 : -1) })
    })
  }
  const submitSearch = () => setQ(text)

  const set = <K extends keyof F>(k: K, v: F[K]) => setF((x) => x && { ...x, [k]: v })
  const flipIn = <T,>(xs: T[], v: T) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v])
  const fCount = f ? [f.places.length > 0, f.egy, f.styles.length > 0, f.levels.length > 0, f.types.length > 0, f.days > 0, f.easy].filter(Boolean).length : 0

  const total = data?.total ?? 0
  const items = data?.items ?? []
  const n = picked.length
  const jobWord = n === 1 ? "job" : "jobs"
  const searches = (threads ?? []).filter((t) => t.discovery_runs.length > 0).sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at))
  const firstEarlier = searches.findIndex((t) => !isToday(t.updated_at))
  const fresh = stats?.newThisWeek ?? 0
  const subtitle = tab === "following" ? (data ? `${total} ${alertId ? "new " : ""}${total === 1 ? "job" : "jobs"} from ${alertId ? "this follow" : "the companies and job titles you follow"}, newest first.` : " ") : data ? `${total} matches from your searches, newest first. Tick jobs to apply.` : " "
  const countryName = country ? nameOf(country) : ""
  const tabs: { id: BoardTab; label: string; badge: string }[] = [
    { id: "discover", label: "For you", badge: "" },
    { id: "saved", label: `Saved · ${stats?.saved ?? 0}`, badge: "" },
    { id: "following", label: "Following", badge: fol?.new ? `${fol.new} new` : "" },
  ]
  const rowClick = (e: MouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest("button, a, input, label")) return
    toggle(id)
  }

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
    <div className="pb pb-jobs pb-fill" data-tour-state={tourState ?? (data ? `jobs.${tab}${items.length ? "" : ".empty"}` : undefined)} style={{ position: "relative", display: "flex", flexDirection: "column" }}>
      <main className="pb-pad" style={{ flex: 1, minWidth: 0, minHeight: 0, padding: "18px 32px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="pb-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: "-.02em" }}>Jobs</h1>
            <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73", whiteSpace: "pre" }}>{subtitle}</p>
          </div>
          <div className="pb-head" style={{ display: "flex", alignItems: "center", gap: 10, flex: "none" }}>
            <label className="pb-search" style={{ display: "flex", alignItems: "center", gap: 10, width: 420, height: 46, padding: "0 6px 0 14px", borderRadius: 14, background: "#fff", border: "1px solid #D5DFEA", color: "#4A5B73" }}>
              <Ico d={ICONS.search} size={18} />
              <span className="sr">Search jobs</span>
              <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submitSearch()} placeholder="Search, e.g. partnerships manager in Dubai" style={{ flex: 1, minWidth: 0, border: 0, outline: "none", background: "transparent" }} />
              <button type="button" className="btn btn-p" onClick={submitSearch} style={{ height: 36, padding: "0 14px", fontSize: 13.5 }}>
                Search
              </button>
            </label>
            <button type="button" className={`btn btn-s${fCount > 0 ? " fon" : ""}`} onClick={() => setFOpen((o) => !o)} aria-expanded={fOpen} aria-controls="fpanel" style={{ height: 46 }}>
              <Ico d={ICONS.filters} size={18} />
              Filters
              {fCount > 0 && <span style={{ minWidth: 22, height: 22, padding: "0 6px", borderRadius: 999, background: "#0A57B8", color: "#fff", fontSize: 12, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{fCount}</span>}
            </button>
          </div>
        </div>

        <div className="pb-split" style={{ flex: 1, minHeight: 0, display: "flex", gap: 18 }}>
          <nav className="spn" aria-label="Your searches">
            <Link href="/jobs/new" className="btn btn-p" style={{ height: 44, width: "100%", flex: "none" }}>
              <Ico d={ICONS.plus} size={17} />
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
            <div style={{ height: 1, background: "#EEF2F7", margin: "4px 0", flex: "none" }} />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px" }}>
              <span className="eyebrow">Your searches</span>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "#4A5B73" }}>{searches.length}</span>
            </div>
            {searches.map((t, i) => {
              const run = t.discovery_runs[0]!
              const place = run.query.locations?.[0] || (run.query.countries?.[0] ? nameOf(run.query.countries[0]) : run.query.remoteTypes?.includes("remote") ? "Remote" : "")
              const day = i === 0 && isToday(t.updated_at) ? "Today" : i === firstEarlier ? "Earlier" : ""
              return (
                <span key={t.id} style={{ display: "contents" }}>
                  {day && <span style={{ padding: "4px 4px 0", fontSize: 12.5, color: "#4A5B73" }}>{day}</span>}
                  <Link href={searchHref(t)} className={`sit${t.id === threadId ? " on" : ""}`} aria-current={t.id === threadId ? "page" : undefined}>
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

          <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", gap: 14 }}>
            <div role="tablist" aria-label="Job lists" style={{ display: "flex", alignItems: "center", gap: 4, borderBottom: "1px solid #E1E8F0" }}>
              {tabs.map((t) => (
                <button key={t.id} type="button" className={`utab${tab === t.id ? " on" : ""}`} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                  {t.label}
                  {t.badge && <span style={{ fontSize: 11.5, fontWeight: 800, color: "#fff", background: "#0A57B8", padding: "2px 8px", borderRadius: 999 }}>{t.badge}</span>}
                </button>
              ))}
              <span style={{ marginLeft: "auto", fontSize: 13, color: "#4A5B73", paddingBottom: 8 }}>Newest first</span>
            </div>

            <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: 10 }}>
              {error && (
                <p role="alert" style={{ margin: 0, padding: "12px 18px", borderRadius: 14, background: "#fff", border: "1px solid #E1E8F0", fontSize: 14, color: "#B42318" }}>
                  {error}
                </p>
              )}
              {data && !items.length && !error && (
                <p style={{ margin: 0, padding: "12px 18px", borderRadius: 14, background: "#fff", border: "1px solid #E1E8F0", fontSize: 14, color: "#4A5B73" }}>
                  {tab === "saved" ? "No saved jobs yet. Tap the bookmark on a job to keep it here." : tab === "following" ? "No new roles from the companies you follow yet." : fCount || q ? "No jobs match these filters. Change or clear them." : "No matches yet. Start a new search and Plato ranks every job for you."}
                </p>
              )}
              {items.map((m, i) => {
                const on = picked.includes(m.job.id)
                const isNew = tab === "following" && !!m.discovered_at && withinDays(m.discovered_at, 7)
                const warn = m.job.eligibility?.status === "relocation" ? "Needs relocation" : m.job.eligibility?.status === "restricted" ? m.job.eligibility.note : ""
                const meta = [m.job.company, whereLabel(m.job)].filter(Boolean).join(" · ")
                return (
                  <article key={m.id} className={`row${on ? " on" : ""}`} onClick={(e) => rowClick(e, m.job.id)}>
                    <label className="sr" htmlFor={`cb${i}`}>
                      Select {m.job.title}
                    </label>
                    <input id={`cb${i}`} type="checkbox" checked={on} onChange={() => toggle(m.job.id)} style={{ width: 19, height: 19, margin: 0, accentColor: "#0A57B8", flex: "none", cursor: "pointer" }} />
                    <CompanyTile name={m.job.company} logo={m.job.org_logo || m.job.company_logo} domain={m.job.org_domain || m.job.company_domain} style={{ background: "#fff" }} />
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 5 }}>
                      <span style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0, whiteSpace: "nowrap" }}>
                        <button type="button" onClick={() => toggle(m.job.id)} style={{ border: 0, background: "none", padding: 0, textAlign: "left", font: "700 15.5px/1.3 var(--pb-sans)", color: "#0B1B33", cursor: "pointer", flex: "none", maxWidth: "70%", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {m.job.title}
                        </button>
                        <span style={{ fontSize: 13.5, color: "#4A5B73", overflow: "hidden", textOverflow: "ellipsis" }}>{meta}</span>
                        {isNew && <span style={{ flex: "none", fontSize: 11.5, fontWeight: 800, color: "#0A57B8", background: "#E8F1FC", padding: "2px 8px", borderRadius: 999 }}>New</span>}
                      </span>
                      <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, fontSize: 13, color: "#33445C", whiteSpace: "nowrap" }}>
                        <BoardMark size={17} radius={5} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{whyLine(m)}</span>
                        {warn && <span style={{ flex: "none", fontSize: 12, fontWeight: 600, color: "#8A5200", background: "#FFF4DD", padding: "3px 8px", borderRadius: 7 }}>{warn}</span>}
                      </span>
                    </div>
                    {m.match_score === null ? (
                      <span className="ring" style={{ visibility: "hidden" }} aria-hidden />
                    ) : (
                      <span className="ring" style={{ background: `conic-gradient(#0A57B8 ${Math.round(m.match_percent * 3.6)}deg, #E1E8F0 0)` }} aria-label={`${m.match_percent}% match`}>
                        <span>{m.match_percent}%</span>
                      </span>
                    )}
                    <button type="button" className="iconbtn" aria-label={m.saved ? "Saved job" : "Save job"} aria-pressed={m.saved} onClick={() => save(m)} style={{ width: 38, height: 38 }}>
                      <Ico d={ICONS.bookmark} size={17} />
                    </button>
                    <button type="button" className="btn btn-p" onClick={() => setChoose([m.job.id])} style={{ height: 38, padding: "0 18px", fontSize: 13.5, flex: "none" }}>
                      Apply
                    </button>
                  </article>
                )
              })}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 14, padding: "10px 12px 10px 16px", borderRadius: 16, background: "#fff", border: "1px solid #D5DFEA", boxShadow: "0 8px 24px rgba(11,27,51,.08)" }}>
              {n > 0 ? (
                <>
                  <span style={{ width: 28, height: 28, flex: "none", borderRadius: "50%", background: "#0A57B8", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 13.5, fontWeight: 800 }}>{n}</span>
                  <span style={{ fontSize: 14.5, fontWeight: 700 }}>selected</span>
                  <button type="button" onClick={() => setPicked([])} style={{ border: 0, background: "none", padding: 0, font: "600 14px var(--pb-sans)", color: "#4A5B73", cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 }}>
                    Clear
                  </button>
                  <button type="button" className="btn btn-p" onClick={() => setChoose(picked)} style={{ height: 40 }}>
                    Apply to {n} {jobWord}
                    <Ico d={ICONS.arrow} size={16} />
                  </button>
                </>
              ) : (
                <span style={{ fontSize: 14, color: "#4A5B73" }}>Tick jobs to apply to several at once.</span>
              )}
              <button type="button" onClick={selectTop} style={{ border: 0, background: "none", padding: 0, font: "700 14px var(--pb-sans)", color: "#0A57B8", cursor: "pointer" }}>
                Select my top {TOP}
              </button>
              <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 13, color: "#4A5B73" }}>{data ? `${total ? skip + 1 : 0}–${skip + items.length} of ${total}` : ""}</span>
                <button type="button" className="pg" aria-label="Previous page" disabled={skip === 0} onClick={() => setSkip((s) => Math.max(0, s - PAGE))}>
                  <Ico d={ICONS.left} size={16} />
                </button>
                <button type="button" className="pg" aria-label="Next page" disabled={skip + PAGE >= total} onClick={() => setSkip((s) => s + PAGE)}>
                  <Ico d={ICONS.right} size={16} />
                </button>
              </span>
            </div>
          </div>
        </div>
      </main>

      {fOpen && f && (
        <section id="fpanel" className="fp" role="dialog" aria-label="Filters" style={{ top: 75 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px 12px", borderBottom: "1px solid #EEF2F7" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 17, fontWeight: 800 }}>Filters</span>
              <span style={{ fontSize: 13, color: "#4A5B73" }}>Filled in from this search. Change anything.</span>
            </div>
            <button type="button" onClick={() => setFOpen(false)} aria-label="Close filters" style={{ width: 34, height: 34, border: 0, borderRadius: 10, background: "#F1F5FA", cursor: "pointer", fontSize: 18, color: "#33445C" }}>
              ×
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "18px 24px", padding: "16px 20px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="fpg">
                <span className="fpl">Location</span>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, minHeight: 40, padding: "4px 6px", border: "1px solid #D5DFEA", borderRadius: 12 }}>
                  {f.places.map((name, i) => (
                    <span key={`${name}-${i}`} style={{ display: "inline-flex", alignItems: "center", gap: 2, height: 28, padding: "0 4px 0 10px", borderRadius: 999, background: "#E8F1FC", color: "#0A3F86", fontSize: 13, fontWeight: 600, border: "1px solid #C9DCF5" }}>
                      {name}
                      <button type="button" aria-label={`Remove ${name}`} onClick={() => set("places", f.places.filter((_, j) => j !== i))} style={{ width: 22, height: 22, border: 0, background: "transparent", color: "inherit", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                        <Ico d={ICONS.x} size={12} />
                      </button>
                    </span>
                  ))}
                  <input
                    aria-label="Add a city or country"
                    placeholder="Add a city or country"
                    onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                      const v = e.currentTarget.value.trim()
                      if (e.key !== "Enter" || !v) return
                      set("places", [...f.places, v])
                      e.currentTarget.value = ""
                    }}
                    style={{ flex: "1 1 120px", minWidth: 0, height: 28, border: 0, outline: "none", font: "500 13.5px var(--pb-sans)" }}
                  />
                </div>
                {countryName && (
                  <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 13.5, fontWeight: 600, color: "#33445C" }}>
                    Only jobs I can apply to from {countryName}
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
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="fpg">
                <span className="fpl">Posted</span>
                <div className="fpo">
                  {POSTED_OPTS.map(([label, d]) => (
                    <button key={label} type="button" className={`fpc${f.days === d ? " on" : ""}`} aria-pressed={f.days === d} onClick={() => set("days", d)}>
                      {label}
                    </button>
                  ))}
                </div>
                <label style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 2 }}>
                  <span style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#4A5B73" }}>
                    <span>Or pick any range</span>
                    <strong style={{ color: "#0B1B33" }}>{daysLabel(f.days)}</strong>
                  </span>
                  <input type="range" min={1} max={60} step={1} value={f.days || 60} onChange={(e) => set("days", Number(e.target.value))} aria-label="Posted within this many days" style={{ width: "100%", accentColor: "#0A57B8" }} />
                </label>
              </div>
              <div className="fpg">
                <span className="fpl">Job type</span>
                {chips(TYPE_OPTS, f.types, (v) => set("types", flipIn(f.types, v)))}
              </div>
              <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 13.5, fontWeight: 800, color: "#0B1B33" }}>
                Easy apply only
                <button type="button" className={`sw${f.easy ? " on" : ""}`} role="switch" aria-checked={f.easy} aria-label="Easy apply only" onClick={() => set("easy", !f.easy)}>
                  <span />
                </button>
              </label>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 20px 16px", borderTop: "1px solid #EEF2F7" }}>
            <button type="button" onClick={() => setF(EMPTY)} style={{ border: 0, background: "none", padding: 0, font: "700 14px var(--pb-sans)", color: "#0A57B8", cursor: "pointer" }}>
              Clear all
            </button>
            <button type="button" className="btn btn-p" onClick={() => setFOpen(false)} style={{ height: 44, padding: "0 22px" }}>
              Show {total} jobs
            </button>
          </div>
        </section>
      )}

      <ApplyChoose
        jobIds={choose}
        onClose={() => setChoose(null)}
        onStarted={() => {
          setChoose(null)
          setPicked([])
          // Jobs with Plato leave For you; reload the page of the list.
          if (query) void getJobList({ ...query, skip, take: PAGE }).then(setData).catch(() => undefined)
        }}
      />
    </div>
  )
}
