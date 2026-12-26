"use client"

import { useState } from "react"
import { AlertTriangle, Check, LoaderCircle } from "lucide-react"
import { usePoll } from "@/lib/use-poll"
import { checkLocal } from "@/lib/applications/answer-rules"
import { answerRoundAll, applicationsChanged, errorText, getRound, skipRound, type Round, type RoundJob, type RoundQuestion, type RoundResult } from "@/lib/applications/api"
import { Field } from "./parts"

// The extension's batch is over: what it sent, and each question once for every form that asked it.
// The jobs stopped for anything else are the Needs you cards. Shows nothing while a batch still runs (the server holds its questions back until then).
// The questions on screen are answered together and sent once: checked here first (the kind of answer the field takes),
// then by Plato for every form in one go. An answer that did not fit comes back as the same question, with why.
const TAKE = 10
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const names = (jobs: RoundJob[]) => {
  const n = [...new Set(jobs.map((j) => j.company || j.title))]
  return n.length <= 2 ? n.join(" and ") : `${n.slice(0, 2).join(", ")} and ${n.length - 2} more`
}
const flat = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(", ") : (v ?? "")).trim()

export function RoundBox() {
  const { data: r } = usePoll<Round>("round", () => getRound(0, TAKE), () => 30_000)
  const [vals, setVals] = useState<Record<string, string | string[]>>({})
  const [bad, setBad] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ jobs: number; fixed: RoundResult["fixed"]; wrong: number } | null>(null)
  if (!r?.finished) return null
  const qs = r.questions.items
  const left = r.questions.total
  const value = (q: RoundQuestion) => vals[q.key] ?? (q.suggested && !q.alert ? (q.type === "multi" ? [q.suggested] : q.suggested) : "")
  const typed = qs.filter((q) => flat(value(q)))

  async function sendAll() {
    // the free checks first: nothing leaves the page until every typed answer is the kind its field takes
    const checked = typed.map((q) => [q, checkLocal(q, flat(value(q)))] as const)
    const wrong = Object.fromEntries(checked.flatMap(([q, c]) => (c.ok ? [] : [[q.key, c.error]])))
    setBad(wrong)
    if (Object.keys(wrong).length) return
    setBusy("send")
    setError(null)
    try {
      const res = await answerRoundAll(checked.map(([q, c]) => ({ key: q.key, value: c.ok ? c.value : "" })))
      if (!res.checked) setBad(Object.fromEntries(res.invalid.map((x) => [x.key, x.error])))
      else {
        setSent({ jobs: res.results.reduce((n, x) => n + x.sent, 0), fixed: res.results.flatMap((x) => x.fixed), wrong: res.results.filter((x) => x.verdict === "wrong").length })
        // the wrong ones come back with the poll, their alert on; their old text is cleared for the new answer
        setVals((s) => Object.fromEntries(Object.entries(s).filter(([k]) => !res.results.some((x) => x.key === k))))
        applicationsChanged()
      }
    } catch (e) {
      setError(errorText(e, "Could not save your answers. Try again."))
    }
    setBusy(null)
  }
  async function skip(q: RoundQuestion) {
    setBusy(q.key)
    setError(null)
    try {
      await skipRound(q.key)
      applicationsChanged()
    } catch (e) {
      setError(errorText(e, "Could not skip that. Try again."))
    }
    setBusy(null)
  }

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
          <span>{left ? "One answer goes to every form that asked it. Keep the Plato extension open in Chrome and it sends them." : "What is left is under Needs you: finish it here or in the Plato extension."}</span>
        </div>
      </section>
      {sent && (
        <div role="status" className="ap-sub" style={{ display: "flex", flexDirection: "column", gap: 4, color: "#0F5E3A" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
            <Check size={16} strokeWidth={2.6} aria-hidden />
            {sent.jobs ? `Saved for ${plural(sent.jobs, "job")}. Open the Plato extension in Chrome and it sends them; nothing is sent while it is closed.` : "Saved."}
          </span>
          {sent.fixed.map((f) => (
            <span key={f.item_id + f.value} style={{ color: "#4A5B73" }}>
              {f.job ? `${f.job}: ` : ""}Plato wrote it as “{f.value}” to fit that form.
            </span>
          ))}
          {sent.wrong > 0 && <span style={{ color: "#8A4B00" }}>{plural(sent.wrong, "answer")} did not fit. See below why, and answer again.</span>}
        </div>
      )}
      {qs.length > 0 && (
        <form className="card ap-in" aria-label="Questions from the forms" onSubmit={(e) => (e.preventDefault(), void sendAll())} style={{ display: "flex", flexDirection: "column", gap: 18, padding: 18 }}>
          {qs.map((q, i) => (
            <div key={q.key} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0A57B8" }}>
                Question {i + 1} of {left}
              </span>
              {q.alert && (
                <p role="alert" style={{ display: "flex", gap: 8, margin: 0, padding: "8px 10px", borderRadius: 8, background: "#FFF6E5", color: "#6B3A00", fontSize: 13.5 }}>
                  <AlertTriangle size={16} aria-hidden style={{ flex: "none", marginTop: 2 }} />
                  <span>
                    Your answer{q.alert.answer ? ` “${q.alert.answer}”` : ""} didn&apos;t fit because {q.alert.reason.replace(/\.$/, "")}.{q.alert.suggestion && ` Suggestion: ${q.alert.suggestion}`}
                    {q.alert.last && " Your next answer is used as you type it, or skip this job."}
                  </span>
                </p>
              )}
              <Field q={{ ...q, id: `round-${i}` }} value={value(q)} error={bad[q.key]} onChange={(v) => setVals((s) => ({ ...s, [q.key]: v }))} />
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
                <span className="ap-sub" style={{ fontSize: 13 }}>
                  Asked by {names(q.asked_by)}
                </span>
                <button type="button" className="lk2 quiet" disabled={!!busy} onClick={() => void skip(q)}>
                  {busy === q.key && <LoaderCircle size={14} className="spin" aria-hidden />}
                  {q.asked_by.length > 1 ? `Skip these ${q.asked_by.length} jobs` : "Skip this job"}
                </button>
              </div>
            </div>
          ))}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            <button type="submit" className="btn btn-p sm" disabled={!typed.length || !!busy}>
              {busy === "send" && <LoaderCircle size={15} className="spin" aria-hidden />}
              {typed.length > 1 ? `Send ${typed.length} answers` : "Send answer"}
            </button>
            <small style={{ fontSize: 12.5, color: "#4A5B73" }}>Plato checks each answer against its form and saves it, so no form asks you this again.</small>
          </div>
          {error && (
            <p role="alert" className="ap-err">
              {error}
            </p>
          )}
        </form>
      )}
    </>
  )
}
