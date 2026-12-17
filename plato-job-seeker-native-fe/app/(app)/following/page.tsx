"use client"

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { ArrowRight, Briefcase, Building2, Check, Plus, RotateCw, Search, SlidersHorizontal, X } from "lucide-react"
import { companyMark } from "@/components/board-ui"
import { CADENCES, createAlert, deleteAlert, getInsights, getSuggestedCompanies, getTitleSuggestions, listAlerts, saveAlertSettings, searchCompanies, type Cadence, type CompanySuggestion, type InsightsOverview, type JobAlert, type Page, type TitleSuggestion } from "@/lib/insights/api"
import { useReveal } from "../_home/home-parts"

// Board 4b "Following: companies and roles" (Plato: new job-seeker flow). Companies you follow with their new jobs,
// a search over every company in the job index, and suggestions; the job titles section below is the same pieces
// for a title and its place. Every follow is a job alert, sent together on the alert cadence. The jobs themselves
// are listed on Jobs → Following (match pill, Why this match, Apply), where each card's link goes.
const messageOf = (e: unknown) => {
  const data = (e as { response?: { data?: { message?: unknown } } })?.response?.data
  return typeof data?.message === "string" ? data.message : "Something went wrong. Try again in a moment."
}
// The board's tile colours for a company with no logo, picked by name so a company keeps its colour.
const COLORS = ["#0A57B8", "#0F7A45", "#7A3FC4", "#C2410C", "#0E7490", "#B42318", "#1D4ED8", "#047857", "#9D174D", "#4338CA"]
const colorOf = (name: string) => COLORS[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length]!
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const placeOf = (t: { location: string | null; remote_only: boolean }) => (t.remote_only ? "Remote" : t.location || "Any place")
const titleKey = (t: { title: string | null; location: string | null; remote_only: boolean }) => `${(t.title ?? "").trim().toLowerCase()}|${t.remote_only ? "remote" : (t.location ?? "").trim().toLowerCase()}`
// A follow being added has a temporary id until the server answers; it can't be unfollowed meanwhile.
const TMP = "tmp:"
const isTmp = (a: JobAlert) => a.id.startsWith(TMP)
const cadenceWords = (c: Cadence) => (c === "DAILY" ? "daily" : c === "WEEKLY" ? "weekly" : "every 3 days")

