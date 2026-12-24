"use client"

import { Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Check, FileText, LoaderCircle, ShieldCheck } from "lucide-react"
import { BoardMark, CompanyTile } from "@/components/board-ui"
import { askExtension } from "@/components/extension-auto-link"
import { applicationsChanged, chooseItemResume, errorText, getLive, setRoundHold, type AppRow, type Live } from "@/lib/applications/api"
import { approveResume, resumeForJob, type JobResume, type ResumeChange } from "@/lib/career/api"
import { createApplyBatch, NotStarted } from "@/lib/extension/api"
import { JOBS_HOME } from "@/lib/jobs/links"
import { usePoll } from "@/lib/use-poll"
import { ResumeEditPanel } from "../../career/resume-edit"
import { Empty, openCv, Pager, Problem, TONE } from "../../applications/parts"

// Check each CV (design board 3a): the CVs Plato made for the round that is running, and what it changed in each one.
// Two ways in. The seeker asked to check them first: every job waits here for its OK and goes as soon as it has it.
// Or only a look ("Look at the CVs"): Plato is sending already, so nothing here has to be pressed.
const SIZE = 10
const SECTION: Record<ResumeChange["section"], string> = { summary: "Summary", experience: "Experience order", keywords: "Keywords from the job post" }
type Built = Extract<JobResume, { status: "built" }>

const gone = (r: AppRow) => r.stage !== "ready" && r.stage !== "tailoring"
const own = (r: AppRow) => r.resume_choice === "profile"
const toReview = (r: AppRow, hold: boolean) => hold && r.stage === "ready" && !own(r) && !r.resume?.approved
function mark(r: AppRow, hold: boolean): [string, string] {
  if (gone(r)) return [r.stage === "working" ? "Applying" : r.step, TONE[r.stage]]
  if (own(r)) return ["Original", "t-wait"]
  if (r.stage === "tailoring") return [r.percent >= 35 ? "Writing…" : "Next in line", "t-wait"]
  if (!r.resume) return ["Not written", "t-bad"]
  if (r.resume.approved) return ["Approved", "t-sent"]
  return hold ? ["To review", "t-need"] : ["Ready", "t-ready"]
}

function ReviewContent() {
  const router = useRouter()
  const params = useSearchParams()
  const job = params.get("job")
  const ids = params.get("ids")
  // Jobs handed over by the chat ("tailor these"): they join the round once, waiting for the OK, then this page shows it.
  const [startError, setStartError] = useState<string | null>(null)
  const sent = useRef(false)
  useEffect(() => {
    if (!ids || sent.current) return
    sent.current = true
    const list = [...new Set(ids.split(",").filter((x) => /^[0-9a-f]{24}$/.test(x)))].slice(0, 50)
    void (async () => {
      try {
        if (list.length) await createApplyBatch(list, Object.fromEntries(list.map((id) => [id, "tailored" as const])), false, true)
        applicationsChanged()
        router.replace(list[0] ? `/jobs/review?job=${list[0]}` : "/jobs/review")
      } catch (e) {
        setStartError(e instanceof NotStarted ? e.message : errorText(e, "Plato could not start on these jobs. Check your connection and try again."))
      }
    })()
  }, [ids, router])

  if (ids) return <Frame>{startError ? <Problem text={startError} onRetry={() => window.location.reload()} /> : <Loading />}</Frame>
  return <Review key={job ?? ""} job={job && /^[0-9a-f]{24}$/.test(job) ? job : undefined} />
}

function Frame({ children, state = "review.writing" }: { children: ReactNode; state?: string }) {
  return (
    <div className="pb pb-apps" data-tour-state={state}>
      <main className="ap-main" style={{ gap: 14 }}>
        {children}
      </main>
    </div>
  )
}

