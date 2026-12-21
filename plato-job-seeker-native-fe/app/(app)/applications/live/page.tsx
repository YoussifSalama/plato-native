"use client"

import { useState, type CSSProperties } from "react"
import Link from "next/link"
import { FileText, LoaderCircle, Send } from "lucide-react"
import { BoardMark } from "@/components/board-ui"
import { CONNECT_HREF } from "@/components/extension-apply-modal"
import { ApplyChoose } from "../../jobs/components/apply-choose"
import { applicationsChanged, errorText, getLive, setRoundHold, type AppRow, type Live } from "@/lib/applications/api"
import { retryApplication } from "@/lib/jobs/api"
import { JOBS_HOME, timeAgo } from "@/lib/jobs/links"
import { usePoll } from "@/lib/use-poll"
import { DetailsDrawer, Empty, JobHead, Pager, Problem, TONE } from "../parts"

// Plato at work (design board 3b): the round that is running, every job and where it stands. The seeker never has to be
// here; "Let me check the rest" makes Plato wait for an OK on each CV that has not gone yet.
const SIZE = 20
const PARTS: { key: keyof Live["counts"]; color: string; text: (n: number, cvs: boolean) => string }[] = [
  { key: "sent", color: "#19A463", text: (n) => `${n} sent` },
  { key: "working", color: "#0EA5D9", text: (n) => `${n} applying` },
  { key: "needs", color: "#F5B841", text: (n) => `${n} need${n === 1 ? "s" : ""} you` },
  { key: "ready", color: "#9DBBE3", text: (n, cvs) => (cvs ? `${n} CV${n === 1 ? "" : "s"} ready, in line` : `${n} in line`) },
  { key: "tailoring", color: "#E1E8F0", text: (n) => `${n} CV${n === 1 ? "" : "s"} being tailored` },
  { key: "failed", color: "#B5C4D6", text: (n) => `${n} didn't go through` },
]
const LABEL = (r: AppRow) => (r.stage === "working" ? "Applying" : r.stage === "tailoring" ? (r.percent >= 35 ? "Tailoring CV…" : "CV next in line") : r.stage === "ready" ? (r.resume_choice === "tailored" ? (r.step.includes("OK") ? "Waiting for your OK" : "CV ready, in line") : "In line") : r.step)

