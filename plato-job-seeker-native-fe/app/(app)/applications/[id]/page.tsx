"use client"

import { liveSource } from "@/lib/live-source"
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, ExternalLink, FileText, LoaderCircle, RotateCcw, Trash2 } from "lucide-react"
import { CompanyTile } from "@/components/board-ui"
import { OUTCOME_LABEL } from "@/components/outcome-picker"
import { getRow, applicationsChanged, type AppRow } from "@/lib/applications/api"
import { applicationEventsUrl, getApplication, retryApplication, withdrawApplication, type ApplicationDetail, type ApplyEvent } from "@/lib/jobs/api"
import { applicationReason, canRetry, isVerifySubmission, retryLabel, roughly } from "@/lib/jobs/application-status"
import { timeAgo } from "@/lib/jobs/links"
import { usePoll } from "@/lib/use-poll"
import { ApplyChoose } from "../../jobs/components/apply-choose"
import { ApplicationReview } from "../application-review"
import { day, NeedStep, openCv, Problem, TONE } from "../parts"
import { DetailsCard, JobCard, OutcomeCard, SentCard, StepsCard } from "./sections"

// Everything about one application, most important first: where it stands and the one thing to do next, what Plato did,
// what was sent, then the job, the outcome and the small print. The row is the one the lists show (board 4a), so a job
// never says one thing in the list and another here.
export default function ApplicationPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  // The list the seeker came from (?from=tab%3Dapplied…), so "Applications" goes back to the same view.
  const from = useSearchParams().get("from")
  const [app, setApp] = useState<ApplicationDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<"retry" | "withdraw" | null>(null)
  const [again, setAgain] = useState<string[] | null>(null)
  const [confirmWithdraw, setConfirmWithdraw] = useState(false)
  const { data: row } = usePoll<AppRow>(`row:${id}`, () => getRow(id), (r) => (r && ["sent", "failed", "skipped", "cancelled"].includes(r.stage) ? 30_000 : 5_000))

  const load = useCallback(
    () =>
      getApplication(id).then(
        (a) => {
          setApp(a)
          setError(null)
        },
        (e) => setError(e instanceof Error ? e.message : "Could not load this application"),
      ),
    [id],
  )
  // Read again whenever the row moved on (the extension reports to the server, not to the stream below).
  const moved = row ? `${row.stage}:${row.at}` : ""
  useEffect(() => {
    void load()
  }, [load, moved])
  useEffect(
    () =>
      // Plato's own worker tells each step as it happens; the row is read again whenever its status settles.
      liveSource(
        applicationEventsUrl(),
        (msg) => {
          const event = JSON.parse(msg.data as string) as ApplyEvent
          if (event.applicationId !== id) return
          setApp((prev) => (prev ? { ...prev, status: event.status, events: event.step === "claimed" ? [event] : [...prev.events, event] } : prev))
          if (event.status !== "IN_PROGRESS") applicationsChanged()
        },
        () => void load(),
      ),
    [id, load],
  )

  const listHref = from ? `/applications?${from}` : "/applications"
  async function act(kind: "retry" | "withdraw") {
    // Only Plato's own worker runs one again by itself; anything else is a new application, asked like every one (2c).
    if (kind === "retry" && app && app.engine !== "LEGACY") return setAgain([app.job.id])
    setBusy(kind)
    setError(null)
    try {
      if (kind === "retry") setApp(await retryApplication(id))
      else {
        await withdrawApplication(id)
        router.replace(listHref)
      }
      applicationsChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.")
    } finally {
      setBusy(null)
      setConfirmWithdraw(false)
    }
  }

  if (!app)
    return (
      <div className="pb pb-apps">
        <main className="ap-main" aria-busy={!error}>
          <Back href={listHref} />
          {error ? <Problem text={error} onRetry={() => void load()} /> : <Loading />}
        </main>
      </div>
    )

  const verify = isVerifySubmission(app)
  const asked = app.status === "NEEDS_INPUT" || app.status === "NEEDS_USER_VERIFICATION"
  const sent = app.status === "SUBMITTED" && !app.evidence?.dryRun
  const over = ["FAILED", "EXPIRED", "SKIPPED"].includes(app.status)
  const paused = app.worker.paused?.find((p) => p.source === (app.job.effective_ats_source ?? app.job.source))
  const last = app.events.at(-1)
  // Which screen this is, for the page tour (lib/tours.ts).
  const screen = row?.need?.kind === "verify" || verify ? "verify" : asked || row?.need ? "needs" : app.status === "SUBMITTED" ? "sent" : over ? "failed" : "progress"
  // The one sentence that answers "what is going on with this one?"
  const sentence =
    row?.need && row.item_id
      ? "Plato stopped for one quick step only you can do. It carries on by itself after that."
      : row && !over && !sent && row.item_id
        ? `${row.step}. ${row.stage === "working" ? "You can leave this page; Plato keeps going while Chrome is open." : "Plato takes it as soon as its turn comes, while Chrome is open."}`
        : app.status === "IN_PROGRESS" && last
          ? last.message
          : app.status === "QUEUED" && paused
            ? `On hold until ${new Date(paused.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}: this site keeps asking "verify you are human", and Plato doesn't bypass that.`
            : app.status === "QUEUED" && app.place
              ? `Number ${app.place.position} in line, done in ${roughly(app.place.etaSeconds)}. Plato applies one at a time.`
              : app.status === "QUEUED" && !app.worker.enabled
                ? "Waiting: applying is paused for now."
                : sent && app.outcome
                  ? `Sent ${timeAgo(app.submitted_at ?? app.updated_at)}. You marked it: ${OUTCOME_LABEL[app.outcome]}.`
                  : applicationReason(app)
  const canWithdraw = app.status !== "IN_PROGRESS" && app.status !== "SUBMITTED" && row?.stage !== "working"
  const posting = app.job.apply_url ?? app.job.url
  const canOpenCv = !!row && row.resume_choice !== "profile" && row.cv_sent !== "profile" && (!!row.resume || row.cv_sent === "tailored")
  const chip = !row ? null : row.stage === "sent" ? (day(row.at) === "Today" ? "Sent today" : `Sent on ${day(row.at)}`) : row.step

  return (
    <div className="pb pb-apps" data-tour-state={`application.${screen}`}>
      <main className="ap-main">
        <Back href={listHref} current={app.job.title} />

        <header data-tour="application-hero" className="card ap-in">
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
            <CompanyTile name={app.job.company} logo={row?.logo} domain={row?.domain} style={{ width: 56, height: 56, borderRadius: 14, fontSize: 16 }} />
            <div style={{ flex: "1 1 260px", minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
              <h1 style={{ overflowWrap: "anywhere" }}>{app.job.title}</h1>
              <span style={{ fontSize: 14.5, color: "#4A5B73" }}>{[app.job.company, app.job.location].filter(Boolean).join(" · ")}</span>
            </div>
            {row && (
              <span className={`chip ${TONE[row.stage]}`} style={{ fontSize: 13, padding: "6px 12px" }}>
                {chip}
              </span>
            )}
          </div>
          <p data-tour="application-sentence" style={{ margin: 0, maxWidth: "72ch", fontSize: 15, lineHeight: 1.55 }}>
            {sentence}
          </p>
          {app.evidence?.diagnosis && over && (
            <p className="ap-sub" style={{ maxWidth: "72ch" }}>
              <b style={{ color: "#0B1B33" }}>What Plato worked out: </b>
              {app.evidence.diagnosis}
            </p>
          )}
          <div data-tour="application-actions" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            {canRetry(app) && row?.item_id == null && (
              <button type="button" data-ai="application.retry" className="btn btn-p" style={{ height: 42 }} disabled={!!busy} onClick={() => void act("retry")}>
                {busy === "retry" ? <LoaderCircle size={16} className="spin" aria-hidden /> : <RotateCcw size={16} aria-hidden />}
                {retryLabel(app)}
              </button>
            )}
            {canOpenCv && (
              <button
                type="button"
                className="btn btn-s"
                style={{ height: 42 }}
                onClick={() => {
                  setError(null)
                  openCv(row).catch(() => setError("The CV could not be opened. Try again."))
                }}
              >
                <FileText size={16} aria-hidden />
                {row.stage === "sent" ? "Open the CV that was sent" : "Open your tailored CV"}
              </button>
            )}
            <a className="btn btn-s" style={{ height: 42 }} href={posting} target="_blank" rel="noreferrer">
              Open the job post
              <ExternalLink size={15} aria-hidden />
            </a>
            {canWithdraw &&
              (confirmWithdraw ? (
                <span style={{ marginLeft: "auto", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 14, color: "#4A5B73" }}>
                  Remove it from Plato&apos;s list?
                  <button type="button" className="btn sm" style={{ background: "#B42318", color: "#fff" }} disabled={!!busy} onClick={() => void act("withdraw")}>
                    {busy === "withdraw" && <LoaderCircle size={15} className="spin" aria-hidden />}
                    Yes, remove
                  </button>
                  <button type="button" className="btn btn-s sm" onClick={() => setConfirmWithdraw(false)}>
                    Keep
                  </button>
                </span>
              ) : (
                <button type="button" data-ai="application.withdraw" className="lk2 quiet" style={{ marginLeft: "auto" }} onClick={() => setConfirmWithdraw(true)}>
                  <Trash2 size={15} aria-hidden />
                  Remove
                </button>
              ))}
          </div>
          {error && (
            <p role="alert" className="ap-err">
              {error}
            </p>
          )}
        </header>

        {row?.need && row.item_id ? (
          <section id="review" data-tour="application-review" className="card ap-in scroll-mt-24" style={{ background: "#F0F6FE", borderColor: "#C9DCF5" }}>
            <h2>One quick step from you</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 620 }}>
              <NeedStep row={row} onDone={() => void load()} />
            </div>
          </section>
        ) : (
          (asked || verify) && (
            <div id="review" data-tour="application-review" className="scroll-mt-24">
              <ApplicationReview app={app} live={app.verificationLive} onDone={() => void load().then(applicationsChanged)} />
            </div>
          )
        )}

        <div className="one">
          <div>
            <StepsCard app={app} row={row} />
            <SentCard app={app} />
          </div>
          <aside>
            <OutcomeCard app={app} onChange={(outcome) => setApp((prev) => (prev ? { ...prev, outcome } : prev))} onInterview={(interview_at) => setApp((prev) => (prev ? { ...prev, interview_at } : prev))} />
            <JobCard app={app} />
            <DetailsCard app={app} />
          </aside>
        </div>
      </main>
      <ApplyChoose
        jobIds={again}
        onClose={() => setAgain(null)}
        onStarted={() => {
          setAgain(null)
          applicationsChanged()
        }}
      />
    </div>
  )
}

