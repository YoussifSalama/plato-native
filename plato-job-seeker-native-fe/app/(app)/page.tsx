"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BoardMark, CompanyTile, Ico, ICONS } from "@/components/board-ui"
import { getMe } from "@/lib/auth/api"
import { getProfile } from "@/lib/documents/api"
import { getDigests, getInsights, type Digest } from "@/lib/insights/api"
import { getDiscoveryStats, getMatches, listApplications, setSaved, type DiscoveryStats, type JobApplication, type JobMatch } from "@/lib/jobs/api"
import { ApplyChoose } from "./jobs/components/apply-choose"
import { ageTag, agoShort, postedLong, whereLabel, whyLine, withinDays } from "./jobs/components/job-text"

// Board 2a, Home: the greeting and the week in four numbers, the top 3 matches, your applications,
// and companies you follow that are hiring.
const WEEK_GOAL = 10

function greeting() {
  const h = new Date().getHours()
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"
}
const firstName = (full?: string) => {
  const f = full?.trim().split(/\s+/)[0]
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : ""
}
const today = () => {
  const d = new Date()
  return `${d.toLocaleDateString("en-GB", { weekday: "long" })}, ${d.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`
}
// One line per application, the way the board reads ("Mozn invited you to interview").
function event(a: JobApplication) {
  const c = <strong>{a.job.company}</strong>
  switch (a.status) {
    case "SUBMITTED":
      return a.outcome === "INTERVIEW" ? <>{c} invited you to interview</> : a.outcome === "OFFER" ? <>{c} made you an offer</> : a.outcome === "VIEWED" ? <>{c} viewed your application</> : <>Applied to {c}</>
    case "IN_PROGRESS":
    case "EXTENSION_ACTIVE":
      return <>Plato is applying to {c}</>
    case "QUEUED":
      return <>{c} is in line</>
    case "NEEDS_INPUT":
    case "NEEDS_USER_VERIFICATION":
      return <>{c} needs something from you</>
    default:
      return <>{c} didn&apos;t go through</>
  }
}

