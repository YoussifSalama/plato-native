"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { motion, useReducedMotion, type Variants } from "motion/react"
import { ArrowRight, Bookmark, BookmarkCheck, Building2, CircleHelp, Minus, Pencil, Plus, Search, Send } from "lucide-react"
import { BoardMark, CompanyTile } from "@/components/board-ui"
import { CountUp } from "@/components/count-up"
import { applicationHref } from "@/lib/jobs/application-status"
import type { HomeData, HomeEventKind, HomeMatch } from "@/lib/home/api"
import { ageTag, agoShort, postedLong, whereLabel, whyLine } from "../jobs/components/job-text"

// The pieces of Home (design board 2a). Motion: sections and cards fade and rise in once, 220ms ease-out,
// staggered; rings, bars and numbers fill from zero. With reduced motion everything is simply there.

const EASE = [0.22, 1, 0.36, 1] as const
export const list: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.06 } } }
export const rise: Variants = { hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE } } }
const still: Variants = { hidden: { opacity: 1 }, show: { opacity: 1 } }

// motion props for a staggered group and its items; reduced motion = no movement at all.
export function useReveal() {
  const reduce = !!useReducedMotion()
  return { group: { variants: reduce ? still : list, initial: "hidden", animate: "show" } as const, item: { variants: reduce ? still : rise } as const, reduce }
}

const C = 94.2 // ring circumference at r = 15
function Ring({ value, size = 44, track = "#E8F1FC", stroke = 3.5, label }: { value: number; size?: number; track?: string; stroke?: number; label?: string }) {
  const reduce = useReducedMotion()
  const dash = `${((Math.max(0, Math.min(100, value)) / 100) * C).toFixed(1)} ${C}`
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} style={{ position: "absolute", inset: 0 }}>
      <circle cx="18" cy="18" r="15" fill="none" stroke={track} strokeWidth={stroke} />
      {value > 0 && (
        <motion.circle cx="18" cy="18" r="15" fill="none" stroke="#0A57B8" strokeWidth={stroke} strokeLinecap="round" transform="rotate(-90 18 18)" initial={reduce ? false : { strokeDasharray: `0 ${C}` }} animate={{ strokeDasharray: dash }} transition={{ duration: 0.7, ease: EASE, delay: 0.1 }} />
      )}
    </svg>
  )
}

// ───────────── Greeting ─────────────

function greetingWord(h: number) {
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// SPEC §9, Home: the greeting says what Plato did lately, in plain words, third person on the page.
export function summaryLine(d: HomeData) {
  const parts: string[] = []
  const { activity: a, waiting } = d
  if (a.sent) parts.push(`Since yesterday Plato applied to ${plural(a.sent, "job")}`)
  if (a.applying_now) {
    const more = a.in_line ? `, with ${a.in_line} more in line` : ""
    parts.push(`${parts.length ? "and it's" : "Plato is"} applying to ${a.applying_now.company} right now${more}`)
  } else if (a.in_line) parts.push(`${parts.length ? "and" : "Plato has"} ${plural(a.in_line, "job")} in line`)
  let line = parts.length ? `${parts.join(" ")}.` : ""
  if (waiting.total) line += `${line ? " " : ""}${waiting.total === 1 ? "One application needs" : `${waiting.total} applications need`} something from you.`
  if (line) return line
  if (!d.matches.total && !d.applications.total) return "Start a search and Plato ranks every open job against your profile."
  if (d.stats.new_matches.value) return `Plato found ${plural(d.stats.new_matches.value, "new match", "new matches")} for you this week. Here's where things stand.`
  return "Plato kept your job hunt moving. Here's where things stand."
}

const noop = () => () => {}
export function Greeting({ name, children, kpis }: { name: string; children: ReactNode; kpis: ReactNode }) {
  // Time words come from the browser's clock, after mount, so the server render never disagrees.
  const now = useSyncExternalStore(noop, () => true, () => false) ? new Date() : null
  const date = now ? `${now.toLocaleDateString("en-GB", { weekday: "long" })}, ${now.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}` : " "
  return (
    <section data-tour="page-header" className="hm-head">
      <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 380px", minWidth: 0 }}>
        <span className="eyebrow" suppressHydrationWarning>
          {date}
        </span>
        <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.1, fontWeight: 800, letterSpacing: "-.025em" }}>
          {now ? greetingWord(now.getHours()) : "Hello"}
          {name && `, ${name}`}
        </h1>
        <div style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: "#33445C", maxWidth: 560, minHeight: 22 }}>{children}</div>
      </div>
      {kpis}
    </section>
  )
}