// The company's logo (from the job index, else its website's icon) on white; none: its initials on its colour.
function Logo({ name, logo, domain, size = 46 }: { name: string; logo?: string | null; domain?: string | null; size?: number }) {
  const sources = [logo, domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128` : null].filter((s): s is string => !!s)
  const [failed, setFailed] = useState(0)
  const src = sources[failed]
  if (src)
    return (
      <span className="ic img" style={{ width: size, height: size }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- remote company logos */}
        <img src={src} alt={`${name} logo`} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed((n) => n + 1)} />
      </span>
    )
  return (
    <span className="ic" style={{ width: size, height: size, background: colorOf(name) }} aria-hidden="true">
      {companyMark(name)}
    </span>
  )
}

function RoleIcon({ size = 46 }: { size?: number }) {
  return (
    <span className="ic role" style={{ width: size, height: size }} aria-hidden="true">
      <Briefcase size={Math.round(size * 0.44)} strokeWidth={1.8} />
    </span>
  )
}

function SearchBox({ label, placeholder, value, onChange, inputRef, dataAi }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; inputRef: RefObject<HTMLInputElement | null>; dataAi: string }) {
  return (
    <label className="fl-search">
      <Search size={19} strokeWidth={1.8} aria-hidden="true" />
      <span className="sr">{label}</span>
      <input ref={inputRef} type="search" data-ai={dataAi} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Escape" && value && onChange("")} />
      {value && (
        <button type="button" className="fl-clear" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => (onChange(""), inputRef.current?.focus())}>
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </label>
  )
}

// "Companies you follow · 3 of 5 on Free · All their jobs → · + Follow a company"
function ListHead({ id, title, used, limit, plan, add, onAdd, jobs }: { id: string; title: string; used: number | null; limit: number; plan: string; add: string | null; onAdd: () => void; jobs: boolean }) {
  return (
    <div className="fl-head">
      <h2 id={id}>{title}</h2>
      <span className="fl-headr">
        {used !== null && (
          <span style={{ fontSize: 13, color: "#4A5B73" }}>
            {used} of {limit} on {plan}
          </span>
        )}
        {jobs && (
          <Link href="/jobs?tab=following" className="lk">
            All their jobs <ArrowRight size={15} aria-hidden="true" />
          </Link>
        )}
        {add && (
          <button type="button" className="fbtn" onClick={onAdd}>
            <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
            {add}
          </button>
        )}
      </span>
    </div>
  )
}

function SuggestHead({ sub }: { sub: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 4 }}>
      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>Suggested for you</h3>
      <span style={{ fontSize: 13, color: "#4A5B73" }}>{sub}</span>
    </div>
  )
}

// A card in a grid that animates in and out as follows come and go (layout keeps the others gliding into place).
function GridItem({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion()
  return (
    <motion.div className="fl-gi" layout={!reduce} initial={reduce ? false : { opacity: 0, scale: 0.96, y: 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.96, transition: { duration: 0.16 } }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }} style={{ display: "flex", minWidth: 0 }}>
      {children}
    </motion.div>
  )
}

// A followed company or title: its tile, name, the jobs link, and "✓ Following" (hover: Unfollow).
// The Jobs page's Following tab for this one follow: from where its "N new" starts, or all its open jobs.
const followLink = (a: JobAlert, onlyNew: boolean) => `/jobs?tab=following&alert=${a.id}${onlyNew && a.new_since ? `&since=${encodeURIComponent(a.new_since)}` : ""}`

function FollowedCard({ a, icon, name, place, onUnfollow }: { a: JobAlert; icon: ReactNode; name: string; place?: string; onUnfollow: (a: JobAlert) => void }) {
  const n = a.new_count ?? 0
  const open = a.open ?? 0
  const pre = place ? `${place} · ` : ""
  const line = isTmp(a) ? (
    <span className="fl-line wait">{pre}Looking for its jobs…</span>
  ) : n ? (
    <Link href={followLink(a, true)} className="fl-line new">
      {pre}
      {plural(n, "new job")}
      {a.kind === "FIELD" ? " this week" : ""} <ArrowRight size={13} aria-hidden="true" />
    </Link>
  ) : open ? (
    <Link href={followLink(a, false)} className="fl-line">
      {pre}
      {plural(open, "open job")} <ArrowRight size={13} aria-hidden="true" />
    </Link>
  ) : (
    <span className="fl-line none">{pre}No open jobs right now</span>
  )
  return (
    <div className="fc">
      {icon}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
        <span title={name} className="fl-name">
          {name}
        </span>
        {line}
      </div>
      <UnfollowPill a={a} name={name} onUnfollow={onUnfollow} />
    </div>
  )
}

// "✓ Following"; on hover or focus it says what a press does.
function UnfollowPill({ a, name, onUnfollow }: { a: JobAlert; name: string; onUnfollow: (a: JobAlert) => void }) {
  const busy = isTmp(a)
  return (
    <button type="button" className="pill" aria-label={`Unfollow ${name}`} disabled={busy} aria-busy={busy || undefined} onClick={() => onUnfollow(a)}>
      <span className="on">
        <Check size={13} strokeWidth={3} aria-hidden="true" />
        Following
      </span>
      <span className="off" aria-hidden="true">
        <X size={13} strokeWidth={3} />
        Unfollow
      </span>
    </button>
  )
}

// A suggestion: tile, name, why ("12 roles for you"), and "+ Follow". At the plan's limit the button does nothing;
// the line above the grid and its tooltip say why. `wrap`: a job title may take two lines.
function SuggestCard({ icon, name, sub, full, fullHint, onFollow, wrap = false }: { icon: ReactNode; name: string; sub: string; full: boolean; fullHint: string; onFollow: () => void; wrap?: boolean }) {
  return (
    <div className="ct">
      {icon}
      <span style={{ display: "flex", flexDirection: "column", gap: 2, width: "100%", minWidth: 0 }}>
        <span title={name} className={wrap ? "fl-name wrap" : "fl-name"} style={{ fontSize: 14 }}>
          {name}
        </span>
        <span style={{ fontSize: 12, color: "#4A5B73", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</span>
      </span>
      <button type="button" className="fb" aria-label={`Follow ${name}`} aria-disabled={full || undefined} title={full ? fullHint : undefined} onClick={() => !full && onFollow()}>
        <Plus size={14} strokeWidth={2.6} aria-hidden="true" />
        Follow
      </button>
    </div>
  )
}

function Note({ children, icon, action }: { children: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="fl-none">
      {icon}
      <span>{children}</span>
      {action}
    </div>
  )
}

const SkFollowed = ({ n = 4 }: { n?: number }) => (
  <div className="fl-g4" aria-hidden="true">
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className="fc sk-card">
        <span className="sk" style={{ width: 44, height: 44, borderRadius: 14 }} />
        <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 7 }}>
          <span className="sk" style={{ width: "70%", height: 13 }} />
          <span className="sk" style={{ width: "45%", height: 11 }} />
        </span>
        <span className="sk" style={{ width: 86, height: 30, borderRadius: 999 }} />
      </div>
    ))}
  </div>
)
const SkSuggest = () => (
  <div className="fl-g6" aria-hidden="true">
    {Array.from({ length: 6 }, (_, i) => (
      <div key={i} className="ct sk-card">
        <span className="sk" style={{ width: 46, height: 46, borderRadius: 14 }} />
        <span className="sk" style={{ width: "72%", height: 13, marginTop: 2 }} />
        <span className="sk" style={{ width: "50%", height: 10 }} />
        <span className="sk" style={{ width: "100%", height: 32, borderRadius: 10, marginTop: 2 }} />
      </div>
    ))}
  </div>
)

// A list the server pages: the first page when `key` (what is asked) changes, the next page on more(). A reply to
// an older ask is dropped. Items already on screen are never re-sliced on the client; a page is appended as it comes.
// Follows and unfollows made while a page is on its way are replayed on it, so a slower reply never undoes them.
type Paged<T> = { key: string | null; items: T[]; hasMore: boolean; total: number | null; failed: boolean }
function usePaged<T>(key: string, take: number, fetchPage: (skip: number, take: number) => Promise<Page<T>>, idOf: (t: T) => string) {
  const [st, setSt] = useState<Paged<T>>({ key: null, items: [], hasMore: false, total: null, failed: false })
  const [loadingMore, setLoadingMore] = useState(false)
  const seq = useRef(0)
  const local = useRef({ added: [] as T[], removed: new Set<string>() })
  const fetchRef = useRef(fetchPage)
  useEffect(() => {
    fetchRef.current = fetchPage
  })
  const load = useCallback(
    (k: string, skip: number) => {
      const n = ++seq.current
      if (!skip) local.current = { added: [], removed: new Set() }
      setLoadingMore(skip > 0)
      fetchRef
        .current(skip, take)
        .then((p) => {
          if (n !== seq.current) return
          const { added, removed } = local.current
          const page = p.items.filter((x) => !removed.has(idOf(x)))
          setSt((s) => {
            const base = skip && s.key === k ? [...s.items, ...page.filter((x) => !s.items.some((y) => idOf(y) === idOf(x)))] : [...added.filter((a) => !page.some((x) => idOf(x) === idOf(a))), ...page]
            return { key: k, items: base, hasMore: p.hasMore, total: p.total === undefined ? null : p.total + (skip ? 0 : added.filter((a) => !page.some((x) => idOf(x) === idOf(a))).length), failed: false }
          })
        })
        .catch(() => n === seq.current && setSt((s) => ({ ...s, key: k, failed: true, hasMore: skip > 0 && s.hasMore, items: skip ? s.items : [] })))
        .finally(() => n === seq.current && setLoadingMore(false))
    },
    [take, idOf],
  )
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the first page is syncing with the server
  useEffect(() => load(key, 0), [key, load])
  const count = (by: number) => (t: number | null) => (t === null ? null : Math.max(0, t + by))
  return {
    items: st.items,
    hasMore: st.hasMore,
    total: st.total,
    ready: st.key === key,
    failed: st.key === key && st.failed,
    loadingMore,
    // The next page starts after what is on screen: follows taken out of a list and added to it shift the server's
    // list the same way.
    more: () => load(key, st.items.length),
    retry: () => load(key, st.failed && st.items.length ? st.items.length : 0),
    // Put an item in at `at` (default: first), or swap it for the one with its id.
    put: (item: T, at = 0) => {
      const id = idOf(item)
      const l = local.current
      l.removed.delete(id)
      l.added = [item, ...l.added.filter((x) => idOf(x) !== id)]
      setSt((s) => {
        const i = s.items.findIndex((x) => idOf(x) === id)
        if (i >= 0) return { ...s, items: s.items.map((x, j) => (j === i ? item : x)) }
        return { ...s, items: [...s.items.slice(0, at), item, ...s.items.slice(at)], total: count(1)(s.total) }
      })
    },
    drop: (id: string) => {
      const l = local.current
      l.added = l.added.filter((x) => idOf(x) !== id)
      l.removed.add(id)
      setSt((s) => (s.items.some((x) => idOf(x) === id) ? { ...s, items: s.items.filter((x) => idOf(x) !== id), total: count(-1)(s.total) } : s))
    },
    indexOf: (id: string) => st.items.findIndex((x) => idOf(x) === id),
  }
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

const alertId = (a: JobAlert) => (a.kind === "COMPANY" ? `c:${(a.company ?? "").toLowerCase()}` : `t:${titleKey(a)}`)
const companyId = (c: CompanySuggestion) => `c:${c.name.toLowerCase()}`
const titleId = (t: TitleSuggestion) => `t:${titleKey(t)}`
const titleOnly = (text: string) => (text.split(/\s*(?:·|,|\s+in\s+|\s+-\s+)\s*/i)[0] ?? "").trim()
const MoreButton = ({ list, label }: { list: { hasMore: boolean; failed: boolean; loadingMore: boolean; items: unknown[]; more: () => void; retry: () => void }; label: string }) =>
  list.items.length > 0 && (list.hasMore || list.failed) ? (
    <button type="button" className="btn btn-s fl-more" onClick={list.failed ? list.retry : list.more} disabled={list.loadingMore} aria-busy={list.loadingMore || undefined}>
      {list.loadingMore ? <RotateCw size={15} className="spin" aria-hidden="true" /> : null}
      {list.failed ? "Couldn't load more. Try again" : label}
    </button>
  ) : null

function FollowingContent() {
  const params = useSearchParams()
  const { group, item } = useReveal()
  const [data, setData] = useState<InsightsOverview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  // Keys of follows and unfollows on their way to the server: a second press never sends a second request.
  const busy = useRef(new Set<string>())

  // What is typed: ?q= (companies) and ?t= (job titles) keep it; the server searches once typing pauses.
  const [q, setQ] = useState(() => params.get("q") ?? "")
  const [tq, setTq] = useState(() => params.get("t") ?? "")
  const term = useDebounced(q.trim(), 250)
  const tterm = useDebounced(tq.trim(), 300)
  const coRef = useRef<HTMLInputElement>(null)
  const tRef = useRef<HTMLInputElement>(null)

  // Every list is paged by the server (board 4b): followed companies 8 at a time, followed titles 6, suggestions 12.
  const coFollowed = usePaged(`co|${term.toLowerCase()}`, 8, (skip, take) => listAlerts("COMPANY", term, skip, take), alertId)
  const coSuggest = usePaged(term ? `s|${term.toLowerCase()}` : "sug", 12, (skip, take) => (term ? searchCompanies(term, skip, take) : getSuggestedCompanies(skip, take)), companyId)
  const tTitle = tterm.length >= 2 ? titleOnly(tterm) : ""
  const tFollowed = usePaged(`ti|${tTitle.toLowerCase()}`, 6, (skip, take) => listAlerts("FIELD", tTitle, skip, take), alertId)
  const tSuggest = usePaged(tterm.length >= 2 ? `t|${tterm.toLowerCase()}` : "tsug", 12, (skip, take) => getTitleSuggestions(tterm.length >= 2 ? tterm : "", skip, take).then((r) => ({ ...r, items: [...(r.typed ? [r.typed] : []), ...r.items] })), titleId)

  const refresh = useCallback(async () => {
    try {
      setData(await getInsights())
      setLoadError(null)
    } catch (e) {
      setLoadError(messageOf(e))
    }
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the header's counts come from the server once
    void refresh()
  }, [refresh])
  const retry = async () => {
    setRetrying(true)
    await refresh()
    coFollowed.retry()
    tFollowed.retry()
    setRetrying(false)
  }

  // The searches in the URL (replace, so Back leaves the page).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    for (const [k, v] of [["q", term], ["t", tterm]] as const) if (v) p.set(k, v)
      else p.delete(k)
    const next = p.toString()
    if (next !== window.location.search.replace(/^\?/, "")) window.history.replaceState(window.history.state, "", `${window.location.pathname}${next ? `?${next}` : ""}`)
  }, [term, tterm])

  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false)
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false)
    document.addEventListener("mousedown", close)
    document.addEventListener("keydown", esc)
    return () => (document.removeEventListener("mousedown", close), document.removeEventListener("keydown", esc))
  }, [menu])

  const plan = data ? data.plan[0]!.toUpperCase() + data.plan.slice(1).toLowerCase() : "Free"
  const used = data?.used ?? { company: 0, field: 0 }
  const coLimit = data?.limits.company ?? 5
  const tLimit = data?.limits.field ?? 5
  const coFull = used.company >= coLimit
  const tFull = used.field >= tLimit
  const cadence = data?.settings.cadence ?? "EVERY_3_DAYS"
  const bump = (kind: JobAlert["kind"], by: number) => setData((d) => d && { ...d, used: { ...d.used, [kind === "COMPANY" ? "company" : "field"]: Math.max(0, d.used[kind === "COMPANY" ? "company" : "field"] + by) } })

  // Follow: the card moves up at once; the server's answer (the follow with its jobs counted) swaps in, an error
  // puts the suggestion back where it was.
  async function follow<S>(kind: JobAlert["kind"], s: S, sId: string, temp: JobAlert, from: { put: (s: S, at?: number) => void; drop: (id: string) => void; indexOf: (id: string) => number }, to: typeof coFollowed, send: () => Promise<JobAlert>) {
    const key = `f:${sId}`
    if (busy.current.has(key)) return
    busy.current.add(key)
    setError(null)
    const at = from.indexOf(sId)
    from.drop(sId)
    to.put(temp)
    bump(kind, 1)
    try {
      to.put(await send())
    } catch (e) {
      to.drop(alertId(temp))
      from.put(s, Math.max(0, at))
      bump(kind, -1)
      setError(messageOf(e))
    } finally {
      busy.current.delete(key)
    }
  }
  const blank = { title: null, location: null, remote_only: false, company: null, paused: false, created_at: new Date().toISOString() }
  const followCompany = (c: CompanySuggestion) => {
    if (coFull) return
    void follow("COMPANY", c, companyId(c), { ...blank, id: `${TMP}${companyId(c)}`, kind: "COMPANY", company: c.name, logo: c.logo, domain: c.domain }, coSuggest, coFollowed, () => createAlert({ kind: "COMPANY", company: c.name }))
  }
  const followTitle = (t: TitleSuggestion) => {
    if (tFull) return
    void follow("FIELD", t, titleId(t), { ...blank, id: `${TMP}${titleId(t)}`, kind: "FIELD", title: t.title, location: t.location, remote_only: t.remote_only }, tSuggest, tFollowed, () => createAlert({ kind: "FIELD", title: t.title, location: t.location, remote_only: t.remote_only }))
  }
  // Unfollow: gone at once and offered again first among the suggestions (one press undoes it); an error puts it back.
  async function unfollow(a: JobAlert) {
    const key = `u:${a.id}`
    if (isTmp(a) || busy.current.has(key)) return
    busy.current.add(key)
    setError(null)
    const list = a.kind === "COMPANY" ? coFollowed : tFollowed
    const at = list.indexOf(alertId(a))
    list.drop(alertId(a))
    bump(a.kind, -1)
    try {
      await deleteAlert(a.id)
      if (a.kind === "COMPANY") {
        if (!term || (a.company ?? "").toLowerCase().includes(term.toLowerCase())) coSuggest.put({ name: a.company ?? "", key: (a.company ?? "").toLowerCase(), jobs: a.open ?? 0, logo: a.logo, domain: a.domain, basis: "hiring" })
      } else if (tterm.length < 2) tSuggest.put({ title: a.title ?? "", location: a.location, remote_only: a.remote_only, open: a.open ?? 0 })
    } catch (e) {
      list.put(a, Math.max(0, at))
      bump(a.kind, 1)
      setError(messageOf(e))
    } finally {
      busy.current.delete(key)
    }
  }
  const onUnfollow = (a: JobAlert) => void unfollow(a)

  const suggested = coSuggest.items
  const sugSub = term ? `Companies on Plato matching "${term}", most open roles first` : coSuggest.ready && suggested.length && suggested.every((c) => c.basis === "hiring") ? "Hiring the most on Plato right now. Add your titles in Profile for picks that fit you." : "Picked from your titles, level and locations"
  const noCompany = !!term && coSuggest.ready && !coSuggest.failed && coFollowed.ready && !coFollowed.items.length && !suggested.length

  const pickCadence = (c: Cadence) => {
    setMenu(false)
    const was = cadence
    if (c === was) return
    setData((d) => d && { ...d, settings: { ...d.settings, cadence: c } })
    saveAlertSettings({ cadence: c }).catch((e) => (setError(messageOf(e)), setData((d) => d && { ...d, settings: { ...d.settings, cadence: was } })))
  }

  const coHint = `${plan} follows up to ${coLimit} companies. Unfollow one to follow another.`
  const tHint = `${plan} follows up to ${tLimit} job titles. Unfollow one to follow another.`
  const anyFollow = used.company + used.field > 0

  return (
    <div className="pb pb-fol flex-1" data-tour-state={data ? (anyFollow ? "following.list" : "following.empty") : undefined}>
      <motion.main className="fl-main pb-pad" {...group}>
        <motion.div variants={item.variants} className="pb-head" data-tour="page-header">
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: "-.02em" }}>Following</h1>
            <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73" }}>Follow companies and Plato tells you the moment they post a job that fits you.</p>
          </div>
          <div ref={menuRef} style={{ position: "relative", flex: "none" }}>
            <button type="button" className="btn btn-s" data-ai="following.settings" aria-haspopup="menu" aria-expanded={menu} disabled={!data} onClick={() => setMenu((o) => !o)} style={{ height: 42 }}>
              <SlidersHorizontal size={17} strokeWidth={1.8} aria-hidden="true" />
              Alerts {cadenceWords(cadence)}
            </button>
            {menu && (
              <div className="menu" role="menu" aria-label="How often Plato sends your alerts">
                {CADENCES.map((c) => (
                  <button key={c.value} type="button" role="menuitemradio" aria-checked={c.value === cadence} data-ai={`insights.cadence.${c.value.toLowerCase()}`} className={`mi${c.value === cadence ? " on" : ""}`} onClick={() => pickCadence(c.value)}>
                    <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 1 }}>
                      {c.label}
                      <span style={{ fontSize: 12, fontWeight: 500, color: "#4A5B73" }}>{c.hint}</span>
                    </span>
                    {c.value === cadence && <Check size={15} strokeWidth={2.6} aria-hidden="true" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </motion.div>

        <AnimatePresence initial={false}>
          {error && data && (
            <motion.p key="err" role="alert" className="fl-alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <span style={{ flex: 1 }}>{error}</span>
              <button type="button" className="fl-x" aria-label="Dismiss" onClick={() => setError(null)}>
                <X size={16} aria-hidden="true" />
              </button>
            </motion.p>
          )}
        </AnimatePresence>

        {loadError && !data ? (
          <motion.div variants={item.variants} className="fl-err" role="alert">
            <span className="ni">
              <Building2 size={20} aria-hidden="true" />
            </span>
            <span style={{ flex: 1, minWidth: 200 }}>
              <strong>Your follows didn&apos;t load</strong>
              <span>{loadError}</span>
            </span>
            <button type="button" className="btn btn-s" onClick={() => void retry()} disabled={retrying} style={{ height: 40 }}>
              <RotateCw size={15} aria-hidden="true" className={retrying ? "spin" : undefined} />
              Try again
            </button>
          </motion.div>
        ) : (
          <>
            {/* Companies */}
            <motion.section variants={item.variants} aria-labelledby="fl-co" data-tour="following-companies" className="fl-sec">
              <SearchBox label="Search companies" placeholder="Search any company to follow, e.g. Vodafone" value={q} onChange={setQ} inputRef={coRef} dataAi="following.company-search" />
              <ListHead id="fl-co" title="Companies you follow" used={data ? used.company : null} limit={coLimit} plan={plan} add={data && !coFull && !q.trim() ? "Follow a company" : null} onAdd={() => coRef.current?.focus()} jobs={used.company > 0} />
              {coFollowed.items.length > 0 ? (
                <div className="fl-g4">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {coFollowed.items.map((c) => (
                      <GridItem key={alertId(c)}>
                        <FollowedCard a={c} icon={<Logo name={c.company ?? ""} logo={c.logo} domain={c.domain} size={44} />} name={c.company ?? ""} onUnfollow={onUnfollow} />
                      </GridItem>
                    ))}
                  </AnimatePresence>
                </div>
              ) : !coFollowed.ready || !data ? (
                <SkFollowed />
              ) : coFollowed.failed ? (
                <Note action={<button type="button" className="fbtn" onClick={coFollowed.retry}>Try again</button>}>The companies you follow didn&apos;t load.</Note>
              ) : (
                !term &&
                !used.company && (
                  <Note icon={<Building2 size={18} aria-hidden="true" />}>
                    <strong>You don&apos;t follow any company yet.</strong> Follow one below: its new jobs show up here, on Home and in the Following tab on Jobs, and Plato sends them in your alert {cadenceWords(cadence)}.
                  </Note>
                )
              )}
              <MoreButton list={coFollowed} label="Show more companies you follow" />
              {data && coFull && !term && <p className="fl-cap">{coHint}</p>}
              <SuggestHead sub={sugSub} />
              {!coSuggest.ready ? (
                <SkSuggest />
              ) : coSuggest.failed && !suggested.length ? (
                <Note action={<button type="button" className="fbtn" onClick={coSuggest.retry}>Try again</button>}>{term ? "Plato couldn't search companies just now." : "Suggestions didn't load."}</Note>
              ) : (
                suggested.length > 0 && (
                  <div className="fl-g6">
                    <AnimatePresence mode="popLayout" initial={false}>
                      {suggested.map((c) => (
                        <GridItem key={companyId(c)}>
                          <SuggestCard icon={<Logo name={c.name} logo={c.logo} domain={c.domain} />} name={c.name} sub={c.basis === "hiring" ? plural(c.jobs, "open role") : `${plural(c.jobs, "role")} for you`} full={coFull} fullHint={coHint} onFollow={() => followCompany(c)} />
                        </GridItem>
                      ))}
                    </AnimatePresence>
                  </div>
                )
              )}
              <MoreButton list={coSuggest} label="Show more companies" />
              {noCompany && <Note>No company called &quot;{term}&quot; yet. Plato will add it as soon as it finds its jobs.</Note>}
            </motion.section>

            {/* Job titles: the same pieces for a title and its place */}
            <motion.section variants={item.variants} aria-labelledby="fl-ti" data-tour="following-roles" className="fl-sec" style={{ marginTop: 12 }}>
              <SearchBox label="Search job titles" placeholder="Search any job title to follow, e.g. Product Designer in Cairo" value={tq} onChange={setTq} inputRef={tRef} dataAi="following.follow-role" />
              <ListHead id="fl-ti" title="Job titles you follow" used={data ? used.field : null} limit={tLimit} plan={plan} add={data && !tFull && !tq.trim() ? "Follow a job title" : null} onAdd={() => tRef.current?.focus()} jobs={false} />
              {tFollowed.items.length > 0 ? (
                // Two to a row: a title and its place need the room a company name does not (inferred; the board has none).
                <div className="fl-g2">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {tFollowed.items.map((t) => (
                      <GridItem key={alertId(t)}>
                        <FollowedCard a={t} icon={<RoleIcon size={44} />} name={t.title ?? ""} place={placeOf(t)} onUnfollow={onUnfollow} />
                      </GridItem>
                    ))}
                  </AnimatePresence>
                </div>
              ) : !tFollowed.ready || !data ? (
                <SkFollowed n={2} />
              ) : tFollowed.failed ? (
                <Note action={<button type="button" className="fbtn" onClick={tFollowed.retry}>Try again</button>}>The job titles you follow didn&apos;t load.</Note>
              ) : (
                !tTitle &&
                !used.field && (
                  <Note icon={<Briefcase size={18} aria-hidden="true" />}>
                    <strong>No job titles followed yet.</strong> Follow one and its new openings, at any company, join your alerts and the Following tab on Jobs.
                  </Note>
                )
              )}
              <MoreButton list={tFollowed} label="Show more job titles you follow" />
              {data && tFull && !tterm && <p className="fl-cap">{tHint}</p>}
              <SuggestHead sub={tterm.length >= 2 ? `Open titles matching "${tterm}"` : "Picked from your titles and locations"} />
              {!tSuggest.ready ? (
                <SkSuggest />
              ) : tSuggest.failed && !tSuggest.items.length ? (
                <Note action={<button type="button" className="fbtn" onClick={tSuggest.retry}>Try again</button>}>Job titles didn&apos;t load.</Note>
              ) : tSuggest.items.length > 0 ? (
                <div className="fl-g6">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {tSuggest.items.map((t) => (
                      <GridItem key={titleId(t)}>
                        <SuggestCard icon={<RoleIcon />} name={t.title} sub={`${placeOf(t)} · ${t.open} open`} full={tFull} fullHint={tHint} onFollow={() => followTitle(t)} wrap />
                      </GridItem>
                    ))}
                  </AnimatePresence>
                </div>
              ) : (
                <Note>{tterm.length >= 2 ? `You already follow "${tterm}".` : "Type a job title above, with a place if you like, to follow it."}</Note>
              )}
              <MoreButton list={tSuggest} label="Show more job titles" />
            </motion.section>
          </>
        )}
      </motion.main>
    </div>
  )
}

export default function FollowingPage() {
  return (
    <Suspense>
      <FollowingContent />
    </Suspense>
  )
}