// The way back to the list. data-ai: the assistant clicks it.
function Back({ href, current }: { href: string; current?: string }) {
  return (
    <nav aria-label="Breadcrumb" style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, fontSize: 14 }}>
      <Link href={href} data-ai="application.back" className="lk2" style={{ fontSize: 14 }}>
        <ArrowLeft size={16} aria-hidden />
        Applications
      </Link>
      {current && (
        <>
          <span aria-hidden="true" style={{ color: "#9AA9BD" }}>
            /
          </span>
          <span className="ell" aria-current="page" style={{ color: "#4A5B73", fontWeight: 600 }}>
            {current}
          </span>
        </>
      )}
    </nav>
  )
}

function Loading() {
  return (
    <>
      <div className="card" aria-hidden="true">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <span className="sk" style={{ width: 56, height: 56, borderRadius: 14 }} />
          <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 9 }}>
            <span className="sk" style={{ width: "42%", height: 22 }} />
            <span className="sk" style={{ width: "24%", height: 14 }} />
          </span>
        </div>
        <span className="sk" style={{ width: "66%", height: 15 }} />
        <span className="sk" style={{ width: 260, height: 42, borderRadius: 12 }} />
      </div>
      <div className="one" aria-hidden="true">
        <div>
          <span className="sk" style={{ height: 260, borderRadius: 20 }} />
          <span className="sk" style={{ height: 320, borderRadius: 20 }} />
        </div>
        <div>
          <span className="sk" style={{ height: 300, borderRadius: 20 }} />
        </div>
      </div>
    </>
  )
}