// ───────────── Stat tiles ─────────────

export function Kpis({ d, onGoal }: { d: HomeData; onGoal: (target: number) => Promise<void> }) {
  const { item } = useReveal()
  const n = d.stats.interviews.value
  return (
    <motion.div data-tour="home-kpis" className="hm-kpis" variants={list} initial="hidden" animate="show">
      <motion.div variants={item.variants}>
        <Link href="/jobs" data-ai="home.matches" className="stat" title={`Matches Plato found in the last ${d.stats.new_matches.days} days`}>
          <span className="sv">
            <CountUp value={d.stats.new_matches.value} />
          </span>
          <span className="sl">New this week</span>
        </Link>
      </motion.div>
      <motion.div variants={item.variants}>
        <Link href="/applications" data-ai="home.applied" className="stat" title={`Applications sent in the last ${d.stats.sent.days} days`}>
          <span className="sv">
            <CountUp value={d.stats.sent.value} />
          </span>
          <span className="sl">Sent this week</span>
        </Link>
      </motion.div>
      <motion.div variants={item.variants}>
        <Link href="/applications" data-ai="home.interviews" className={`stat${n > 0 ? " hi" : ""}`} title={`Interviews you marked in the last ${d.stats.interviews.days} days`}>
          <span className="sv">
            <CountUp value={n} />
          </span>
          <span className="sl">
            {n === 1 ? "Interview" : "Interviews"} · {d.stats.interviews.days}d
          </span>
        </Link>
      </motion.div>
      <motion.div variants={item.variants}>
        <GoalTile target={d.goal.target} done={d.goal.done} onSave={onGoal} />
      </motion.div>
    </motion.div>
  )
}

// "This week's goal": applications sent in the last 7 days against the seeker's own target, editable in place.
const PRESETS = [5, 10, 15, 20, 30]
function GoalTile({ target, done, onSave }: { target: number; done: number; onSave: (target: number) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(target)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", close)
    document.addEventListener("keydown", close)
    return () => {
      document.removeEventListener("pointerdown", close)
      document.removeEventListener("keydown", close)
    }
  }, [open])
  const save = async () => {
    setBusy(true)
    setErr(false)
    try {
      await onSave(value)
      setOpen(false)
    } catch {
      setErr(true)
    } finally {
      setBusy(false)
    }
  }
  const pct = target ? Math.min(done, target) / target : 0
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        type="button"
        className="stat goal"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`This week's goal: ${done} of ${target} applications sent. Change goal`}
        onClick={() => {
          setValue(target)
          setOpen((o) => !o)
        }}
      >
        <span style={{ position: "relative", width: 44, height: 44, flex: "none" }}>
          <Ring value={pct * 100} track="#E1E8F0" stroke={4} />
        </span>
        <span style={{ display: "flex", flexDirection: "column", gap: 2, textAlign: "left" }}>
          <span style={{ fontSize: 15, fontWeight: 800 }}>
            <CountUp value={done} /> / {target}
          </span>
          <span className="sl">This week&apos;s goal</span>
        </span>
        <Pencil className="pen" aria-hidden="true" />
      </button>
      {open && (
        <div role="dialog" aria-label="Weekly goal" className="hm-pop">
          <span style={{ fontSize: 14, fontWeight: 800 }}>Applications per week</span>
          <span style={{ fontSize: 13, color: "#4A5B73", lineHeight: 1.4 }}>Counts what Plato sends for you in the last 7 days.</span>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button type="button" className="iconbtn" style={{ width: 36, height: 36 }} aria-label="One less" disabled={value <= 1} onClick={() => setValue((v) => Math.max(1, v - 1))}>
              <Minus size={16} aria-hidden="true" />
            </button>
            <output aria-live="polite" style={{ minWidth: 40, textAlign: "center", fontSize: 22, fontWeight: 800 }}>
              {value}
            </output>
            <button type="button" className="iconbtn" style={{ width: 36, height: 36 }} aria-label="One more" disabled={value >= 100} onClick={() => setValue((v) => Math.min(100, v + 1))}>
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {PRESETS.map((p) => (
              <button key={p} type="button" className={`chip${p === value ? " on" : ""}`} aria-pressed={p === value} onClick={() => setValue(p)}>
                {p}
              </button>
            ))}
          </div>
          {err && (
            <span role="alert" style={{ fontSize: 13, color: "#B42318" }}>
              Couldn&apos;t save. Try again.
            </span>
          )}
          <button type="button" className="btn btn-p" style={{ height: 38 }} disabled={busy || value === target} onClick={save}>
            {busy ? "Saving…" : "Save goal"}
          </button>
        </div>
      )}
    </div>
  )
}