export default function Home() {
  const router = useRouter()
  const [name, setName] = useState("")
  const [stats, setStats] = useState<DiscoveryStats | null>(null)
  const [apps, setApps] = useState<JobApplication[] | null>(null)
  const [top, setTop] = useState<JobMatch[] | null>(null)
  const [topTotal, setTopTotal] = useState<number | null>(null)
  const [followed, setFollowed] = useState<string[] | null>(null)
  const [digest, setDigest] = useState<Digest | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [apply, setApply] = useState<string[] | null>(null)

  useEffect(() => {
    // Signed out goes to /login from the app shell; a new account finishes onboarding first.
    getMe()
      .then((me) => (me.onboarding_completed === false ? router.replace("/onboarding") : setName(firstName(me.full_name))))
      .catch(() => {})
    Promise.all([getDiscoveryStats(), listApplications()])
      .then(([s, a]) => {
        setStats(s)
        setApps(a)
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load your dashboard"))
    // Same list the Jobs page opens on: by default only jobs that take applicants from the seeker's country.
    getProfile()
      .then((p) => p.location?.country ?? undefined)
      .catch(() => undefined)
      .then((acceptsCountry) => getMatches({ tab: "discover", sort: "best", take: 3, ...(acceptsCountry && { acceptsCountry }) }))
      .then((r) => {
        setTop(r.items)
        setTopTotal(r.total)
      })
      .catch(() => setTop([]))
    getInsights()
      .then((i) => setFollowed(i.alerts.filter((a) => a.kind === "COMPANY" && a.company).map((a) => (a.company as string).toLowerCase())))
      .catch(() => setFollowed([]))
    getDigests(1)
      .then((d) => setDigest(d[0] ?? null))
      .catch(() => setDigest(null))
  }, [router])

  const toggleSave = (m: JobMatch) => {
    setTop((cur) => cur?.map((x) => (x.id === m.id ? { ...x, saved: !x.saved } : x)) ?? cur)
    setSaved(m.job.id, !m.saved).catch(() => setTop((cur) => cur?.map((x) => (x.id === m.id ? { ...x, saved: m.saved } : x)) ?? cur))
  }

  const sent = apps?.filter((a) => a.status === "SUBMITTED") ?? []
  const sentWeek = sent.filter((a) => withinDays(a.submitted_at ?? a.updated_at, 7)).length
  // Marked by the seeker on a sent application ("Did you hear back?"); Plato can't read replies.
  const interviews = apps?.filter((a) => a.outcome === "INTERVIEW" || a.outcome === "OFFER").length ?? 0
  const viewed = apps?.filter((a) => a.outcome === "VIEWED" || a.outcome === "INTERVIEW" || a.outcome === "OFFER").length ?? 0
  const recent = [...(apps ?? [])].sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at)).slice(0, 3)
  // As on Following: open roles in the latest digest at companies you follow.
  const hiring = (digest?.jobs.filter((j) => !j.closed && followed?.includes(j.company.toLowerCase())) ?? []).slice(0, 3)
  const goal = Math.min(sentWeek, WEEK_GOAL) / WEEK_GOAL
  const summary = !stats || stats.shortlisted || sent.length ? "While you were away, Plato kept your job hunt moving. Here's where things stand." : "Start a search and Plato will rank every posting against your profile."

  return (
    <div className="pb pb-home flex-1" data-tour-state={top?.length === 0 && apps?.length === 0 ? "home.new" : "home.active"}>
      <main className="pb-pad" style={{ padding: "16px 32px", display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        {error && (
          <p role="alert" style={{ margin: 0, padding: "12px 18px", borderRadius: 14, background: "#fff", border: "1px solid #E1E8F0", fontSize: 14, color: "#B42318" }}>
            {error}
          </p>
        )}
        <section data-tour="page-header" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 28, flexWrap: "wrap", padding: "14px 24px", borderRadius: 20, background: "#fff", border: "1px solid #E1E8F0", boxShadow: "0 1px 2px rgba(11,27,51,.04)" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 380px", minWidth: 0 }}>
            <span className="eyebrow">{today()}</span>
            <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.1, fontWeight: 800, letterSpacing: "-.025em" }}>
              {greeting()}
              {name && `, ${name}`}
            </h1>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: "#33445C", maxWidth: 560 }}>{summary}</p>
          </div>
          <div data-tour="home-kpis" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <div className="stat">
              <span className="sv">{stats ? (stats.newThisWeek ?? stats.shortlisted) : "–"}</span>
              <span className="sl">New matches</span>
            </div>
            <div className="stat">
              <span className="sv">{apps ? sent.length : "–"}</span>
              <span className="sl">Applications sent</span>
            </div>
            <div className="stat" style={{ background: "#EAF2FD", borderColor: "#C9DCF5" }}>
              <span className="sv" style={{ color: "#0A57B8" }}>
                {apps ? interviews : "–"}
              </span>
              <span className="sl" style={{ color: "#0A3F86" }}>
                {interviews === 1 ? "Interview" : "Interviews"}
              </span>
            </div>
            <div className="stat" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <svg width="44" height="44" viewBox="0 0 36 36" role="img" aria-label={`${sentWeek} of ${WEEK_GOAL} applications this week`}>
                <circle cx="18" cy="18" r="15" fill="none" stroke="#E1E8F0" strokeWidth="4" />
                {goal > 0 && <circle cx="18" cy="18" r="15" fill="none" stroke="#0A57B8" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(goal * 94.2).toFixed(1)} 94.2`} transform="rotate(-90 18 18)" />}
              </svg>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 15, fontWeight: 800 }}>
                  {sentWeek} / {WEEK_GOAL}
                </span>
                <span className="sl">This week&apos;s goal</span>
              </div>
            </div>
          </div>
        </section>

        <div style={{ display: "flex", gap: 24, alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
            <section data-tour="home-top-matches" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <h2 style={{ margin: 0, fontSize: 19, fontWeight: 800, letterSpacing: "-.01em" }}>Top matches for you</h2>
                <Link href="/jobs" data-ai="home.all-jobs" style={{ fontSize: 14.5, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 6 }}>
                  See all{topTotal ? ` ${topTotal}` : ""}
                  <Ico d={ICONS.arrow} size={16} />
                </Link>
              </div>
              <div className="pb-grid3" style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 16 }}>
                {top === null &&
                  [0, 1, 2].map((i) => <article key={i} className="mcard" aria-hidden="true" style={{ minHeight: 236 }} />)}
                {top?.length === 0 && (
                  <article className="mcard" style={{ gridColumn: "1 / -1" }}>
                    <p style={{ margin: 0, fontSize: 14, color: "#33445C" }}>No matches yet. Start a search and Plato ranks every job for you.</p>
                    <Link href="/jobs/new" data-ai="home.first-search" className="btn btn-p" style={{ alignSelf: "flex-start", height: 38 }}>
                      New search
                    </Link>
                  </article>
                )}
                {top?.map((m) => {
                  const pct = Math.max(0, Math.min(100, m.match_percent))
                  return (
                    <article key={m.id} className="mcard">
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <CompanyTile name={m.job.company} logo={m.job.org_logo || m.job.company_logo} domain={m.job.org_domain || m.job.company_domain} style={{ width: 42, height: 42, borderRadius: 12 }} />
                        <span style={{ position: "relative", width: 44, height: 44, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                          <svg width="44" height="44" viewBox="0 0 36 36" aria-hidden="true" style={{ position: "absolute", inset: 0 }}>
                            <circle cx="18" cy="18" r="15" fill="none" stroke="#E8F1FC" strokeWidth="3.5" />
                            <circle cx="18" cy="18" r="15" fill="none" stroke="#0A57B8" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${((pct / 100) * 94.2).toFixed(1)} 94.2`} transform="rotate(-90 18 18)" />
                          </svg>
                          <span style={{ fontSize: 12.5, fontWeight: 800, color: "#0A57B8" }}>{pct}%</span>
                        </span>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        <h3 style={{ margin: 0, fontSize: 15.5, lineHeight: 1.3, fontWeight: 800 }}>{m.job.title}</h3>
                        <span style={{ fontSize: 13.5, color: "#4A5B73" }}>{m.job.company}</span>
                        <span style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 3 }}>
                          {whereLabel(m.job) && <span className="tag">{whereLabel(m.job)}</span>}
                          {m.job.posted_at && <span className="tag">{postedLong(m.job.posted_at)}</span>}
                        </span>
                      </div>
                      <p style={{ margin: 0, display: "flex", gap: 8, fontSize: 13, lineHeight: 1.45, color: "#33445C" }}>
                        <BoardMark size={20} radius={6} style={{ marginTop: 1 }} />
                        {m.job.eligibility && m.job.eligibility.status !== "open" && m.job.eligibility.note ? m.job.eligibility.note : whyLine(m)}
                      </p>
                      <div style={{ display: "flex", gap: 8, marginTop: "auto" }}>
                        <button type="button" className="btn btn-p" onClick={() => setApply([m.job.id])} style={{ flex: 1, height: 38 }}>
                          Apply
                        </button>
                        <button type="button" className="iconbtn" style={{ width: 38, height: 38 }} aria-label={m.saved ? "Saved job" : "Save job"} aria-pressed={m.saved} onClick={() => toggleSave(m)}>
                          <Ico d={ICONS.bookmarkHome} size={18} />
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            </section>

            <div className="pb-grid2" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 16 }}>
              <section data-tour="home-recent" className="card" style={{ padding: "14px 20px", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Your applications</h2>
                  <Link href="/applications" style={{ fontSize: 14, fontWeight: 700 }}>
                    Open
                  </Link>
                </div>
                <div aria-hidden="true" style={{ display: "flex", gap: 4 }}>
                  <span style={{ flex: sent.length || 1, height: 8, borderRadius: 4, background: "#C9DCF5" }} />
                  {viewed > 0 && <span style={{ flex: viewed, height: 8, borderRadius: 4, background: "#6FA3E0" }} />}
                  {interviews > 0 && <span style={{ flex: interviews, height: 8, borderRadius: 4, background: "#0A57B8" }} />}
                </div>
                <div style={{ display: "flex", gap: 18, fontSize: 13.5, color: "#33445C", fontWeight: 600 }}>
                  <span>
                    <strong style={{ color: "#0B1B33", fontSize: 15 }}>{sent.length}</strong> sent
                  </span>
                  <span>
                    <strong style={{ color: "#0B1B33", fontSize: 15 }}>{viewed}</strong> viewed
                  </span>
                  <span>
                    <strong style={{ color: "#0A57B8", fontSize: 15 }}>{interviews}</strong> {interviews === 1 ? "interview" : "interviews"}
                  </span>
                </div>
                <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" }}>
                  {apps?.length === 0 && <li className="li" style={{ fontSize: 14, color: "#4A5B73" }}>Nothing sent yet. Pick jobs and Plato applies for you.</li>}
                  {recent.map((a) => (
                    <li key={a.id} className="li">
                      <CompanyTile name={a.job.company} logo={a.job.company_logo} domain={a.job.company_domain} style={{ width: 34, height: 34 }} markStyle={{ fontSize: 12 }} />
                      <Link href={`/applications/${a.id}`} style={{ flex: 1, fontSize: 14.5, color: "#0B1B33" }}>
                        {event(a)}
                      </Link>
                      <span className="when">{ageTag(a.updated_at)}</span>
                    </li>
                  ))}
                </ul>
              </section>
              <section data-tour="home-following" className="card" style={{ padding: "14px 20px", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Companies you follow are hiring</h2>
                  <Link href="/following" style={{ fontSize: 14, fontWeight: 700 }}>
                    All
                  </Link>
                </div>
                <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" }}>
                  {followed !== null && !hiring.length && (
                    <li className="li" style={{ borderTop: 0, paddingTop: 0, fontSize: 14, color: "#4A5B73" }}>
                      {followed.length ? "No new roles from the companies you follow yet." : "Follow companies and Plato tells you when they post a job that fits."}
                    </li>
                  )}
                  {hiring.map((j, i) => (
                    <li key={j.id} className="li" style={i === 0 ? { borderTop: 0, paddingTop: 0 } : undefined}>
                      <CompanyTile name={j.company} logo={j.company_logo} domain={j.company_domain} style={{ width: 34, height: 34 }} markStyle={{ fontSize: 11 }} />
                      <a href={j.url} target="_blank" rel="noreferrer" style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2, color: "#0B1B33" }}>
                        <span style={{ fontSize: 14.5, fontWeight: 700 }}>{j.title}</span>
                        <span style={{ fontSize: 13, color: "#4A5B73" }}>{[j.company, j.remote ? "Remote" : j.location?.split(",")[0], j.posted_at ? agoShort(j.posted_at) : ""].filter(Boolean).join(" · ")}</span>
                      </a>
                      {typeof j.match_percent === "number" && <span className="match">{j.match_percent}%</span>}
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        </div>
      </main>
      <ApplyChoose jobIds={apply} onClose={() => setApply(null)} onStarted={() => (setApply(null), setTop((cur) => cur?.filter((m) => !apply?.includes(m.job.id)) ?? cur))} />
    </div>
  )
}
