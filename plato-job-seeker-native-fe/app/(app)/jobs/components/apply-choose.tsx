"use client"

import { useEffect, useState } from "react"
import { ExtensionApplyModal } from "@/components/extension-apply-modal"
import { askExtension } from "@/components/extension-auto-link"
import { Ico, ICONS } from "@/components/board-ui"
import { createApplyBatch, saveResumeMode, type ResumeMode } from "@/lib/extension/api"
import { queueForExtension } from "@/lib/jobs/api"

type How = "auto" | "cur"
const MODE: Record<How, ResumeMode> = { auto: "tailored", cur: "profile" }

// Board 2c: "How should Plato apply to N jobs?" Tailor my CV for each job (recommended) or Send my CV as it is.
// Either way Plato starts applying right away: the jobs go to the extension as one batch and it is told to start.
// When the extension is not installed or linked here, or some jobs need the seeker's call (already applied,
// closed, no page to apply on), the existing connect / start dialog takes over with the same choice.
export function ApplyChoose({ jobIds, onClose, onStarted }: { jobIds: string[] | null; onClose: () => void; onStarted: () => void }) {
  const [how, setHow] = useState<How>("auto")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [handoff, setHandoff] = useState<{ ids: string[]; resume: ResumeMode } | null>(null)
  const open = !!jobIds?.length
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, busy, onClose])

  const n = jobIds?.length ?? 0
  const jobWord = n === 1 ? "job" : "jobs"
  const start = async () => {
    if (!jobIds?.length) return
    setBusy(true)
    setError(null)
    const resume = MODE[how]
    void saveResumeMode(resume).catch(() => undefined) // the extension's default from now on; the batch carries it anyway
    try {
      const r = await queueForExtension({ jobIds })
      const ids = r.jobIds ?? []
      const b = ids.length ? await createApplyBatch(ids, Object.fromEntries(ids.map((id) => [id, resume]))) : null
      const accepted = b?.items.map((i) => i.job_id) ?? []
      const reply = accepted.length ? await askExtension({ type: "plato:apply-now", jobIds: accepted }) : undefined
      if (reply?.linked && !b?.rejected.some((x) => x.reason !== "duplicate")) {
        onStarted()
        window.dispatchEvent(new Event("plato:open-extension-progress"))
      } else setHandoff({ ids: jobIds, resume })
    } catch {
      setError("Could not start applying. Try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {open && !handoff && (
        <div className="pb pb-jobs" style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(11,27,51,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }} onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
          <div role="dialog" aria-modal="true" aria-labelledby="ch-h" style={{ width: 620, maxWidth: "100%", background: "#fff", borderRadius: 22, boxShadow: "0 30px 80px rgba(11,27,51,.35)", display: "flex", flexDirection: "column", gap: 16, padding: "24px 26px" }}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <h2 id="ch-h" style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: "-.01em" }}>
                  How should Plato apply to {n} {jobWord}?
                </h2>
                <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73" }}>Pick one and Plato starts applying right away.</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" style={{ width: 34, height: 34, flex: "none", border: 0, borderRadius: 10, background: "#F1F5FA", cursor: "pointer", fontSize: 18, color: "#33445C" }}>
                ×
              </button>
            </div>

            <div role="radiogroup" aria-labelledby="ch-h" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <button type="button" className={`opt${how === "auto" ? " on" : ""}`} role="radio" aria-checked={how === "auto"} onClick={() => setHow("auto")}>
                <span className="radio" />
                <span className="oico" style={{ background: "#E8F1FC", color: "#0A57B8" }}>
                  <Ico d={ICONS.sparkle} size={22} />
                </span>
                <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16, fontWeight: 800 }}>Tailor my CV for each job</span>
                    <span style={{ fontSize: 11.5, fontWeight: 800, color: "#0F5E3A", background: "#E4F5EC", padding: "3px 8px", borderRadius: 999 }}>Recommended</span>
                  </span>
                  <span style={{ fontSize: 13.5, lineHeight: 1.5, color: "#33445C" }}>Plato writes a CV for every job, matching what it asks for, and applies right away. This usually gets more interviews.</span>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0A57B8" }}>Never adds anything you don&apos;t have · every CV is saved in Applications</span>
                </span>
              </button>
              <button type="button" className={`opt${how === "cur" ? " on" : ""}`} role="radio" aria-checked={how === "cur"} onClick={() => setHow("cur")}>
                <span className="radio" />
                <span className="oico" style={{ background: "#F1F5FA", color: "#33445C" }}>
                  <Ico d={ICONS.file} size={22} />
                </span>
                <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16, fontWeight: 800 }}>Send my CV as it is</span>
                  </span>
                  <span style={{ fontSize: 13.5, lineHeight: 1.5, color: "#33445C" }}>
                    Plato sends your <strong>Master resume</strong> to every job, unchanged. The fastest way, but it fits each job less closely.
                  </span>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0A57B8" }}>
                    Same CV for {n} {jobWord}
                  </span>
                </span>
              </button>
            </div>

            {error && (
              <p role="alert" style={{ margin: 0, fontSize: 13.5, color: "#B42318" }}>
                {error}
              </p>
            )}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <button type="button" className="btn btn-s" onClick={onClose} disabled={busy} style={{ height: 46 }}>
                Cancel
              </button>
              <button type="button" className="btn btn-p" onClick={() => void start()} disabled={busy} style={{ height: 46, padding: "0 22px", fontSize: 15 }}>
                {how === "cur" ? `Send my CV to ${n} ${jobWord}` : `Tailor and apply to ${n} ${jobWord}`}
                <Ico d={ICONS.arrow} size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
      <ExtensionApplyModal
        open={!!handoff}
        count={handoff?.ids.length ?? 0}
        req={handoff ? { jobIds: handoff.ids, resume: handoff.resume } : {}}
        start="now"
        onClose={() => {
          setHandoff(null)
          onStarted()
        }}
      />
    </>
  )
}
