"use client"

import { useEffect, useRef, useState } from "react"
import { AlertTriangle, Check, ChevronDown, ExternalLink, Minus, X } from "lucide-react"
import { CompanyTile } from "@/components/board-ui"
import { getFitWhy, type FitDetail, type FitWhy, type JobMatch } from "@/lib/jobs/api"

// "Why this match": opens from a job's %. Each part of the score (fit-score.ts, same weights) with a one-line
// verdict; a click opens its proof (skills you have / likely have / lack, years asked vs yours, ...).
// Parts under 70% start open: that is where the % was lost.
const PARTS: [key: string, label: string, weight: number][] = [
  ["skills", "Skills", 35],
  ["title", "Role", 35],
  ["experience", "Experience", 15],
  ["place", "Place & work rights", 10],
  ["salary", "Salary", 5],
  ["education", "Education & language", 5],
  ["meaning", "Overall fit", 5],
]
const WEAK = 70

const levelOf = (p: number) => (p >= 80 ? "Excellent match" : p >= 70 ? "Strong match" : p >= 50 ? "Fair match" : "Low match")
const toneOf = (v: number) => (v >= WEAK ? "good" : v >= 45 ? "mid" : "low")

function verdict(key: string, v: number, d?: FitDetail): string {
  if (key === "skills" && d?.have) {
    const n = d.have.length + (d.likely?.length ?? 0) + (d.missing?.length ?? 0)
    return `${d.have.length} of ${n} on your CV${d.missing?.length ? ` · ${d.missing.length} missing` : ""}`
  }
  return d?.lines[0] ?? (v >= WEAK ? "Fits you" : "Weaker point")
}