export default function LivePage() {
  const [page, setPage] = useState(0)
  const { data: d, error, reload } = usePoll<Live>(`live:${page}`, () => getLive(page * SIZE, SIZE), (x) => (!x || x.running ? 4_000 : 20_000))
  const [sel, setSel] = useState<AppRow | null>(null)
  const [again, setAgain] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function toggle(hold: boolean) {
    setBusy(true)
    setProblem(null)
    try {
      await setRoundHold(hold)
      await reload()
      applicationsChanged()
    } catch (e) {
      setProblem(errorText(e, "Could not change that. Try again."))
    } finally {
      setBusy(false)
    }
  }
  async function retry(row: AppRow) {
    setSel(null)
    if (row.engine !== "LEGACY") return setAgain([row.job_id])
    await retryApplication(row.application_id!).then(applicationsChanged, (e: Error) => setProblem(e.message))
  }

  const n = d?.counts.total ?? 0
  const shown = d?.running ? n : (d?.counts.sent ?? 0)
  // CVs still to go out: only these can wait for an OK.
  const left = d ? d.counts.ready + d.counts.tailoring : 0
  return (
    <div className="pb pb-apps">
      <main className="ap-main" style={{ gap: 14 }} aria-busy={!d}>
        {!d && error ? (
          <Problem text={error} onRetry={() => void reload()} />
        ) : !d ? (
          <Loading />
        ) : !n ? (
          <>
            <h1>Plato at work</h1>
            <Empty icon={<Send size={24} />} title="Plato isn't applying right now" text="Pick the jobs you like. Plato makes a CV for each one, fills the form and sends it, and you can watch it here." href={JOBS_HOME} cta="Find jobs" />
          </>
        ) : (
          <>
            <header data-tour="page-header" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h1>
                {d.running ? "Applying" : "Applied"} to {shown} {shown === 1 ? "job" : "jobs"}
              </h1>
              <p className="ap-sub" style={{ fontSize: 15 }}>
                {d.cvs.total ? (d.cvs.total === n ? "A tailored CV for each job. " : `A tailored CV for ${d.cvs.total} of them. `) : "Your Master resume goes to every job. "}
                {d.started_at && `Started ${timeAgo(d.started_at)}. `}
                {d.running ? "You can leave this page; Plato keeps going while Chrome is open." : "Every job in this round is finished."}
              </p>
            </header>

            <div className="seg5" role="img" aria-label={PARTS.filter((p) => d.counts[p.key]).map((p) => p.text(d.counts[p.key], d.cvs.total > 0)).join(", ")}>
              {PARTS.filter((p) => d.counts[p.key]).map((p) => (
                <span key={p.key} style={{ flex: `${d.counts[p.key]} 1 0`, background: p.color }} />
              ))}
            </div>
            <div className="keys" aria-hidden="true">
              {PARTS.filter((p) => d.counts[p.key]).map((p) => (
                <span key={p.key}>
                  <i style={{ background: p.color }} />
                  {p.text(d.counts[p.key], d.cvs.total > 0)}
                </span>
              ))}
            </div>

            {d.running && (!d.linked || !d.online) && left + d.counts.working > 0 && (
              <section className="say amb ap-in">
                <BoardMark size={40} radius={11} />
                <div className="tx">
                  <b>{d.linked ? "Chrome isn't running Plato right now" : "Connect Chrome so Plato can apply"}</b>
                  <span>{d.linked ? "Open Chrome and click the Plato icon. It carries on from where it stopped." : "Plato fills the forms in your own Chrome. It takes a minute, once."}</span>
                </div>
                {!d.linked && (
                  <Link href={CONNECT_HREF} className="btn btn-p sm">
                    Connect Chrome
                  </Link>
                )}
              </section>
            )}

            {d.cvs.total > 0 && (
              <section className="say ap-in" data-tour="live-cvs">
                <span aria-hidden="true" style={{ width: 44, height: 44, flex: "none", borderRadius: 12, background: "#0A57B8", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                  <FileText size={20} />
                </span>
                <div className="tx" style={{ gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                    <b style={{ fontSize: 15.5 }}>Your tailored CVs</b>
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: "#0A57B8" }}>
                      {d.cvs.ready} of {d.cvs.total} ready
                    </span>
                  </div>
                  <div className="bar" aria-hidden="true" style={{ background: "#DCE8F7" }}>
                    <span style={{ width: `${(d.cvs.ready / d.cvs.total) * 100}%`, background: "#0A57B8" }} />
                  </div>
                  <span style={{ fontSize: 13 }}>{!left ? "Every CV is saved here if you want to look." : d.hold ? "Paused: Plato waits for your OK on the rest. Check them and it keeps going." : "Plato applies with each CV as soon as it is ready. Every CV is saved here if you want to look."}</span>
                </div>
                <Link href="/jobs/review" className="btn btn-s" style={{ height: 40 }}>
                  {d.cvs.to_check ? `Check the CVs (${d.cvs.to_check})` : "Look at the CVs"}
                </Link>
                {left > 0 && (
                  <button type="button" className={`btn ${d.hold ? "btn-p" : "btn-s"}`} style={{ height: 40 }} disabled={busy} onClick={() => void toggle(!d.hold)}>
                    {busy && <LoaderCircle size={16} className="spin" aria-hidden />}
                    {d.hold ? "Keep sending" : "Let me check the rest"}
                  </button>
                )}
              </section>
            )}
            {problem && (
              <p role="alert" className="ap-err">
                {problem}
              </p>
            )}

            <ul className="list" data-tour="live-list">
              {d.items.map((r, i) => (
                <li key={r.key} className="arow ap-in" style={{ "--i": i } as CSSProperties}>
                  <button type="button" className="hd" data-ai={`applications.row:${r.application_id ?? r.key}`} onClick={() => setSel(r)} aria-label={`Details for ${r.title} at ${r.company}`}>
                    <JobHead row={r} size={40} />
                  </button>
                  {r.resume && r.resume_choice === "tailored" && (
                    <Link href={`/jobs/review?job=${r.job_id}`} className="lk2" style={{ marginRight: 6 }}>
                      View CV
                    </Link>
                  )}
                  <span className={`chip ${TONE[r.stage]}`}>{LABEL(r)}</span>
                </li>
              ))}
            </ul>
            <Pager page={page} size={SIZE} total={d.total} onPage={setPage} />
          </>
        )}
      </main>
      <DetailsDrawer row={sel} onClose={() => setSel(null)} onRetry={(r) => void retry(r)} />
      <ApplyChoose jobIds={again} onClose={() => setAgain(null)} onStarted={() => (setAgain(null), applicationsChanged())} />
    </div>
  )
}

function Loading() {
  return (
    <>
      <span className="sk" style={{ width: 260, height: 30 }} />
      <span className="sk" style={{ width: "60%", height: 16 }} />
      <span className="sk" style={{ width: "100%", height: 8 }} />
      <span className="sk" style={{ width: "100%", height: 84, borderRadius: 16 }} />
      <div className="list">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="arow" aria-hidden="true">
            <span className="sk" style={{ width: 40, height: 40, borderRadius: 11 }} />
            <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 7 }}>
              <span className="sk" style={{ width: "40%", height: 13 }} />
              <span className="sk" style={{ width: "24%", height: 11 }} />
            </span>
            <span className="sk" style={{ width: 92, height: 26, borderRadius: 999 }} />
          </div>
        ))}
      </div>
    </>
  )
}