// ───────────── Waiting for you (amber: it waits on the seeker) ─────────────

function waitingText(w: HomeData["waiting"]["items"][number]) {
  const c = <strong>{w.job.company}</strong>
  if (w.reason === "questions" && w.question_count) {
    const more = w.question_count > w.questions.length ? ` and ${w.question_count - w.questions.length} more` : ""
    return (
      <>
        {c} asks {w.question_count === 1 ? "one question" : `${w.question_count} questions`}: {w.questions.join(", ")}
        {more}
      </>
    )
  }
  if (w.reason === "verify_submission") return <>Did your application to {c} go through? Plato can&apos;t tell</>
  if (w.reason === "human_check" || w.reason === "captcha") return <>{c} asks for a human check</>
  if (w.reason === "tokens") return <>{c} is waiting for Plato tokens</>
  if (w.reason === "ready") return <>{c} is ready for you to submit</>
  return <>{c} needs something from you</>
}
const waitingAction = (reason: string) => (reason === "questions" || reason === "profile" || reason === "resume" ? "Answer" : reason === "verify_submission" ? "Check" : "Open")

export function Waiting({ w }: { w: HomeData["waiting"] }) {
  const { group, item } = useReveal()
  return (
    <motion.section aria-labelledby="hm-wait" className="hm-wait" {...item}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <h2 id="hm-wait" style={{ margin: 0, fontSize: 15, fontWeight: 800, display: "flex", alignItems: "center", gap: 8 }}>
          <CircleHelp size={18} aria-hidden="true" style={{ color: "#B45309" }} />
          Waiting for you
          <span className="wcount">{w.total}</span>
        </h2>
        {w.total > w.items.length && (
          <Link href="/applications" className="lk">
            See all {w.total}
          </Link>
        )}
      </div>
      <motion.ul {...group} style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
        {w.items.map((x) => (
          <motion.li key={x.application_id} variants={item.variants} className="wrow">
            <CompanyTile name={x.job.company} logo={x.job.company_logo} domain={x.job.company_domain} style={{ width: 34, height: 34 }} markStyle={{ fontSize: 12 }} />
            <span style={{ flex: "1 1 240px", minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
              <span style={{ fontSize: 14.5, color: "#0B1B33" }}>{waitingText(x)}</span>
              <span style={{ fontSize: 12.5, color: "#4A5B73" }}>
                {x.job.title} · {ageTag(x.at)} ago
              </span>
            </span>
            <Link href={applicationHref(x.application_id)} className="btn btn-p wbtn" aria-label={`${waitingAction(x.reason)}: ${x.job.company}, ${x.job.title}`}>
              {waitingAction(x.reason)}
            </Link>
          </motion.li>
        ))}
      </motion.ul>
    </motion.section>
  )
}

// ───────────── Top matches ─────────────

// The board's card chip: "Riyadh · Hybrid", "Cairo · On-site", "Remote" (the city, not "Cairo, Cairo, Egypt").
function placeLabel(job: HomeMatch["job"]) {
  const w = whereLabel(job)
  if (w === "Remote" || w.endsWith("Hybrid")) return w
  const city = w.split(",")[0]?.trim()
  const onsite = job.remote_type === "ONSITE" || /on-?site/i.test(job.work_arrangement ?? "")
  return city ? (onsite ? `${city} · On-site` : city) : onsite ? "On-site" : ""
}

// Plato's take: the fit score's own reasons first ("9 of 12 skills · Your level"), else the re-rank's reason, else the shared skills.
const takeLine = (m: HomeMatch) => (m.match_reasons?.length ? m.match_reasons.slice(0, 2).join(" · ") : m.ai_reason || whyLine(m))

export function MatchCard({ m, onApply, onSave }: { m: HomeMatch; onApply: () => void; onSave: () => void }) {
  const pct = Math.max(0, Math.min(100, m.match_percent))
  const elig = m.job.eligibility
  const warn = elig && (elig.status === "restricted" || elig.status === "relocation") && elig.note ? elig.note : null
  const where = placeLabel(m.job)
  return (
    <article className="mcard" aria-label={`${m.job.title} at ${m.job.company}, ${pct}% match`}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <CompanyTile name={m.job.company} logo={m.job.company_logo} domain={m.job.company_domain} style={{ width: 42, height: 42, borderRadius: 12 }} />
        <span style={{ position: "relative", width: 44, height: 44, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          <Ring value={pct} />
          <span style={{ position: "relative", fontSize: pct >= 100 ? 11 : 12.5, letterSpacing: "-.03em", fontWeight: 800, color: "#0A57B8" }}>{pct}%</span>
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <h3 className="mt">{m.job.title}</h3>
        <span style={{ fontSize: 13.5, color: "#4A5B73" }}>{m.job.company}</span>
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 3 }}>
          {where && <span className="tag">{where}</span>}
          {m.job.posted_at && <span className="tag">{postedLong(m.job.posted_at)}</span>}
        </span>
      </div>
      <p style={{ margin: 0, display: "flex", gap: 8, fontSize: 13, lineHeight: 1.45, color: warn ? "#B45309" : "#33445C" }}>
        <BoardMark size={20} radius={6} style={{ marginTop: 1 }} />
        <span>{warn ?? takeLine(m)}</span>
      </p>
      <div style={{ display: "flex", gap: 8, marginTop: "auto" }}>
        <button type="button" data-ai={`home.apply:${m.job_id}`} className="btn btn-p" onClick={onApply} style={{ flex: 1, height: 38 }} aria-label={`Apply to ${m.job.title} at ${m.job.company}`}>
          Apply
        </button>
        <button type="button" className="iconbtn" style={{ width: 38, height: 38 }} aria-label={m.saved ? `Saved: ${m.job.title}` : `Save ${m.job.title}`} aria-pressed={m.saved} onClick={onSave}>
          {m.saved ? <BookmarkCheck size={18} aria-hidden="true" /> : <Bookmark size={18} aria-hidden="true" />}
        </button>
      </div>
    </article>
  )
}

// No matches yet: what Plato does next, in the light-blue Plato card, with the way to start.
export function NoMatches() {
  return (
    <div className="plato hm-empty">
      <BoardMark size={30} radius={9} />
      <div style={{ flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 4 }}>
        <span className="plabel">PLATO</span>
        <span style={{ fontSize: 15, fontWeight: 800 }}>Your top matches show up here</span>
        <span style={{ fontSize: 13.5, lineHeight: 1.5, color: "#33445C" }}>Tell Plato the role you want. It ranks every open job against your profile and keeps the best three here.</span>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link href="/jobs/new" data-ai="home.first-search" className="btn btn-p" style={{ height: 40 }}>
          <Search size={16} aria-hidden="true" />
          Start a search
        </Link>
        <Link href="/jobs" className="btn btn-s" style={{ height: 40 }}>
          Open Jobs
        </Link>
      </div>
    </div>
  )
}

// ───────────── Your applications ─────────────

function eventText(kind: HomeEventKind, company: string) {
  const c = <strong>{company}</strong>
  switch (kind) {
    case "offer":
      return <>{c} made you an offer</>
    case "interview":
      return <>{c} invited you to interview</>
    case "viewed":
      return <>{c} viewed your application</>
    case "rejected":
      return <>{c} passed on your application</>
    case "sent":
      return <>Applied to {c}</>
    case "applying":
      return <>Plato is applying to {c}</>
    case "queued":
      return <>{c} is in line</>
    case "needs_you":
      return <>{c} needs something from you</>
    case "skipped":
      return <>{c} was skipped</>
    default:
      return <>{c} didn&apos;t go through</>
  }
}

export function Applications({ a }: { a: HomeData["applications"] }) {
  const { group, item, reduce } = useReveal()
  const f = a.funnel
  const seg = (n: number, bg: string, i: number) =>
    n > 0 && <motion.span key={bg} style={{ flex: n, height: 8, borderRadius: 4, background: bg, transformOrigin: "left" }} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.45, ease: EASE, delay: 0.15 + i * 0.08 }} />
  return (
    <section data-tour="home-recent" className="card hm-card" aria-labelledby="hm-apps">
      <div className="hm-cardhead">
        <h2 id="hm-apps">Your applications</h2>
        <Link href="/applications" className="lk">
          Open
        </Link>
      </div>
      <div aria-hidden="true" style={{ display: "flex", gap: 4 }}>
        {f.sent ? [seg(f.sent, "#C9DCF5", 0), seg(f.viewed, "#6FA3E0", 1), seg(f.interview, "#0A57B8", 2)] : <span style={{ flex: 1, height: 8, borderRadius: 4, background: "#EEF2F7" }} />}
      </div>
      <div style={{ display: "flex", gap: 18, rowGap: 4, flexWrap: "wrap", fontSize: 13.5, color: "#33445C", fontWeight: 600 }}>
        <span>
          <strong style={{ color: "#0B1B33", fontSize: 15 }}>{f.sent}</strong> sent
        </span>
        <span>
          <strong style={{ color: "#0B1B33", fontSize: 15 }}>{f.viewed}</strong> viewed
        </span>
        <span>
          <strong style={{ color: "#0A57B8", fontSize: 15 }}>{f.interview}</strong> {f.interview === 1 ? "interview" : "interviews"}
        </span>
        <span style={{ marginLeft: "auto", fontSize: 12.5, color: "#4A5B73", fontWeight: 600 }}>Last {f.days} days</span>
      </div>
      {a.recent.length ? (
        <motion.ul {...group} className="hm-list">
          {a.recent.map((e) => (
            <motion.li key={e.application_id} variants={item.variants}>
              <Link href={applicationHref(e.application_id)} className="li">
                <CompanyTile name={e.job.company} logo={e.job.company_logo} domain={e.job.company_domain} style={{ width: 34, height: 34 }} markStyle={{ fontSize: 12 }} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 14.5, color: "#0B1B33" }}>
                  {e.kind === "needs_you" && <span className="adot" aria-hidden="true" />}
                  {eventText(e.kind, e.job.company)}
                </span>
                <time className="when" dateTime={e.at} title={new Date(e.at).toLocaleString()}>
                  {ageTag(e.at)}
                </time>
              </Link>
            </motion.li>
          ))}
        </motion.ul>
      ) : (
        <div className="hm-none">
          <Send size={18} aria-hidden="true" />
          <span>Nothing sent yet. Pick jobs you like and Plato applies for you.</span>
          <Link href="/jobs" className="lk">
            Find jobs
          </Link>
        </div>
      )}
    </section>
  )
}

