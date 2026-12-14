"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { companyMark, Ico, ICONS, JobsIco } from "@/components/board-ui"
import { CADENCES, createAlert, deleteAlert, getInsights, getSuggestedCompanies, getTitleSuggestions, saveAlertSettings, searchCompanies, type Cadence, type CompanySuggestion, type InsightsOverview, type JobAlert, type TitleSuggestion } from "@/lib/insights/api"

// Board 4b "Following: companies and roles" (Plato: new job-seeker flow). Companies you follow with their new jobs,
// a search over every company in the job index, and suggestions; the job titles section below is the same pieces
// for a title and its place. Every follow is a job alert, sent together on the alert cadence.
const SUGGEST = 12
// Suggestions are read a few pages ahead, so a follow (which moves a card up into "Companies you follow") leaves
// the grid full, as on the board.
const AHEAD = 36
const messageOf = (e: unknown) => {
  const data = (e as { response?: { data?: { message?: unknown } } })?.response?.data
  return typeof data?.message === "string" ? data.message : "Something went wrong. Try again in a moment."
}
// The board's tile colours for a company with no logo, picked by name so a company keeps its colour.
const COLORS = ["#0A57B8", "#0F7A45", "#7A3FC4", "#C2410C", "#0E7490", "#B42318", "#1D4ED8", "#047857", "#9D174D", "#4338CA"]
const colorOf = (name: string) => COLORS[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length]!
const SLIDERS = ["M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"]
const CHECK = "M20 6 9 17l-5-5"
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const placeOf = (t: { location: string | null; remote_only: boolean }) => (t.remote_only ? "Remote" : t.location || "Any place")
const titleKey = (t: { title: string | null; location: string | null; remote_only: boolean }) => `${(t.title ?? "").trim().toLowerCase()}|${t.remote_only ? "remote" : (t.location ?? "").trim().toLowerCase()}`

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
    <span className="ic" style={{ width: size, height: size, background: colorOf(name) }}>
      {companyMark(name)}
    </span>
  )
}

function RoleIcon({ size = 46 }: { size?: number }) {
  return (
    <span className="ic role" style={{ width: size, height: size }} aria-hidden="true">
      <JobsIco size={Math.round(size * 0.46)} />
    </span>
  )
}

function SearchBox({ label, placeholder, value, onChange, inputRef, ai }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; inputRef: React.RefObject<HTMLInputElement | null>; ai: string }) {
  return (
    <label style={{ flex: "none", display: "flex", alignItems: "center", gap: 10, height: 46, padding: "0 16px", borderRadius: 14, background: "#fff", border: "1px solid #D5DFEA", color: "#4A5B73" }}>
      <Ico d={ICONS.search} size={19} />
      <span className="sr">{label}</span>
      <input ref={inputRef} data-ai={ai} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} style={{ flex: 1, minWidth: 0, border: 0, outline: "none", background: "transparent", font: "500 15px var(--pb-sans)", color: "#0B1B33" }} />
    </label>
  )
}

// "Companies you follow · 3 of 5 on Free · + Follow a company"
function ListHead({ title, used, limit, plan, add, onAdd }: { title: string; used: number; limit: number; plan: string; add: string | null; onAdd: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
      <span style={{ fontSize: 16, fontWeight: 800 }}>{title}</span>
      <span style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <span style={{ fontSize: 13, color: "#4A5B73" }}>
          {used} of {limit} on {plan}
        </span>
        {add && (
          <button type="button" className="fbtn" onClick={onAdd}>
            + {add}
          </button>
        )}
      </span>
    </div>
  )
}

function SuggestHead({ sub }: { sub: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 4 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 16, fontWeight: 800 }}>Suggested for you</span>
        <span style={{ fontSize: 13, color: "#4A5B73" }}>{sub}</span>
      </div>
    </div>
  )
}