export function FitDrawer({ match, onClose, onApply }: { match: JobMatch | null; onClose: () => void; onApply: (jobId: string) => void }) {
  const panel = useRef<HTMLElement>(null)
  const [why, setWhy] = useState<FitWhy | null>(null)
  const [state, setState] = useState<"loading" | "ok" | "off">("loading")
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const jobId = match?.job.id

  useEffect(() => {
    if (!jobId) return
    panel.current?.focus()
    let alive = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new job starts loading its proof
    setState("loading")
    setWhy(null)
    getFitWhy(jobId)
      .then((w) => {
        if (!alive) return
        setWhy(w)
        setState("ok")
        setOpen(Object.fromEntries(Object.entries(w.parts).map(([k, v]) => [k, v < WEAK])))
      })
      .catch(() => alive && setState("off"))
    return () => {
      alive = false
    }
  }, [jobId])
  if (!match) return null

  const pct = match.match_percent
  // The stored parts while the proof loads, or when it can't (an older server).
  const parts: Record<string, number> = why?.parts ?? match.fit_parts ?? {}
  const shown = PARTS.filter(([k]) => typeof parts[k] === "number")
  const missing = PARTS.filter(([k]) => typeof parts[k] !== "number")
  const w = shown.reduce((n, [, , wt]) => n + wt, 0)
  const found = match.found_rank === 2 ? `Found through your skills${match.found_skills?.length ? `: ${match.found_skills.slice(0, 4).join(", ")}` : ""}` : match.found_rank === 1 ? "Found as a role close to the one you searched" : "Found by the role you searched"
  const view = match.job.url || match.job.apply_url
  const closed = !!match.job.expired_at
  const flip = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }))

  return (
    <>
      <div className="fd-back" onClick={onClose} aria-hidden />
      <aside ref={panel} tabIndex={-1} className="fd" role="dialog" aria-modal="true" aria-labelledby="fd-title" onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <header className="fd-head">
          <span style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <CompanyTile name={match.job.company} logo={match.job.org_logo || match.job.company_logo} domain={match.job.org_domain || match.job.company_domain} style={{ background: "#fff" }} />
            <span style={{ minWidth: 0 }}>
              <h2 id="fd-title">Why this match</h2>
              <p>
                {match.job.title} · {match.job.company}
              </p>
            </span>
          </span>
          <button type="button" className="jc-x" onClick={onClose} aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </header>

        <div className="fd-body" aria-busy={state === "loading"}>
          <section className="fd-score">
            <span className="fd-pct">{pct}%</span>
            <span>
              <strong>{levelOf(pct)}</strong>
              <span>{found}</span>
            </span>
          </section>

          {why && why.limits.length > 0 && (
            <section className="fd-limit">
              <AlertTriangle size={16} aria-hidden />
              <span>
                <strong>What held it down</strong>
                {why.limits.map((l) => (
                  <span key={l}>{l}</span>
                ))}
              </span>
            </section>
          )}

          {shown.length > 0 && (
            <section className="fd-sec">
              <h3>Each part of the score</h3>
              <ul className="fd-parts">
                {shown.map(([k, label, wt]) => {
                  const v = parts[k]
                  const d = why?.details[k]
                  const can = !!d && (d.lines.length > 0 || !!d.have?.length || !!d.missing?.length || !!d.likely?.length)
                  const isOpen = can && !!open[k]
                  return (
                    <li key={k} className={`fd-part ${toneOf(v)}${isOpen ? " open" : ""}`}>
                      <button type="button" className="fd-part-head" onClick={() => can && flip(k)} aria-expanded={can ? isOpen : undefined} aria-controls={`fd-${k}`} disabled={!can}>
                        <span className="fd-row">
                          <span>
                            {label} <small>· {Math.round((wt / w) * 100)}% of the score</small>
                          </span>
                          <strong>{v}%</strong>
                        </span>
                        <span className="fd-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v}>
                          <span style={{ width: `${Math.max(2, v)}%` }} />
                        </span>
                        <span className="fd-verdict">
                          <span>{state === "loading" ? "Checking…" : verdict(k, v, d)}</span>
                          {can && <ChevronDown size={16} aria-hidden className="fd-chev" />}
                        </span>
                      </button>
                      {isOpen && d && (
                        <div id={`fd-${k}`} className="fd-proof">
                          {d.lines.map((l) => (
                            <p key={l}>{l}</p>
                          ))}
                          {k === "skills" && (
                            <div className="fd-skills">
                              {d.have?.map((s) => (
                                <span key={`h-${s}`} className="fd-sk have" title="On your CV">
                                  <Check size={12} aria-hidden />
                                  {s}
                                </span>
                              ))}
                              {d.likely?.map((s) => (
                                <span key={`l-${s}`} className="fd-sk likely" title="Usual in your work, not on your CV: counts half">
                                  <Minus size={12} aria-hidden />
                                  {s}
                                </span>
                              ))}
                              {d.missing?.map((s) => (
                                <span key={`m-${s}`} className="fd-sk miss" title="Not on your CV">
                                  <X size={12} aria-hidden />
                                  {s}
                                </span>
                              ))}
                            </div>
                          )}
                          {k === "skills" && (d.likely?.length || d.missing?.length) ? (
                            <p className="fd-key">
                              <Check size={11} aria-hidden /> on your CV · <Minus size={11} aria-hidden /> usual in your work, counts half · <X size={11} aria-hidden /> missing
                            </p>
                          ) : null}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
              {missing.length > 0 && <p className="fd-note">Not counted, no data on the job or your profile: {missing.map(([, l]) => l.toLowerCase()).join(", ")}. Their share goes to the other parts.</p>}
              {state === "off" && <p className="fd-note">The details couldn&apos;t load. Close and open this again.</p>}
            </section>
          )}

          {!shown.length && state !== "loading" && <p className="fd-note">Plato hasn&apos;t scored this job in detail yet. Its % comes from how close its text is to your CV.</p>}
        </div>

        <footer className="fd-foot">
          {view && (
            <a href={view} target="_blank" rel="noopener noreferrer" className="btn btn-s" style={{ height: 42, padding: "0 16px" }}>
              View job
              <ExternalLink size={14} aria-hidden />
            </a>
          )}
          {!closed && (
            <button type="button" className="btn btn-p" onClick={() => onApply(match.job.id)} style={{ height: 42, padding: "0 20px" }}>
              Apply
            </button>
          )}
        </footer>
      </aside>
    </>
  )
}