// ───────────── Companies you follow are hiring ─────────────

export function Following({ f }: { f: HomeData["following"] }) {
  const { group, item } = useReveal()
  return (
    <section data-tour="home-following" className="card hm-card" aria-labelledby="hm-fol">
      <div className="hm-cardhead">
        <h2 id="hm-fol">Companies you follow are hiring</h2>
        <Link href="/following" className="lk" aria-label="All companies you follow">
          All
        </Link>
      </div>
      {f.items.length ? (
        <motion.ul {...group} className="hm-list">
          {f.items.map((j) => {
            const where = j.remote_type === "REMOTE" ? "Remote" : whereLabel(j).split(" · ")[0]?.split(",")[0]
            return (
              <motion.li key={j.job_id} variants={item.variants}>
                <Link href={`/jobs?tab=following&company=${encodeURIComponent(j.company)}`} className="li">
                  <CompanyTile name={j.company} logo={j.company_logo} domain={j.company_domain} style={{ width: 34, height: 34 }} markStyle={{ fontSize: 11 }} />
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span className="lt">{j.title}</span>
                    <span style={{ fontSize: 13, color: "#4A5B73" }}>{[j.company, where, j.posted_at ? agoShort(j.posted_at) : ""].filter(Boolean).join(" · ")}</span>
                  </span>
                  {j.match_percent !== null && <span className="match">{j.match_percent}%</span>}
                </Link>
              </motion.li>
            )
          })}
        </motion.ul>
      ) : (
        <div className="hm-none">
          <Building2 size={18} aria-hidden="true" />
          <span>{f.companies ? `No open roles right now at the ${f.companies === 1 ? "company" : `${f.companies} companies`} you follow. Plato checks every day.` : "Follow companies and Plato tells you when they post a job that fits."}</span>
          <Link href="/following" className="lk">
            {f.companies ? "Follow more" : "Find companies"}
          </Link>
        </div>
      )}
    </section>
  )
}