// A followed company or title: its tile, name, the new-jobs link, and "✓ Following" (tap to unfollow).
// The Jobs page's Following tab for this one follow, from where its "N new" starts: it lists exactly those N.
const followLink = (a: JobAlert) => `/jobs?tab=following&alert=${a.id}${a.new_since ? `&since=${encodeURIComponent(a.new_since)}` : ""}`

function FollowedCard({ icon, name, line, href, onUnfollow }: { icon: ReactNode; name: string; line: string; href: string | null; onUnfollow: () => void }) {
  return (
    <div className="fc">
      {icon}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
        <span title={name} style={{ fontSize: 14.5, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {name}
        </span>
        {href ? (
          <Link href={href} style={{ fontSize: 12.5, fontWeight: 700, color: "#0F7A45", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {line} →
          </Link>
        ) : (
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "#4A5B73", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{line}</span>
        )}
      </div>
      <button type="button" className="pill" aria-label={`Unfollow ${name}`} onClick={onUnfollow}>
        <Ico d={CHECK} size={13} style={{ strokeWidth: 3 }} />
        Following
      </button>
    </div>
  )
}

// A suggestion: tile, name, why ("12 roles for you"), and "+ Follow". At the plan's limit the button does nothing,
// as on the board; its tooltip says why.
// `wrap`: a job title may take two lines (titles run longer than company names).
function SuggestCard({ icon, name, sub, full, fullHint, onFollow, wrap = false }: { icon: ReactNode; name: string; sub: string; full: boolean; fullHint: string; onFollow: () => void; wrap?: boolean }) {
  return (
    <div className="ct" style={{ minHeight: 132 }}>
      {icon}
      <span style={{ display: "flex", flexDirection: "column", gap: 2, width: "100%", minWidth: 0 }}>
        <span title={name} style={wrap ? { fontSize: 14, fontWeight: 800, lineHeight: 1.3, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" } : { fontSize: 14, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {name}
        </span>
        <span style={{ fontSize: 12, color: "#4A5B73", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</span>
      </span>
      <button type="button" className="fb" aria-pressed="false" aria-disabled={full || undefined} title={full ? fullHint : undefined} onClick={() => !full && onFollow()}>
        + Follow
      </button>
    </div>
  )
}

const Note = ({ children }: { children: ReactNode }) => <p style={{ margin: 0, fontSize: 14, color: "#4A5B73" }}>{children}</p>
const grid = (cols: number, cls: string) => ({ className: cls, style: { display: "grid", gridTemplateColumns: `repeat(${cols},minmax(0,1fr))`, gap: 12 } })

export default function FollowingPage() {
  const [data, setData] = useState<InsightsOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  // Companies: suggestions page by page; typing searches every company in the job index.
  const [q, setQ] = useState("")
  const [suggested, setSuggested] = useState<CompanySuggestion[] | null>(null)
  const [sugMore, setSugMore] = useState(true)
  const [shown, setShown] = useState(SUGGEST)
  const [found, setFound] = useState<{ q: string; items: CompanySuggestion[]; more: boolean } | null>(null)
  const coRef = useRef<HTMLInputElement>(null)

  // Job titles: suggestions from the seeker's titles and places; typing = that title and place plus similar ones.
  const [tq, setTq] = useState("")
  const [titleSug, setTitleSug] = useState<TitleSuggestion[] | null>(null)
  const [titleFound, setTitleFound] = useState<{ q: string; typed: TitleSuggestion | null; items: TitleSuggestion[] } | null>(null)
  const tRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(() => getInsights().then(setData).catch((e) => setError(messageOf(e))), [])
  const loadSuggested = useCallback(() => {
    getSuggestedCompanies(0, AHEAD)
      .then((xs) => (setSuggested(xs), setSugMore(xs.length >= AHEAD)))
      .catch(() => setSuggested([]))
  }, [])
  const loadTitles = useCallback(() => {
    getTitleSuggestions("")
      .then((r) => setTitleSug(r.items))
      .catch(() => setTitleSug([]))
  }, [])
  useEffect(() => {
    void refresh()
    loadSuggested()
    loadTitles()
  }, [refresh, loadSuggested, loadTitles])

  const term = q.trim()
  useEffect(() => {
    if (!term) return
    const t = setTimeout(() => {
      searchCompanies(term, 0, AHEAD)
        .then((items) => setFound({ q: term, items, more: items.length >= AHEAD }))
        .catch(() => setFound({ q: term, items: [], more: false }))
    }, 200)
    return () => clearTimeout(t)
  }, [term])
  const tterm = tq.trim()
  useEffect(() => {
    if (tterm.length < 2) return
    const t = setTimeout(() => {
      getTitleSuggestions(tterm)
        .then((r) => setTitleFound({ q: tterm, ...r }))
        .catch(() => setTitleFound({ q: tterm, typed: null, items: [] }))
    }, 250)
    return () => clearTimeout(t)
  }, [tterm])

  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false)
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false)
    document.addEventListener("mousedown", close)
    document.addEventListener("keydown", esc)
    return () => (document.removeEventListener("mousedown", close), document.removeEventListener("keydown", esc))
  }, [menu])

  async function run(fn: () => Promise<unknown>, after?: () => void) {
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      await refresh()
      after?.()
    }
  }

  const alerts = data?.alerts ?? []
  const companies = alerts.filter((a) => a.kind === "COMPANY")
  const titles = alerts.filter((a) => a.kind === "FIELD")
  const plan = data ? data.plan[0]!.toUpperCase() + data.plan.slice(1).toLowerCase() : "Free"
  const coLimit = data?.limits.company ?? 5
  const tLimit = data?.limits.field ?? 5
  const coFull = companies.length >= coLimit
  const tFull = titles.length >= tLimit
  const followedKeys = new Set(companies.map((c) => (c.company ?? "").toLowerCase()))
  const followedTitles = new Set(titles.map(titleKey))

  // Companies: the followed ones filtered by what is typed (as on the board); the grid below = search results.
  const shownFollowed = companies.filter((c) => !term || (c.company ?? "").toLowerCase().includes(term.toLowerCase()))
  const results = term ? (found?.q === term ? found.items : null) : suggested
  const allSug = (results ?? []).filter((c) => !followedKeys.has(c.name.toLowerCase()))
  const sugList = allSug.slice(0, shown)
  const noCompany = !!term && found?.q === term && !shownFollowed.length && !sugList.length
  const canMore = allSug.length > shown || (term ? !!found?.more : sugMore)

  const followCompany = (c: CompanySuggestion) => {
    setSuggested((xs) => xs && xs.filter((x) => x.key !== c.key))
    void run(() => createAlert({ kind: "COMPANY", company: c.name }))
  }
  const unfollow = (a: JobAlert) => {
    setData((d) => d && { ...d, alerts: d.alerts.filter((x) => x.id !== a.id), used: { ...d.used, [a.kind === "FIELD" ? "field" : "company"]: d.used[a.kind === "FIELD" ? "field" : "company"] - 1 } })
    void run(() => deleteAlert(a.id), a.kind === "COMPANY" ? loadSuggested : loadTitles)
  }
  // Show 12 more; read the next pages when what is held runs short.
  const moreCompanies = () => {
    setShown((n) => n + SUGGEST)
    if (allSug.length >= shown + 2 * SUGGEST) return
    if (term)
      searchCompanies(term, found?.items.length ?? 0, AHEAD)
        .then((items) => setFound((f) => (!f || f.q !== term ? f : { ...f, items: [...f.items, ...items.filter((i) => !f.items.some((x) => x.key === i.key))], more: items.length >= AHEAD })))
        .catch(() => undefined)
    else if (sugMore)
      getSuggestedCompanies(suggested?.length ?? 0, AHEAD)
        .then((xs) => (setSuggested((s) => [...(s ?? []), ...xs.filter((x) => !s?.some((y) => y.key === x.key))]), setSugMore(xs.length >= AHEAD)))
        .catch(() => undefined)
  }
  const typeCompany = (v: string) => {
    setQ(v)
    setShown(SUGGEST)
  }

  // Titles: the typed title and place first, then similar open titles; nothing typed = the seeker's own titles.
  const tTitle = (tterm.split(/\s*(?:·|,|\s+in\s+|\s+-\s+)\s*/i)[0] ?? "").toLowerCase()
  const shownTitles = titles.filter((t) => !tTitle || (t.title ?? "").toLowerCase().includes(tTitle))
  const tResults: TitleSuggestion[] | null = tterm.length >= 2 ? (titleFound?.q === tterm ? [...(titleFound.typed ? [titleFound.typed] : []), ...titleFound.items] : null) : titleSug
  const tList = (tResults ?? []).filter((t) => !followedTitles.has(titleKey(t)))
  const followTitle = (t: TitleSuggestion) => {
    setTitleSug((xs) => xs && xs.filter((x) => titleKey(x) !== titleKey(t)))
    void run(() => createAlert({ kind: "FIELD", title: t.title, location: t.location, remote_only: t.remote_only }), () => tterm && setTq(""))
  }

  const cadence = data?.settings.cadence ?? "EVERY_3_DAYS"
  const cadenceLabel = (c: Cadence) => (c === "DAILY" ? "Alerts daily" : c === "WEEKLY" ? "Alerts weekly" : "Alerts every 3 days")
  const pickCadence = (c: Cadence) => {
    setMenu(false)
    setData((d) => d && { ...d, settings: { ...d.settings, cadence: c } })
    saveAlertSettings({ cadence: c }).catch((e) => (setError(messageOf(e)), void refresh()))
  }

  return (
    <div className="pb pb-fol flex-1" data-tour-state={data ? (alerts.length ? "following.list" : "following.empty") : undefined}>
      <main className="pb-pad" style={{ padding: "18px 32px 22px", display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        <div className="pb-head" data-tour="page-header" style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 20 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: "-.02em" }}>Following</h1>
            <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73" }}>Follow companies and Plato tells you the moment they post a job that fits you.</p>
          </div>
          <div ref={menuRef} style={{ position: "relative", flex: "none" }}>
            <button type="button" className="btn btn-s" data-ai="following.settings" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((o) => !o)} style={{ height: 42 }}>
              <svg className="ico" style={{ width: 17, height: 17 }} aria-hidden="true" viewBox="0 0 24 24">
                <path d={SLIDERS[0]} />
                <circle cx="16" cy="6" r="2" />
                <circle cx="10" cy="12" r="2" />
                <circle cx="18" cy="18" r="2" />
              </svg>
              {cadenceLabel(cadence)}
            </button>
            {menu && (
              <div className="menu" role="menu" aria-label="How often Plato sends your alerts">
                {CADENCES.map((c) => (
                  <button key={c.value} type="button" role="menuitemradio" aria-checked={c.value === cadence} className={`mi${c.value === cadence ? " on" : ""}`} onClick={() => pickCadence(c.value)}>
                    <span style={{ flex: 1 }}>{c.label}</span>
                    {c.value === cadence && <Ico d={CHECK} size={15} style={{ strokeWidth: 2.6 }} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {error && (
          <p role="alert" style={{ margin: 0, padding: "12px 18px", borderRadius: 14, background: "#fff", border: "1px solid #E1E8F0", fontSize: 14, color: "#B42318", display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ flex: 1 }}>{error}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setError(null)} style={{ border: 0, background: "none", cursor: "pointer", color: "#4A5B73", fontSize: 18 }}>
              ×
            </button>
          </p>
        )}

        {/* Companies */}
        <section aria-label="Companies" data-tour="following-companies" style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
          <SearchBox label="Search companies" placeholder="Search any company to follow, e.g. Vodafone" value={q} onChange={typeCompany} inputRef={coRef} ai="following.company-search" />
          <ListHead title="Companies you follow" used={companies.length} limit={coLimit} plan={plan} add={!coFull && !term ? "Follow a company" : null} onAdd={() => coRef.current?.focus()} />
          {shownFollowed.length > 0 && (
            <div {...grid(4, "pb-g4")}>
              {shownFollowed.map((c) => {
                const n = c.new_count ?? 0
                const name = c.company ?? ""
                return <FollowedCard key={c.id} icon={<Logo name={name} logo={c.logo} domain={c.domain} size={44} />} name={name} line={n ? plural(n, "new job") : "No new jobs"} href={n ? followLink(c) : null} onUnfollow={() => unfollow(c)} />
              })}
            </div>
          )}
          <SuggestHead sub="Picked from your titles, level and locations" />
          {results === null ? (
            <div {...grid(6, "pb-g6")}>
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="ct" style={{ minHeight: 132, background: "#F7FAFD" }} aria-hidden="true" />
              ))}
            </div>
          ) : (
            sugList.length > 0 && (
              <div {...grid(6, "pb-g6")}>
                {sugList.map((c) => (
                  <SuggestCard key={c.key} icon={<Logo name={c.name} logo={c.logo} domain={c.domain} />} name={c.name} sub={c.basis === "hiring" ? `${plural(c.jobs, "open role")}` : `${plural(c.jobs, "role")} for you`} full={coFull} fullHint={`${plan} follows up to ${coLimit} companies. Unfollow one to follow another.`} onFollow={() => followCompany(c)} />
                ))}
              </div>
            )
          )}
          {canMore && sugList.length > 0 && (
            <button type="button" className="btn btn-s" onClick={moreCompanies} style={{ alignSelf: "center", height: 40, fontSize: 13.5 }}>
              Show more companies
            </button>
          )}
          {noCompany && <Note>No company called &quot;{term}&quot; yet. Plato will add it as soon as it finds its jobs.</Note>}
        </section>

        {/* Job titles: the same pieces for a title and its place */}
        <section aria-label="Job titles" data-tour="following-roles" style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0, marginTop: 12 }}>
          <SearchBox label="Search job titles" placeholder="Search any job title to follow, e.g. Product Designer in Cairo" value={tq} onChange={setTq} inputRef={tRef} ai="following.follow-role" />
          <ListHead title="Job titles you follow" used={titles.length} limit={tLimit} plan={plan} add={!tFull && !tterm ? "Follow a job title" : null} onAdd={() => tRef.current?.focus()} />
          {shownTitles.length > 0 && (
            // Two to a row: a title and its place need the room a company name does not (inferred; the board has none).
            <div {...grid(2, "pb-g4")}>
              {shownTitles.map((t) => {
                const n = t.new_count ?? 0
                const name = t.title ?? ""
                return <FollowedCard key={t.id} icon={<RoleIcon size={44} />} name={name} line={`${placeOf(t)} · ${n} new this week`} href={n ? followLink(t) : null} onUnfollow={() => unfollow(t)} />
              })}
            </div>
          )}
          <SuggestHead sub="Picked from your titles and locations" />
          {tResults === null ? (
            <div {...grid(6, "pb-g6")}>
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="ct" style={{ minHeight: 132, background: "#F7FAFD" }} aria-hidden="true" />
              ))}
            </div>
          ) : tList.length > 0 ? (
            <div {...grid(6, "pb-g6")}>
              {tList.map((t) => (
                <SuggestCard key={titleKey(t)} icon={<RoleIcon />} name={t.title} sub={`${placeOf(t)} · ${t.open} open`} full={tFull} fullHint={`${plan} follows up to ${tLimit} job titles. Unfollow one to follow another.`} onFollow={() => followTitle(t)} wrap />
              ))}
            </div>
          ) : (
            <Note>{tterm.length >= 2 ? `You already follow "${tterm}".` : "Type a job title above, with a place if you like, to follow it."}</Note>
          )}
        </section>
      </main>
    </div>
  )
}