function Review({ job }: { job?: string }) {
  const router = useRouter()
  // The place in the whole list, so "Next resume" walks across the pages; null until the first read says where to start.
  const [at, setAt] = useState<number | null>(null)
  const page = at === null ? 0 : Math.floor(at / SIZE)
  const { data, error, reload } = usePoll<Live>(
    at === null ? "cvs" : `cvs:${page}`,
    () => (at === null ? getLive(0, SIZE, "cvs", job) : getLive(page * SIZE, SIZE, "cvs")),
    (x) => (!x || x.counts.tailoring ? 4_000 : 15_000),
  )
  const [d, setD] = useState<Live | null>(null) // the last page read stays on screen while the next one loads
  if (data && data !== d) {
    setD(data)
    if (at === null && data.total) {
      const i = data.items.findIndex((r) => (job ? r.job_id === job : toReview(r, data.hold)))
      setAt(data.skip + Math.max(0, i))
    }
  }
  const [views, setViews] = useState<Record<string, Built | { error: string }>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [editing, setEditing] = useState<Built | null>(null)

  const row = d && at !== null ? d.items[at - d.skip] : undefined
  const cvId = row?.resume?.id
  const view = cvId ? views[cvId] : undefined
  const built = view && "id" in view ? view : null
  // A CV that is there is only read; one still being made is never asked for here, that would make a second one.
  const jobId = row?.job_id
  useEffect(() => {
    if (!cvId || !jobId || view) return
    let on = true
    resumeForJob(jobId).then(
      (r) => on && setViews((v) => ({ ...v, [cvId]: r.status === "built" ? r : { error: "Plato has not finished this resume yet." } })),
      (e: Error) => on && setViews((v) => ({ ...v, [cvId]: { error: e.message } })),
    )
    return () => {
      on = false
    }
  }, [cvId, jobId, view])

  if (!d) return <Frame>{error ? <Problem text={error} onRetry={() => void reload()} /> : <Loading />}</Frame>
  if (!d.total)
    return (
      <Frame state="review.empty">
        <Head />
        <Empty icon={<FileText size={24} />} title="No resumes to check" text="When Plato makes a resume for a job, it shows here with everything it changed. Pick the jobs you like and choose “Tailor my CV for each job”." href={JOBS_HOME} cta="Find jobs" />
      </Frame>
    )

  const { hold } = d
  const pos = at ?? 0
  const left = d.cvs.made - d.cvs.settled
  const review = !!row && toReview(row, hold)
  const go = (i: number) => {
    setProblem(null)
    setAt(i)
  }
  const nextToReview = () => {
    const later = d.items.findIndex((r, i) => d.skip + i > pos && toReview(r, hold))
    go(later >= 0 ? d.skip + later : (pos + 1) % d.total)
  }

  async function act(name: string, run: () => Promise<unknown>, fallback: string) {
    setBusy(name)
    setProblem(null)
    try {
      await run()
      return true
    } catch (e) {
      setProblem(errorText(e, fallback))
      return false
    } finally {
      setBusy(null)
    }
  }
  // Its answer is in: the browser takes the job as soon as it can, and the next one to check opens.
  const settled = (r: AppRow) => {
    void askExtension({ type: "plato:apply-now", jobIds: [r.job_id] })
    if (hold) nextToReview()
    applicationsChanged() // this page reads again too
  }
  const approve = async (r: AppRow) => {
    if (await act("approve", () => approveResume(r.resume!.id), "Could not approve this one. Try again.")) settled(r)
  }
  const choose = async (r: AppRow, choice: "profile" | "tailored") => {
    if (!(await act("own", () => chooseItemResume(r.item_id!, choice), "Could not change that. Try again."))) return
    if (choice === "profile") settled(r)
    else applicationsChanged()
  }
  const again = async (r: AppRow) => {
    if (await act("again", () => resumeForJob(r.job_id, { ignoreGaps: true }), "Plato could not write this one. Try again.")) await reload()
  }
  const approveAll = async () => {
    if (!(await act("all", () => setRoundHold(false), "Could not start applying. Try again."))) return
    void askExtension({ type: "plato:apply-now", jobIds: d.items.filter((r) => !gone(r)).map((r) => r.job_id) })
    applicationsChanged()
    router.push("/applications/live")
  }

  const screen = !row || row.stage === "tailoring" ? "review.writing" : !row.resume && !gone(row) && !own(row) ? "review.error" : "review.ready"
  const match = built?.match
  const [have, of] = hold ? [d.cvs.settled, d.cvs.made] : [d.cvs.ready, d.cvs.total]
  const spin = (name: string) => busy === name && <LoaderCircle size={16} className="spin" aria-hidden />
  return (
    <Frame state={screen}>
      <Head hold={hold}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: "min(300px, 100%)" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {hold && left > 0 ? (
              <>
                <Link className="btn btn-s" href="/applications" style={{ height: 42, flex: "1 1 auto" }}>
                  Save for later
                </Link>
                <button type="button" className="btn btn-p" data-ai="review.approve-all" style={{ height: 42, flex: "1 1 auto" }} disabled={!!busy} onClick={() => void approveAll()}>
                  {spin("all")}
                  Approve all &amp; apply ({left})
                </button>
              </>
            ) : (
              <Link className="btn btn-p" href="/applications/live" style={{ height: 42, flex: "1 1 auto" }}>
                See Plato at work
              </Link>
            )}
          </div>
          <div data-tour="review-progress" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="bar" aria-hidden="true" style={{ flex: 1, height: 8, borderRadius: 4 }}>
              <span style={{ width: `${(have / Math.max(1, of)) * 100}%`, background: "#19A463", borderRadius: 4 }} />
            </div>
            <span style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: "nowrap" }}>
              {have} of {of} {hold ? "approved" : "ready"}
            </span>
          </div>
        </div>
      </Head>

      {hold && !left && (
        <section className="say ap-in" role="status">
          <BoardMark size={40} radius={11} />
          <div className="tx">
            <b>Every resume is approved</b>
            <span>Plato applies with each one while Chrome is open. Nothing else is needed from you here.</span>
          </div>
        </section>
      )}

      <div className="rv">
        <nav className="rvl" data-tour="review-queue" aria-label="Tailored resumes">
          {d.items.map((r, i) => {
            const [text, tone] = mark(r, hold)
            return (
              <button key={r.key} type="button" className="rvi" aria-current={d.skip + i === pos} onClick={() => go(d.skip + i)}>
                <CompanyTile name={r.company} logo={r.logo} domain={r.domain} />
                <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                  <span className="ttl ell" title={r.title}>
                    {r.title}
                  </span>
                  <span className="cmp ell">{[r.company, r.location?.split(",")[0]].filter(Boolean).join(" · ")}</span>
                </span>
                <span className={`chip ${tone}`} style={{ fontSize: 12, padding: "4px 9px" }}>
                  {text}
                </span>
              </button>
            )
          })}
          {d.total > SIZE && (
            <div style={{ padding: "8px 6px 4px 10px" }}>
              <Pager page={page} size={SIZE} total={d.total} onPage={(p) => go(p * SIZE)} />
            </div>
          )}
        </nav>

        <section className="rvd" data-tour="review-detail">
          {!row ? (
            <DetailLoading />
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 14 }}>
                <CompanyTile name={row.company} logo={row.logo} domain={row.domain} style={{ width: 44, height: 44, borderRadius: 12 }} />
                <div style={{ flex: "1 1 200px", minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                  <h2 className="ell" title={row.title} style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                    {row.title}
                  </h2>
                  <span style={{ fontSize: 14, color: "#4A5B73" }}>
                    {row.company} · resume {pos + 1} of {d.total}
                  </span>
                </div>
                {match && !own(row) && (
                  <span className="chip t-sent" title="How well your own resume and this one match the job" style={{ height: 32, padding: "0 11px", fontSize: 13 }}>
                    {match.after > match.before ? `Match ${match.before}% → ${match.after}%` : `Match ${match.after}%`}
                  </span>
                )}
                {row.resume && !own(row) && (
                  <button
                    type="button"
                    className="btn btn-s"
                    style={{ height: 40 }}
                    onClick={() => {
                      setProblem(null)
                      openCv(row).catch(() => setProblem("The resume could not be opened. Try again."))
                    }}
                  >
                    View full resume
                  </button>
                )}
              </div>

              <div key={row.key} className="ap-in" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {own(row) ? (
                  <p className="say" style={{ margin: 0 }}>
                    This job gets your Master resume, unchanged.
                  </p>
                ) : row.stage === "tailoring" ? (
                  <p className="say" style={{ margin: 0 }}>
                    <LoaderCircle size={18} className="spin" aria-hidden color="#0A57B8" />
                    <span className="tx">{row.percent >= 35 ? "Plato is writing this one from your profile and the job post. It shows here when it is ready." : "Plato writes three at a time. This one is next in line."}</span>
                  </p>
                ) : !row.resume ? (
                  <div className="say amb" data-tour="review-error">
                    <div className="tx">
                      <b>Plato could not write a resume for this job</b>
                      <span>{gone(row) ? "Your Master resume is used instead." : "Send your own resume, or let Plato try once more."}</span>
                    </div>
                    {!gone(row) && (
                      <button type="button" className="btn btn-s" style={{ height: 40 }} disabled={!!busy} onClick={() => void again(row)}>
                        {spin("again")}
                        {busy === "again" ? "Writing…" : "Try again"}
                      </button>
                    )}
                  </div>
                ) : view && "error" in view ? (
                  <div className="say amb" data-tour="review-error">
                    <div className="tx">
                      <b>What changed could not load</b>
                      <span>{view.error}</span>
                    </div>
                    <button type="button" className="btn btn-s" style={{ height: 40 }} onClick={() => setViews((v) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== cvId)))}>
                      Try again
                    </button>
                  </div>
                ) : !built ? (
                  <ChangesLoading />
                ) : (
                  <>
                    <span className="eyebrow" data-tour="review-changes">
                      What Plato changed · {built.changes.length}
                    </span>
                    {!built.changes.length && <p className="ap-sub">Your profile already fits this job, so Plato kept your wording.</p>}
                    {built.changes.map((c) => (
                      <div key={c.section} className="chg">
                        <b>{SECTION[c.section]}</b>
                        {c.before && (
                          <span className="was">
                            <span className="sr-only">Before: </span>
                            {c.before}
                          </span>
                        )}
                        <span className="is">
                          <span className="sr-only">Now: </span>
                          {c.after}
                        </span>
                      </div>
                    ))}
                    <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "#4A5B73" }}>
                      <ShieldCheck size={16} color="#19A463" aria-hidden style={{ flex: "none" }} />
                      Plato only rewords and reorders. It never adds jobs, skills or degrees you don&apos;t have.
                    </span>
                  </>
                )}
              </div>

              {problem && (
                <p role="alert" className="ap-err">
                  {problem}
                </p>
              )}

              <div data-tour="review-actions" style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 16, borderTop: "1px solid #EEF2F7" }}>
                {row.stage === "ready" && row.resume && !own(row) && (
                  <>
                    {hold && (
                      <button type="button" className="btn btn-p" data-ai="review.approve" style={{ height: 42 }} disabled={!review || !!busy} onClick={() => void approve(row)}>
                        {spin("approve")}
                        {review ? "Approve and next" : "Approved"}
                        {!review && <Check size={16} aria-hidden />}
                      </button>
                    )}
                    <button type="button" className="btn btn-s" style={{ height: 42 }} disabled={!built || !!busy} onClick={() => setEditing(built)}>
                      Edit
                    </button>
                  </>
                )}
                {!gone(row) && row.item_id && (
                  <button type="button" className="btn btn-s" data-tour="review-original" style={{ height: 42 }} disabled={!!busy} onClick={() => void choose(row, own(row) ? "tailored" : "profile")}>
                    {spin("own")}
                    {own(row) ? "Use the tailored resume" : "Use my original resume"}
                  </button>
                )}
                {d.total > 1 && (
                  <button type="button" className="btn rv-next" style={{ height: 42, marginLeft: "auto" }} onClick={() => go((pos + 1) % d.total)}>
                    Next resume →
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      </div>
      <Editor
        cv={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          void reload()
        }}
      />
    </Frame>
  )
}

