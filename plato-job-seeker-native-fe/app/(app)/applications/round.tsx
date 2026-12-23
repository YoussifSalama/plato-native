"use client"

import { useState } from "react"
import { Check, LoaderCircle } from "lucide-react"
import { CompanyTile } from "@/components/board-ui"
import { askExtension } from "@/components/extension-auto-link"
import { usePoll } from "@/lib/use-poll"
import { answerRound, applicationsChanged, errorText, getRound, skipRound, type Round, type RoundJob } from "@/lib/applications/api"
import { Field } from "./parts"

// The extension's batch is over: what it sent, each question once for every form that asked it, and the jobs that wait
// on the job site. Shows nothing while a batch still runs (the server holds its questions back until then).
const TAKE = 5
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const names = (jobs: RoundJob[]) => {
  const n = [...new Set(jobs.map((j) => j.company || j.title))]
  return n.length <= 2 ? n.join(" and ") : `${n.slice(0, 2).join(", ")} and ${n.length - 2} more`
}

export function RoundBox() {
  const { data: r } = usePoll<Round>("round", () => getRound(0, TAKE), () => 30_000)
  const [done, setDone] = useState(0)
  if (!r?.finished) return null
  const q = r.questions.items[0]
  const left = r.questions.total
  return (
    <>
      <section className="say ap-in" data-tour="batch-finished" role="status">
        <span className="logo" aria-hidden style={{ background: "#0F7A45", borderColor: "#0F7A45", color: "#fff" }}>
          <Check size={18} strokeWidth={2.6} />
        </span>
        <div className="tx">
          <b>
            Your batch finished: {r.counts.sent} sent, {r.counts.waiting} waiting
            {left > 0 && ` — answer ${plural(left, "question")}`}
          </b>
          <span>{left ? "One answer goes to every form that asked it, and Plato sends them." : "These wait for you on the job site."}</span>
        </div>
      </section>
      {q && <Ask key={q.key} q={q} k={done + 1} n={done + left} onDone={() => setDone((d) => d + 1)} />}
      {r.site.total > 0 && (
        <section aria-label="Waiting for you on the job site" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h2 style={{ fontSize: 15, fontWeight: 800 }}>{plural(r.site.total, "job")} need you on the job site</h2>
          <ul className="list">
            {r.site.items.map((j) => (
              <SiteRow key={j.item_id} job={j} />
            ))}
          </ul>
          {r.site.total > r.site.items.length && <span className="ap-sub">and {r.site.total - r.site.items.length} more in the extension</span>}
        </section>
      )}
    </>
  )
}

function Ask({ q, k, n, onDone }: { q: Round["questions"]["items"][number]; k: number; n: number; onDone: () => void }) {
  const [value, setValue] = useState<string | string[]>(q.suggested ? (q.type === "multi" ? [q.suggested] : q.suggested) : "")
  const [busy, setBusy] = useState<"answer" | "skip" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const text = (Array.isArray(value) ? value.join(", ") : value).trim()
  const jobs = q.asked_by.length
  async function send(kind: "answer" | "skip") {
    setBusy(kind)
    setError(null)
    try {
      await (kind === "answer" ? answerRound(q.key, text) : skipRound(q.key))
      onDone()
      applicationsChanged()
    } catch (e) {
      setError(errorText(e, "Could not save that. Try again."))
      setBusy(null)
    }
  }
  return (
    <form className="card ap-in" aria-label={`Question ${k} of ${n}`} onSubmit={(e) => (e.preventDefault(), void send("answer"))} style={{ display: "flex", flexDirection: "column", gap: 12, padding: 18 }}>
      <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0A57B8" }}>
        Question {k} of {n}
      </span>
      <Field q={{ ...q, id: `round-${k}` }} value={value} onChange={setValue} />
      <span className="ap-sub" style={{ fontSize: 13 }}>
        Asked by {names(q.asked_by)}
      </span>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
        <button type="submit" className="btn btn-p sm" disabled={!text || !!busy}>
          {busy === "answer" && <LoaderCircle size={15} className="spin" aria-hidden />}
          {jobs > 1 ? `Answer for all ${jobs}` : "Answer"}
        </button>
        <button type="button" className="lk2 quiet" disabled={!!busy} onClick={() => void send("skip")}>
          {jobs > 1 ? `Skip these ${jobs} jobs` : "Skip this job"}
        </button>
      </div>
      <small style={{ fontSize: 12.5, color: "#4A5B73" }}>Plato saves your answer, so no form asks you this again.</small>
      {error && (
        <p role="alert" className="ap-err">
          {error}
        </p>
      )}
    </form>
  )
}

function SiteRow({ job }: { job: Round["site"]["items"][number] }) {
  const [note, setNote] = useState<string | null>(null)
  const open = async () => {
    const r = await askExtension({ type: "plato:show-item", itemId: job.item_id })
    setNote(r?.installed && !r.error ? null : "Open the Plato extension in the Chrome where this batch ran.")
  }
  return (
    <li className="arow" style={{ flexWrap: "wrap" }}>
      <CompanyTile name={job.company} logo={job.logo} domain={job.domain} />
      <span style={{ flex: "1 1 200px", minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        <span className="ttl ell">{job.title}</span>
        <span className="cmp">{job.text}</span>
      </span>
      <button type="button" className="btn btn-s sm" onClick={() => void open()}>
        Open in the extension
      </button>
      {note && (
        <span role="status" className="ap-sub" style={{ flexBasis: "100%" }}>
          {note}
        </span>
      )}
    </li>
  )
}
