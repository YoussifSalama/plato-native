"use client"

import { useEffect, useRef } from "react"
import { ExternalLink, X } from "lucide-react"
import { CompanyTile } from "@/components/board-ui"
import type { JobMatch } from "@/lib/jobs/api"

// "Why this match": opens from a job's % on the Jobs page. Shows the parts the server scored (fit-score.ts,
// same weights), how the search found the job, and the server's own reason lines.
const PARTS: [key: string, label: string, weight: number, hint: string][] = [
  ["skills", "Skills", 35, "Your skills the job asks for"],
  ["title", "Role", 35, "How close the job's role is to your work"],
  ["experience", "Experience level", 15, "Your years and level against what the job wants"],
  ["place", "Place & work rights", 10, "Where the job is and whether you can work there"],
  ["salary", "Salary", 5, "The job's pay against what you want"],
  ["education", "Education & language", 5, "Your degree and languages against the job's"],
  ["meaning", "Overall fit", 5, "How well your CV reads against the whole posting"],
]

const levelOf = (p: number) => (p >= 80 ? "Excellent match" : p >= 70 ? "Strong match" : p >= 50 ? "Fair match" : "Low match")
const toneOf = (v: number) => (v >= 70 ? "#0A57B8" : v >= 45 ? "#5B8FD6" : "#C3D0DF")

export function FitDrawer({ match, onClose, onApply }: { match: JobMatch | null; onClose: () => void; onApply: (jobId: string) => void }) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (match) panel.current?.focus()
  }, [match])
  if (!match) return null

  const pct = match.match_percent
  const parts = match.fit_parts ?? {}
  const shown = PARTS.filter(([k]) => typeof parts[k] === "number")
  const missing = PARTS.filter(([k]) => typeof parts[k] !== "number")
  // The parts with data share the weight of the ones without (fit-score.ts); a limit (near role, a language the
  // job needs) can then hold the % below what the parts add up to.
  const w = shown.reduce((n, [, , wt]) => n + wt, 0)
  const sum = w ? Math.round(shown.reduce((n, [k, , wt]) => n + wt * (parts[k] as number), 0) / w) : null
  const capped = sum !== null && sum - pct >= 4
  const found = match.found_rank === 2 ? `Found through your skills${match.found_skills?.length ? `: ${match.found_skills.slice(0, 4).join(", ")}` : ""}` : match.found_rank === 1 ? "Found as a role close to the one you searched" : "Found by the role you searched"
  const reasons = match.match_reasons?.filter(Boolean) ?? []
  const view = match.job.url || match.job.apply_url
  const closed = !!match.job.expired_at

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

        <div className="fd-body">
          <section className="fd-score">
            <span className="fd-pct">{pct}%</span>
            <span>
              <strong>{levelOf(pct)}</strong>
              <span>{found}</span>
            </span>
          </section>

          {shown.length > 0 && (
            <section className="fd-sec">
              <h3>How the % adds up</h3>
              <ul className="fd-parts">
                {shown.map(([k, label, wt, hint]) => {
                  const v = parts[k] as number
                  return (
                    <li key={k}>
                      <span className="fd-row">
                        <span>
                          {label} <small>· {Math.round((wt / w) * 100)}% of the score</small>
                        </span>
                        <strong>{v}%</strong>
                      </span>
                      <span className="fd-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v}>
                        <span style={{ width: `${Math.max(2, v)}%`, background: toneOf(v) }} />
                      </span>
                      <small className="fd-hint">{hint}</small>
                    </li>
                  )
                })}
              </ul>
              {missing.length > 0 && <p className="fd-note">Not counted, no data on the job or your profile: {missing.map(([, l]) => l.toLowerCase()).join(", ")}.</p>}
              {capped && <p className="fd-note">A limit holds this job at {pct}%: a near role tops out at 70%, and a language the job needs that your CV doesn&apos;t show at 55%.</p>}
            </section>
          )}

          {reasons.length > 0 && (
            <section className="fd-sec">
              <h3>What Plato saw</h3>
              <ul className="fd-why">
                {reasons.slice(0, 8).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </section>
          )}

          {!shown.length && !reasons.length && <p className="fd-note">Plato hasn&apos;t scored this job in detail yet. Its % comes from how close its text is to your CV.</p>}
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