// ───────────── Loading and error ─────────────

export function HomeSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading your Home" style={{ display: "contents" }}>
      <div className="hm-grid3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="mcard sk-card" aria-hidden="true">
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="sk" style={{ width: 42, height: 42, borderRadius: 12 }} />
              <span className="sk" style={{ width: 44, height: 44, borderRadius: "50%" }} />
            </div>
            <span className="sk" style={{ width: "80%", height: 16 }} />
            <span className="sk" style={{ width: "45%", height: 13 }} />
            <span style={{ display: "flex", gap: 6 }}>
              <span className="sk" style={{ width: 90, height: 24, borderRadius: 7 }} />
              <span className="sk" style={{ width: 70, height: 24, borderRadius: 7 }} />
            </span>
            <span className="sk" style={{ width: "95%", height: 13 }} />
            <span className="sk" style={{ width: "100%", height: 38, marginTop: "auto", borderRadius: 12 }} />
          </div>
        ))}
      </div>
      <div className="hm-grid2">
        {[0, 1].map((i) => (
          <div key={i} className="card hm-card" aria-hidden="true">
            <span className="sk" style={{ width: "50%", height: 18 }} />
            <span className="sk" style={{ width: "100%", height: 8 }} />
            {[0, 1, 2].map((r) => (
              <span key={r} style={{ display: "flex", gap: 12, alignItems: "center", padding: "7px 0" }}>
                <span className="sk" style={{ width: 34, height: 34, borderRadius: 12 }} />
                <span className="sk" style={{ flex: 1, height: 14 }} />
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function KpiSkeleton() {
  return (
    <div className="hm-kpis" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="stat" style={{ height: 66 }}>
          <span className="sk" style={{ width: 34, height: 20 }} />
          <span className="sk" style={{ width: 80, height: 11, marginTop: 6 }} />
        </span>
      ))}
    </div>
  )
}

export function HomeError({ onRetry, busy }: { onRetry: () => void; busy: boolean }) {
  return (
    <div role="alert" className="card hm-error">
      <span style={{ fontSize: 15, fontWeight: 800 }}>Couldn&apos;t load your Home</span>
      <span style={{ fontSize: 14, color: "#4A5B73" }}>Check your connection, then try again. Nothing was lost.</span>
      <button type="button" className="btn btn-s" style={{ height: 40, alignSelf: "flex-start" }} onClick={onRetry} disabled={busy}>
        {busy ? "Trying…" : "Try again"}
      </button>
    </div>
  )
}

export function SeeAll({ total }: { total: number }) {
  return (
    <Link href="/jobs" data-ai="home.all-jobs" className="lk see">
      See all{total ? ` ${total}` : ""}
      <ArrowRight size={16} aria-hidden="true" />
    </Link>
  )
}