// The same editor as in Career, in a drawer over this page.
function Editor({ cv, onClose, onSaved }: { cv: Built | null; onClose: () => void; onSaved: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const open = !!cv
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      className="ap-dr rv-edit"
      aria-label="Edit this resume"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      {cv && <ResumeEditPanel key={cv.id} card={{ type: "resume", resumeId: cv.id, title: `${cv.job.title} · ${cv.job.company}` }} onClose={onClose} onSaved={onSaved} />}
    </dialog>
  )
}

function Head({ hold, children }: { hold?: boolean; children?: ReactNode }) {
  return (
    <header data-tour="page-header" style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 16 }}>
      <div style={{ flex: "1 1 340px", display: "flex", flexDirection: "column", gap: 4 }}>
        <Link href={JOBS_HOME} data-tour="review-back" className="lk2" style={{ alignSelf: "flex-start", fontSize: 14, fontWeight: 600 }}>
          <ArrowLeft size={16} aria-hidden />
          Back to jobs
        </Link>
        <h1>{hold === false ? "Your tailored resumes" : "Review your tailored resumes"}</h1>
        {hold !== undefined && (
          <p className="ap-sub" style={{ fontSize: 15 }}>
            Plato makes one resume per job. You only see what changed. {hold ? "Each job is applied to as soon as you approve it." : "Plato applies with each one when its turn comes, so there is nothing to approve."}
          </p>
        )}
      </div>
      {children}
    </header>
  )
}

