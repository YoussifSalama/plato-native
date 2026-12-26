"use client"

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, Check, Eye, FileText, LoaderCircle, Send, Sparkles, X } from "lucide-react"
import { ExtensionApplyModal } from "@/components/extension-apply-modal"
import { askExtension } from "@/components/extension-auto-link"
import { createApplyBatch, NotStarted, getExtensionSettings, saveResumeAsk, saveResumeMode, type ResumeMode, type SubmitMode } from "@/lib/extension/api"
import { isOutOfTokens } from "@/lib/credits/api"
import { queueForExtension } from "@/lib/jobs/api"
import "../jobs.css"

type How = "auto" | "cur"
const MODE: Record<How, ResumeMode> = { auto: "tailored", cur: "profile" }
const HOW: Record<ResumeMode, How> = { tailored: "auto", profile: "cur" }
const LABEL: Record<How, string> = { auto: "Tailor my CV for each job", cur: "Send my CV as it is" }
const SUBMIT_LABEL: Record<SubmitMode, string> = { auto: "Send them for me", review: "Let me check each one before it's sent" }
// How long the "Plato is applying" confirmation stays before Plato at work opens.
const DONE_MS = 1400

// Board 2c: "How should Plato apply to N jobs?" Tailor my CV for each job (recommended) or Send my CV as it is,
// and, in the same dialog, "Send them for me" or "Let me check each one before it's sent" (owner, 26 Dec: every decision
// is made here, the extension only shows the run). The Submit choice goes on the batch; the last one is preselected
// next time (first time: check each one). Forms with a made-up answer are never sent either way.
// Either way Plato starts applying right away: the jobs go to the extension as one batch and it is told to start.
// "Do this every time" saves both answers and skips the question next time (extension settings resumeAsk: false; the Submit
// choice is always kept as the last one, server side).
// When the extension is not installed or linked here, or some jobs need the seeker's call (already applied,
// closed, no page to apply on), the existing connect / start dialog takes over with the same choice.
export function ApplyChoose({ jobIds, onClose, onStarted }: { jobIds: string[] | null; onClose: () => void; onStarted: () => void }) {
  const [how, setHow] = useState<How>("auto")
  const [submit, setSubmit] = useState<SubmitMode>("review")
  const [remember, setRemember] = useState(false)
  // choose = the question; start = sending the batch; done = "Plato is applying"; null = settings still loading
  const router = useRouter()
  const [phase, setPhase] = useState<"load" | "choose" | "start" | "done">("load")
  const [review, setReview] = useState(false) // "let me check each CV first" (Profile): Plato waits for the OK on page 3a
  const [saved, setSaved] = useState(false) // the seeker chose "Do this every time" earlier: no question this time
  const [error, setError] = useState<string | null>(null)
  const [handoff, setHandoff] = useState<{ ids: string[]; resume: ResumeMode; submit: SubmitMode } | null>(null)
  const [count, setCount] = useState(0)
  const dlg = useRef<HTMLDivElement>(null)
  const started = useRef(onStarted)
  useEffect(() => {
    started.current = onStarted
  }, [onStarted])
  const open = !!jobIds?.length
  const busy = phase === "start" || phase === "done"
  const check = review && how === "auto"
  const after = check ? "/jobs/review" : "/applications/live"

  const start = async (pick: How, ids: string[], keep: boolean, mode: SubmitMode) => {
    setPhase("start")
    setError(null)
    setCount(ids.length)
    const resume = MODE[pick]
    // The extension's default from now on (the batch carries it anyway); "Do this every time" also stops the question.
    void (keep ? saveResumeMode(resume, false) : saveResumeMode(resume)).catch(() => undefined)
    try {
      const r = await queueForExtension({ jobIds: ids })
      const queued = r.jobIds ?? []
      const b = queued.length ? await createApplyBatch(queued, Object.fromEntries(queued.map((id) => [id, resume])), undefined, undefined, mode) : null
      const accepted = b?.items.map((i) => i.job_id) ?? []
      // left out because the tokens don't cover them (the seeker saw that): never queued again by the hand-over
      const short = b?.rejected.filter((x) => x.reason === "tokens").map((x) => x.job_id) ?? []
      if (short.length === queued.length && short.length) throw new NotStarted()
      const reply = accepted.length ? await askExtension({ type: "plato:apply-now", jobIds: accepted }) : undefined
      if (reply?.linked && !b?.rejected.some((x) => x.reason !== "duplicate" && x.reason !== "tokens")) {
        setCount(accepted.length)
        setPhase("done")
      } else {
        setPhase("choose")
        setHandoff({ ids: ids.filter((id) => !short.includes(id)), resume, submit: mode })
      }
    } catch (e) {
      setPhase("choose")
      if (e instanceof NotStarted) return setError(e.message)
      // Out of tokens: the shared client opens the tokens dialog; say that here too, not "check your connection".
      const res = (e as { response?: { status?: number; data?: unknown } })?.response
      const body = res?.data
      setError(isOutOfTokens(res?.status, body) ? body.message : "Plato could not start applying. Check your connection and try again.")
    }
  }

  // Each time it opens: Tailor preselected; a saved "every time" answer starts at once.
  useEffect(() => {
    if (!open || !jobIds) return
    let alive = true
    /* eslint-disable react-hooks/set-state-in-effect -- the dialog resets each time it opens */
    setPhase("load")
    setError(null)
    setRemember(false)
    setSaved(false)
    setSubmit("review")
    /* eslint-enable react-hooks/set-state-in-effect */
    getExtensionSettings()
      .then((s) => {
        if (!alive) return
        // The board's default is the recommended "Tailor"; a saved "every time" answer uses its own.
        setReview(!!s.resumeReview)
        const pick = s.resumeAsk === false ? (HOW[s.resumeMode] ?? "auto") : "auto"
        const mode: SubmitMode = s.submitMode === "auto" ? "auto" : "review" // the last choice; never chosen = check each one
        setHow(pick)
        setSubmit(mode)
        if (s.resumeAsk === false) {
          setSaved(true)
          void start(pick, jobIds, true, mode)
        } else setPhase("choose")
      })
      .catch(() => alive && setPhase("choose"))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per opening
  }, [open])

  // "Plato is applying": a short confirmation, then Plato at work (board 3b).
  useEffect(() => {
    if (phase !== "done") return
    const t = window.setTimeout(() => {
      // Back to the start, so the next opening never flashes this confirmation before it loads.
      setPhase("load")
      started.current()
      router.push(after)
    }, DONE_MS)
    return () => window.clearTimeout(t)
  }, [phase, router, after])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, busy, onClose])

  // Focus the picked option when the question shows.
  useEffect(() => {
    if (phase === "choose" && !handoff) dlg.current?.querySelector<HTMLElement>("[data-how].on")?.focus()
  }, [phase, handoff])

  const n = jobIds?.length ?? 0
  const word = (k: number) => (k === 1 ? "job" : "jobs")
  const jobWord = word(n)
  // Arrow keys move between the two options, as in a radio group.
  const onRadioKey = (e: ReactKeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return
    e.preventDefault()
    const next: How = how === "auto" ? "cur" : "auto"
    setHow(next)
    dlg.current?.querySelector<HTMLElement>(`[data-how="${next}"]`)?.focus()
  }
  const onSubmitKey = (e: ReactKeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return
    e.preventDefault()
    const next: SubmitMode = submit === "auto" ? "review" : "auto"
    setSubmit(next)
    dlg.current?.querySelector<HTMLElement>(`[data-submit="${next}"]`)?.focus()
  }
  const askAgain = () => {
    setSaved(false)
    void saveResumeAsk(true).catch(() => undefined)
  }

  return (
    <>
      {open && !handoff && phase !== "load" && (
        <div className="pb pb-jobs jc-back" style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(11,27,51,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }} onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
          <div ref={dlg} className="jc-dlg" role="dialog" aria-modal="true" aria-labelledby="ch-h" aria-busy={busy} style={{ width: 620, maxWidth: "100%", background: "#fff", borderRadius: 22, boxShadow: "0 30px 80px rgba(11,27,51,.35)", display: "flex", flexDirection: "column", gap: 16, padding: "24px 26px", maxHeight: "calc(100dvh - 48px)", overflowY: "auto" }}>
            {phase === "done" || (saved && phase === "start") ? (
              <div className="jc-done" aria-live="polite">
                <span className="ok">{phase === "done" ? <Check size={30} strokeWidth={2.4} aria-hidden /> : <LoaderCircle size={30} className="jc-spin" aria-hidden />}</span>
                <h2 id="ch-h" style={{ margin: 0, fontSize: 21, fontWeight: 800, letterSpacing: "-.01em" }}>
                  {phase === "done" ? `Plato is ${check ? "tailoring your CV for" : "applying to"} ${count} ${word(count)}` : `Starting ${n} ${jobWord}…`}
                </h2>
                <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73", maxWidth: 440 }}>
                  {check ? "You check each CV before it goes." : how === "auto" ? "A CV made for each job. Every one is saved in Applications." : "Your Master resume goes to every job, unchanged."}{" "}
                  {submit === "auto" ? "Plato sends each form once it is complete." : "Plato waits for your OK before sending each form."}
                </p>
                {saved && (
                  <p style={{ margin: 0, fontSize: 13, color: "#4A5B73" }}>
                    Your saved choice: {check ? "Tailor, but let me check each CV first" : LABEL[how]} · {SUBMIT_LABEL[submit]}.{" "}
                    <button type="button" className="jb-link" onClick={askAgain} style={{ fontSize: 13 }}>
                      Ask me next time
                    </button>
                  </p>
                )}
              </div>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <h2 id="ch-h" style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: "-.01em" }}>
                      How should Plato apply to {n} {jobWord}?
                    </h2>
                    <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73" }}>Choose your CV and how forms are sent. Plato starts applying right away.</p>
                  </div>
                  <button type="button" className="jc-x" onClick={onClose} disabled={busy} aria-label="Close">
                    <X size={18} aria-hidden />
                  </button>
                </div>

                <span id="ch-cv" className="jc-lbl">Your CV</span>
                <div role="radiogroup" aria-labelledby="ch-cv" style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: -6 }}>
                  <button type="button" data-how="auto" className={`opt${how === "auto" ? " on" : ""}`} role="radio" aria-checked={how === "auto"} tabIndex={how === "auto" ? 0 : -1} onKeyDown={onRadioKey} onClick={() => setHow("auto")} disabled={busy}>
                    <span className="radio" />
                    <span className="oico" style={{ background: "#E8F1FC", color: "#0A57B8" }}>
                      <Sparkles size={22} aria-hidden />
                    </span>
                    <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                      <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 16, fontWeight: 800 }}>Tailor my CV for each job</span>
                        <span style={{ fontSize: 11.5, fontWeight: 800, color: "#0F5E3A", background: "#E4F5EC", padding: "3px 8px", borderRadius: 999 }}>Recommended</span>
                      </span>
                      <span style={{ fontSize: 13.5, lineHeight: 1.5, color: "#33445C" }}>Plato writes a CV for every job, matching what it asks for, and applies right away. This usually gets more interviews.</span>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0A57B8" }}>Never adds anything you don&apos;t have · every CV is saved in Applications</span>
                    </span>
                  </button>
                  <button type="button" data-how="cur" className={`opt${how === "cur" ? " on" : ""}`} role="radio" aria-checked={how === "cur"} tabIndex={how === "cur" ? 0 : -1} onKeyDown={onRadioKey} onClick={() => setHow("cur")} disabled={busy}>
                    <span className="radio" />
                    <span className="oico" style={{ background: "#F1F5FA", color: "#33445C" }}>
                      <FileText size={22} aria-hidden />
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

                <span id="ch-send" className="jc-lbl">Before each application is sent</span>
                <div role="radiogroup" aria-labelledby="ch-send" className="jc-two" style={{ marginTop: -6 }}>
                  <button type="button" data-submit="review" className={`opt${submit === "review" ? " on" : ""}`} role="radio" aria-checked={submit === "review"} tabIndex={submit === "review" ? 0 : -1} onKeyDown={onSubmitKey} onClick={() => setSubmit("review")} disabled={busy}>
                    <span className="radio" style={{ marginTop: 1 }} />
                    <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 15, fontWeight: 800 }}>
                        <Eye size={16} color="#0A57B8" aria-hidden />
                        Let me check each one before it&apos;s sent
                      </span>
                      <span style={{ fontSize: 13, lineHeight: 1.5, color: "#33445C" }}>Plato fills each form, then waits for your OK on Plato before sending it.</span>
                    </span>
                  </button>
                  <button type="button" data-submit="auto" className={`opt${submit === "auto" ? " on" : ""}`} role="radio" aria-checked={submit === "auto"} tabIndex={submit === "auto" ? 0 : -1} onKeyDown={onSubmitKey} onClick={() => setSubmit("auto")} disabled={busy}>
                    <span className="radio" style={{ marginTop: 1 }} />
                    <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 15, fontWeight: 800 }}>
                        <Send size={16} color="#0A57B8" aria-hidden />
                        Send them for me
                      </span>
                      <span style={{ fontSize: 13, lineHeight: 1.5, color: "#33445C" }}>Plato presses Submit once a form is complete. A form with a missing answer still waits for you.</span>
                    </span>
                  </button>
                </div>

                {error && (
                  <p role="alert" style={{ margin: 0, padding: "10px 12px", borderRadius: 12, background: "#FDECEA", fontSize: 13.5, color: "#B42318" }}>
                    {error}
                  </p>
                )}
                <div className="jc-foot">
                  <label className="jc-rem" style={{ marginRight: "auto" }}>
                    <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={busy} />
                    Do this every time
                  </label>
                  <button type="button" className="btn btn-s" onClick={onClose} disabled={busy} style={{ height: 46 }}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-p" onClick={() => jobIds && void start(how, jobIds, remember, submit)} disabled={busy} style={{ height: 46, padding: "0 22px", fontSize: 15 }}>
                    {busy ? (
                      <>
                        <LoaderCircle size={16} className="jc-spin" aria-hidden />
                        Starting…
                      </>
                    ) : (
                      <>
                        {how === "cur" ? `Send my CV to ${n} ${jobWord}` : `Tailor and apply to ${n} ${jobWord}`}
                        <ArrowRight size={16} aria-hidden />
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <ExtensionApplyModal
        open={!!handoff}
        count={handoff?.ids.length ?? 0}
        req={handoff ? { jobIds: handoff.ids, resume: handoff.resume, submit: handoff.submit } : {}}
        start="now"
        onClose={() => {
          setHandoff(null)
          onStarted()
          router.push(after) // the jobs are in line; that page says what is left to connect
        }}
      />
    </>
  )
}