function ChangesLoading() {
  return (
    <>
      <span className="sk" style={{ width: 170, height: 12 }} />
      {[86, 56, 56].map((h, i) => (
        <span key={i} className="sk" style={{ height: h, borderRadius: 12 }} />
      ))}
    </>
  )
}
function DetailLoading() {
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <span className="sk" style={{ width: 44, height: 44, borderRadius: 12 }} />
        <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="sk" style={{ width: "46%", height: 16 }} />
          <span className="sk" style={{ width: "28%", height: 12 }} />
        </span>
      </div>
      <ChangesLoading />
    </>
  )
}
function Loading() {
  return (
    <>
      <span className="sk" style={{ width: 330, maxWidth: "100%", height: 30 }} />
      <span className="sk" style={{ width: "60%", height: 16 }} />
      <div className="rv" aria-hidden="true">
        <div className="rvl">
          {Array.from({ length: 8 }, (_, i) => (
            <span key={i} className="rvi">
              <span className="sk" style={{ width: 32, height: 32, borderRadius: 10 }} />
              <span className="sk" style={{ flex: 1, height: 14 }} />
              <span className="sk" style={{ width: 66, height: 22, borderRadius: 999 }} />
            </span>
          ))}
        </div>
        <div className="rvd">
          <DetailLoading />
        </div>
      </div>
    </>
  )
}

export default function ReviewPage() {
  return (
    <Suspense fallback={null}>
      <ReviewContent />
    </Suspense>
  )
}
