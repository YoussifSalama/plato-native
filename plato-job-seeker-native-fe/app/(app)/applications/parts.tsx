"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, Check, FileText, LoaderCircle, RotateCcw, X } from "lucide-react"
import { CompanyTile } from "@/components/board-ui"
import { askExtension } from "@/components/extension-auto-link"
import { getApplicationResume } from "@/lib/jobs/api"
import { applicationHref } from "@/lib/jobs/application-status"
import { getCareerResume } from "@/lib/career/api"
import { answerItem, applicationsChanged, continueItem, errorText, getFieldShot, settleItem, skipItem, type AppRow, type AskQuestion, type Need, type Stage } from "@/lib/applications/api"
import { checkLocal } from "@/lib/applications/answer-rules"
import "./applications.css"

// The pieces Applications (4a), Plato at work (3b) and the pages around them share: a job's head, its one question, and
// the details drawer.

export const day = (iso: string) => {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? "Today" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) })
}
export const TONE: Record<Stage, string> = { sent: "t-sent", working: "t-now", needs: "t-need", ready: "t-ready", tailoring: "t-wait", failed: "t-bad", skipped: "t-wait", cancelled: "t-wait" }

export function JobHead({ row, size }: { row: AppRow; size?: number }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: size ? 14 : 12, minWidth: 0 }}>
      <CompanyTile name={row.company} logo={row.logo} domain={row.domain} style={size ? { width: size, height: size } : undefined} />
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        <span className="ttl ell" title={row.title}>
          {row.title}
        </span>
        <span className="cmp ell">{[row.company, row.location?.split(",")[0]].filter(Boolean).join(" · ")}</span>
      </span>
    </span>
  )
}

// The tailored CV as a PDF in a new tab. The tab opens inside the click, so the browser does not block it.
export async function openCv(row: Pick<AppRow, "resume" | "application_id">) {
  const tab = window.open("", "_blank")
  try {
    const url = row.resume ? URL.createObjectURL(await getCareerResume(row.resume.id)) : await getApplicationResume(row.application_id!)
    if (tab) tab.location.href = url
  } catch (e) {
    tab?.close()
    throw e
  }
}

/** Which form field the question is about: in words, and its picture in its place on the form (a thumbnail that opens
 * larger). A picture not there (not taken, or deleted once answered) shows nothing. */
export function FieldWhere({ q }: { q: Pick<AskQuestion, "place" | "shot" | "label"> }) {
  const [src, setSrc] = useState<string | null>(null)
  const big = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!q.shot) return
    let url: string | null = null
    let live = true
    getFieldShot(q.shot)
      .then((u) => (live ? setSrc((url = u)) : URL.revokeObjectURL(u)))
      .catch(() => undefined)
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [q.shot])
  if (!q.place && !src) return null
  return (
    <div className="qwhere">
      {q.place && <small>{q.place}</small>}
      {src && (
        <>
          <button type="button" className="qshot" onClick={() => big.current?.showModal()} aria-label="See the field on the form, larger">
            {/* eslint-disable-next-line @next/next/no-img-element -- a private blob URL, not an optimisable asset */}
            <img src={src} alt={`The field on the form: ${q.place ?? q.label}`} />
          </button>
          <dialog ref={big} className="qshot-big" onClick={(e) => e.target === big.current && big.current?.close()} aria-label="The field on the form">
            {/* eslint-disable-next-line @next/next/no-img-element -- a private blob URL */}
            <img src={src} alt={`The field on the form: ${q.place ?? q.label}`} />
            <button type="button" className="btn sm" onClick={() => big.current?.close()} autoFocus>
              <X size={15} aria-hidden /> Close
            </button>
          </dialog>
        </>
      )}
    </div>
  )
}

// The input the form's field wants: a number box, a date picker, an email/web/phone box.
const INPUT = { number: { type: "text", inputMode: "decimal" }, date: { type: "date" }, email: { type: "email" }, url: { type: "url" }, phone: { type: "tel" } } as const

/** One question: the right input for what the field accepts, and why the answer did not fit (`error`). */
export function Field({ q, value, onChange, error }: { q: AskQuestion; value: string | string[]; onChange: (v: string | string[]) => void; error?: string | null }) {
  const picked = Array.isArray(value) ? value : value ? [value] : []
  const [other, setOther] = useState(false)
  const id = `q-${q.id}`
  const options = q.type === "boolean" ? ["Yes", "No"] : (q.options ?? [])
  const label = (
    <>
      {q.label}
      {q.required === false && <span style={{ fontWeight: 500, color: "#4A5B73" }}> (optional)</span>}
    </>
  )
  if (q.type === "text" || q.type === "textarea")
    return (
      <div className="q">
        <label htmlFor={id}>{label}</label>
        <FieldWhere q={q} />
        {q.why && <small>{q.why}</small>}
        {q.type === "text" ? (
          <input id={id} className="inp" {...(q.input && INPUT[q.input])} {...(q.input === "date" && { min: q.min, max: q.max })} maxLength={q.maxLength ?? 1000} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} value={picked[0] ?? ""} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <textarea id={id} className="inp" maxLength={q.maxLength ?? 1000} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} value={picked[0] ?? ""} onChange={(e) => onChange(e.target.value)} />
        )}
        {error && (
          <p id={`${id}-err`} role="alert" className="ap-err">
            {error}
          </p>
        )}
      </div>
    )
  const multi = q.type === "multi"
  return (
    <div className="q">
      <span className="ql" id={id}>
        {label}
      </span>
      <FieldWhere q={q} />
      {q.why && <small>{q.why}</small>}
      <div role={multi ? "group" : "radiogroup"} aria-labelledby={id} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {options.map((o) => {
          const on = picked.includes(o)
          return (
            <button key={o} type="button" className="pk" role={multi ? "checkbox" : "radio"} aria-checked={on} onClick={() => (setOther(false), onChange(multi ? (on ? picked.filter((x) => x !== o) : [...picked, o]) : o))}>
              {o}
            </button>
          )
        })}
        {q.other && (
          <button type="button" className="pk" role={multi ? "checkbox" : "radio"} aria-checked={other} onClick={() => (setOther(true), onChange(""))}>
            Something else
          </button>
        )}
      </div>
      {other && <input className="inp" aria-label={`${q.label}: your answer`} maxLength={q.maxLength ?? 1000} value={picked[0] ?? ""} onChange={(e) => onChange(e.target.value)} autoFocus />}
      {error && (
        <p role="alert" className="ap-err">
          {error}
        </p>
      )}
    </div>
  )
}

// What the form asked, answered here: saved for later forms too, and the browser carries on with it.
function AskForm({ row, onDone, small }: { row: AppRow; onDone: () => void; small?: boolean }) {
  const qs = row.need?.questions ?? []
  const [vals, setVals] = useState<Record<string, string | string[]>>(() => Object.fromEntries(qs.flatMap((q) => (q.suggested ? [[q.id, q.type === "multi" ? [q.suggested] : q.suggested]] : []))))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const text = (q: AskQuestion) => {
    const v = vals[q.id]
    return (Array.isArray(v) ? v.join(", ") : (v ?? "")).trim()
  }
  const [bad, setBad] = useState<Record<string, string>>({})
  const missing = qs.some((q) => q.required !== false && !text(q)) || !qs.some(text)
  async function save() {
    // the free checks first: a wrong kind of answer never leaves the page
    const checked = qs.map((q) => [q, checkLocal(q, text(q))] as const)
    const wrong = Object.fromEntries(checked.flatMap(([q, c]) => (c.ok ? [] : [[q.id, c.error]])))
    setBad(wrong)
    if (Object.keys(wrong).length) return
    setBusy(true)
    setError(null)
    try {
      await answerItem(row.item_id!, checked.flatMap(([q, c]) => (c.ok && c.value ? [{ id: q.id, value: c.value }] : [])))
      applicationsChanged()
      onDone()
    } catch (e) {
      setError(errorText(e, "Could not save your answer. Try again."))
      setBusy(false)
    }
  }
  const one = small && qs.length === 1 ? qs[0] : null
  const button = (
    <button type="submit" className="btn btn-p sm" disabled={missing || busy} style={one?.type === "text" ? undefined : { width: "100%" }}>
      {busy && <LoaderCircle size={15} className="spin" aria-hidden />}
      Save and send
    </button>
  )
  return (
    <form onSubmit={(e) => (e.preventDefault(), void save())} style={{ display: "flex", flexDirection: "column", gap: small ? 8 : 16 }}>
      {one?.type === "text" ? (
        // The board's one-line question: the box and the button side by side.
        <>
          <label className="asks" htmlFor={`one-${row.key}`}>
            {one.label}
          </label>
          <FieldWhere q={one} />
          <div style={{ display: "flex", gap: 8 }}>
            <input id={`one-${row.key}`} className="inp" style={{ flex: 1, height: 38 }} {...(one.input && INPUT[one.input])} {...(one.input === "date" && { min: one.min, max: one.max })} maxLength={one.maxLength ?? 1000} aria-invalid={!!bad[one.id]} value={text(one) && !Array.isArray(vals[one.id]) ? (vals[one.id] as string) : ""} onChange={(e) => setVals({ [one.id]: e.target.value })} placeholder="Type your answer" />
            {button}
          </div>
          {bad[one.id] && (
            <p role="alert" className="ap-err">
              {bad[one.id]}
            </p>
          )}
        </>
      ) : (
        <>
          {qs.map((q) => (
            <Field key={q.id} q={q} value={vals[q.id] ?? ""} error={bad[q.id]} onChange={(v) => setVals((s) => ({ ...s, [q.id]: v }))} />
          ))}
          {button}
        </>
      )}
      {error && (
        <p role="alert" className="ap-err">
          {error}
        </p>
      )}
    </form>
  )
}

/** The one quick step that is asked of the seeker: the question itself, or the button that gets them to it. */
export function NeedStep({ row, onOpen, onDone, small }: { row: AppRow; onOpen?: () => void; onDone: () => void; small?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const need = row.need
  if (!need) return null
  if (row.answered)
    return (
      <span className="asks" style={{ display: "flex", gap: 8, color: "#0F5E3A", fontWeight: 600 }}>
        <Check size={16} strokeWidth={2.6} aria-hidden style={{ flex: "none", marginTop: 1 }} />
        Saved. Plato carries on as soon as Chrome is open.
      </span>
    )
  const qs = need.questions?.length ?? 0
  if (need.kind === "ask" && row.item_id && qs) {
    if (!small || qs === 1) return <AskForm key={need.questions!.map((q) => q.id).join()} row={row} onDone={onDone} small={small} />
    return (
      <>
        <span className="asks">{qs} quick questions from the form</span>
        <button type="button" className="btn btn-p sm" style={{ width: "100%" }} onClick={onOpen}>
          Answer and send
        </button>
      </>
    )
  }
  // Plato's own worker: its window or its questions are on the application's page.
  if (!row.item_id)
    return (
      <>
        <span className="asks">{need.text}</span>
        <Link href={`${applicationHref(row.application_id!)}#review`} className="btn btn-p sm" style={{ width: "100%" }}>
          {need.kind === "captcha" ? "Finish the check" : "Answer and send"}
        </Link>
      </>
    )
  if (need.kind === "verify") {
    const settle = async (sent: boolean) => {
      setBusy(String(sent))
      setNote(null)
      try {
        await settleItem(row.item_id!, sent)
        applicationsChanged()
        onDone()
      } catch (e) {
        setNote(errorText(e, "Could not save that. Try again."))
        setBusy(null)
      }
    }
    return (
      <>
        <span className="asks">
          The site never confirmed this one. Was it sent?{" "}
          {row.url && (
            <a href={row.url} target="_blank" rel="noreferrer" style={{ fontWeight: 700 }}>
              Check the site
            </a>
          )}
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          {[true, false].map((v) => (
            <button key={String(v)} type="button" className={`btn sm ${v ? "btn-p" : "btn-s"}`} style={{ flex: 1 }} disabled={!!busy} onClick={() => void settle(v)}>
              {busy === String(v) && <LoaderCircle size={15} className="spin" aria-hidden />}
              {v ? "Yes, it was sent" : "No, it wasn't"}
            </button>
          ))}
        </div>
        {note && (
          <p role="alert" className="ap-err">
            {note}
          </p>
        )}
      </>
    )
  }
  return <GoOn row={row} need={need} onOpen={onOpen} onDone={onDone} small={small} />
}

// Stopped for anything but a question: go on from here (the browser that holds the job does it), look at its page, or
// let it go. A human check and a sign-in are done on the job's own page first.
function GoOn({ row, need, onOpen, onDone, small }: { row: AppRow; need: Need; onOpen?: () => void; onDone: () => void; small?: boolean }) {
  const [busy, setBusy] = useState<"go" | "skip" | "chrome" | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const act = async (kind: "go" | "skip") => {
    setBusy(kind)
    setError(null)
    try {
      await (kind === "skip" ? skipItem(row.item_id!) : continueItem(row.item_id!, need.kind === "review" || undefined))
      applicationsChanged()
      onDone()
    } catch (e) {
      setError(errorText(e, "Could not save that. Try again."))
    }
    setBusy(null)
  }
  const show = async () => {
    setBusy("chrome")
    const r = await askExtension({ type: "plato:show-item", itemId: row.item_id! })
    setBusy(null)
    setNote(r?.installed && !r.error ? null : "Open the Plato extension in the Chrome where this application is running. Its tab is there.")
  }
  const review = need.kind === "review"
  if (review && small)
    return (
      <>
        <span className="asks">{need.text}</span>
        <button type="button" className="btn btn-p sm" style={{ width: "100%" }} onClick={onOpen}>
          Check and send
        </button>
      </>
    )
  const onSite = need.kind === "captcha" || need.kind === "site"
  const go = (
    <button key="go" type="button" className={`btn sm ${onSite ? "btn-s" : "btn-p"}`} style={{ flex: "1 1 auto" }} disabled={!!busy} onClick={() => void act("go")}>
      {busy === "go" && <LoaderCircle size={15} className="spin" aria-hidden />}
      {review ? "Send it" : onSite ? "I did it, continue" : "Try again"}
    </button>
  )
  const page = (
    <button key="page" type="button" className={`btn sm ${onSite ? "btn-p" : "btn-s"}`} style={{ flex: "1 1 auto" }} disabled={!!busy} onClick={() => void show()}>
      {review ? "Change something" : "Open its page"}
    </button>
  )
  return (
    <>
      <span className="asks">{need.text}</span>
      {review && (need.review?.fields.length ? <Filled fields={need.review.fields} /> : <span className="asks">Plato has no list of what it filled. Open its page and check the form before you send it.</span>)}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{onSite ? [page, go] : [go, page]}</div>
      {!small && (
        <button type="button" className="lk2 quiet" style={{ alignSelf: "flex-start" }} disabled={!!busy} onClick={() => void act("skip")}>
          Skip this job
        </button>
      )}
      {note && (
        <span role="status" className="asks" style={{ color: "#4A5B73" }}>
          {note}
        </span>
      )}
      {error && (
        <p role="alert" className="ap-err">
          {error}
        </p>
      )}
    </>
  )
}

// What Plato put on the form, to check before it is sent. Amber = guessed, or not found in the seeker's own details.
function Filled({ fields }: { fields: NonNullable<Need["review"]>["fields"] }) {
  return (
    <dl style={{ margin: 0, display: "flex", flexDirection: "column", gap: 10, maxHeight: 360, overflowY: "auto", overscrollBehavior: "contain" }}>
      {fields.map((f, i) => (
        <div key={`${f.label}-${i}`} style={{ minWidth: 0, overflowWrap: "anywhere" }}>
          <dt style={{ fontSize: 12.5, color: "#4A5B73" }}>
            {f.label}
            {f.status !== "ok" && <b style={{ color: "#8A5200" }}> · {f.status === "guess" ? "Guessed" : "Not verified"}</b>}
          </dt>
          <dd style={{ margin: 0, fontSize: 14, fontWeight: 600, whiteSpace: "pre-line" }}>{f.value || "Left empty"}</dd>
        </div>
      ))}
    </dl>
  )
}

type Mark = "done" | "now" | "need" | "todo" | "bad"
export function stepsFor(row: AppRow): { label: string; sub: string; mark: Mark }[] {
  const own = row.resume_choice === "profile" || row.cv_sent === "profile"
  const s = row.stage
  const over = s === "failed" || s === "skipped"
  const cvReady = s !== "tailoring"
  const filling = s === "working" || s === "needs"
  const sending = filling && row.percent >= 95
  return [
    { label: "Found the job", sub: "It matched your profile", mark: "done" },
    own
      ? { label: "Your Master resume", sub: "Sent as it is, unchanged", mark: "done" }
      : cvReady && (row.resume || row.cv_sent || filling || s === "sent")
        ? { label: "Tailored your CV", sub: s === "ready" && row.step.includes("OK") ? "Ready. Waiting for your OK" : "Matched to what the job asks for", mark: s === "ready" && row.step.includes("OK") ? "need" : "done" }
        : { label: "Tailor your CV", sub: over ? "Not made" : row.percent >= 35 ? "Working on it now" : "Next in line", mark: !over && row.percent >= 35 ? "now" : "todo" },
    over
      ? { label: s === "skipped" ? "Skipped" : "Didn't go through", sub: row.error ?? "Plato could not finish this one.", mark: "bad" }
      : { label: "Filled the form", sub: s === "sent" || sending ? "Every question answered" : s === "needs" ? (row.answered ? "Your answer is saved" : "Waiting for you: one quick step") : s === "working" ? `${row.step} now` : "After the CV", mark: s === "sent" || sending ? "done" : s === "needs" ? "need" : s === "working" ? "now" : "todo" },
    { label: s === "sent" ? `Sent to ${row.company}` : `Send to ${row.company}`, sub: s === "sent" ? (day(row.at) === "Today" ? "Today" : `On ${day(row.at)}`) : over ? "Not sent" : s === "needs" && sending ? "Waiting for you" : sending ? "Working on it now" : "Last step", mark: s === "sent" ? "done" : sending ? (s === "needs" ? "need" : "now") : "todo" },
  ]
}

export function Steps({ row }: { row: AppRow }) {
  return (
    <ol className="steps">
      {stepsFor(row).map((t) => (
        <li key={t.label} className={`st ${t.mark}`}>
          <span className="sd" aria-hidden="true">
            {t.mark === "done" ? <Check size={14} strokeWidth={3} /> : t.mark === "bad" ? <X size={13} strokeWidth={3} /> : null}
          </span>
          <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <b>{t.label}</b>
            <span className="ss">{t.sub}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

/** What Plato did for one job, and the one thing to do next (board 4a's drawer). `row` null = closed. */
export function DetailsDrawer({ row, onClose, onRetry }: { row: AppRow | null; onClose: () => void; onRetry?: (row: AppRow) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [last, setLast] = useState(row) // kept on screen while it slides out
  if (row && row !== last) setLast(row)
  const open = !!row
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} className="pb pb-apps ap-dr" aria-label="Application details" onCancel={(e) => (e.preventDefault(), onClose())} onClick={(e) => e.target === ref.current && onClose()}>
      {last && <DrawerBody key={last.key} row={last} onClose={onClose} onRetry={onRetry} />}
    </dialog>
  )
}

function DrawerBody({ row, onClose, onRetry }: { row: AppRow; onClose: () => void; onRetry?: (row: AppRow) => void }) {
  const [error, setError] = useState<string | null>(null)
  const over = row.stage === "failed" || row.stage === "skipped"
  const canOpenCv = row.cv_sent !== "profile" && row.resume_choice !== "profile" && (!!row.resume || (row.cv_sent === "tailored" && !!row.application_id))
  return (
    <div className="in">
      <div style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
        <CompanyTile name={row.company} logo={row.logo} domain={row.domain} style={{ width: 48, height: 48, borderRadius: 12 }} />
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, lineHeight: 1.3, overflowWrap: "anywhere" }}>{row.title}</h2>
          <span style={{ fontSize: 14, color: "#4A5B73" }}>{[row.company, row.location].filter(Boolean).join(" · ")}</span>
        </div>
        <button type="button" className="x" onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
      </div>
      <span className={`chip ${row.stage === "needs" ? "t-ready" : TONE[row.stage]}`} style={{ alignSelf: "flex-start", fontSize: 13, padding: "5px 12px" }}>
        {row.stage === "sent" ? (day(row.at) === "Today" ? "Sent today" : `Sent on ${day(row.at)}`) : row.step}
      </span>
      {row.code && !row.need && (
        <p className="ap-sub" style={{ margin: 0 }}>
          Error code <code style={{ userSelect: "all", fontWeight: 700 }}>{row.code}</code>
        </p>
      )}
      {row.need && (
        <section style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16, borderRadius: 16, background: "#F0F6FE", border: "1px solid #C9DCF5" }}>
          {row.round_questions && row.item_id ? (
            // its questions are answered in the box on Applications (with Plato's check), this job's on their own
            <>
              <span className="asks">{row.round_questions === 1 ? "1 question from its form is waiting for you." : `${row.round_questions} questions from its form are waiting for you.`}</span>
              <Link href={`/applications?job=${encodeURIComponent(row.item_id)}`} className="btn btn-p sm" style={{ width: "100%" }} onClick={onClose}>
                Answer this job&apos;s questions
              </Link>
            </>
          ) : (
            <NeedStep row={row} onDone={onClose} />
          )}
        </section>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <span className="eyebrow">What Plato did</span>
        <Steps row={row} />
      </div>
      {error && (
        <p role="alert" className="ap-err">
          {error}
        </p>
      )}
      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 10 }}>
        {over && onRetry && row.failure_kind !== "closed" && (
          <button type="button" className="btn btn-p" onClick={() => onRetry(row)}>
            <RotateCcw size={16} aria-hidden />
            {row.stage === "skipped" && row.failure_kind === "ineligible" ? "Apply anyway" : "Try again"}
          </button>
        )}
        {canOpenCv && (
          <button type="button" className="btn btn-s" onClick={() => (setError(null), void openCv(row).catch(() => setError("The CV could not be opened. Try again.")))}>
            <FileText size={16} aria-hidden />
            {row.stage === "sent" ? "Open the CV that was sent" : "Open your tailored CV"}
          </button>
        )}
        <div style={{ display: "flex", gap: 10 }}>
          {row.url && (
            <a className="btn btn-s" style={{ flex: 1 }} href={row.url} target="_blank" rel="noreferrer">
              Open the job post
            </a>
          )}
          {row.application_id && (
            <Link className="btn btn-s" style={{ flex: 1 }} href={applicationHref(row.application_id)}>
              See everything
            </Link>
          )}
        </div>
      </div>
    </div>
  )
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (total <= size) return null
  return (
    <nav className="pager" aria-label="Pages">
      <span>
        {page * size + 1}–{Math.min(total, (page + 1) * size)} of {total}
      </span>
      <button type="button" className="pg" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}>
        ‹
      </button>
      <button type="button" className="pg" aria-label="Next page" disabled={(page + 1) * size >= total} onClick={() => onPage(page + 1)}>
        ›
      </button>
    </nav>
  )
}

export function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" className="card ap-in" style={{ alignItems: "center", textAlign: "center", padding: 32 }}>
      <b style={{ fontSize: 16 }}>This page could not load</b>
      <span className="ap-sub">{text}</span>
      <button type="button" className="btn btn-s" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

export function Empty({ icon, title, text, href, cta }: { icon: ReactNode; title: string; text: string; href: string; cta: string }) {
  return (
    <section className="card ap-in" style={{ minHeight: "calc(100dvh - 240px)" }}>
      <div className="none">
        <span className="ni" aria-hidden="true" style={{ background: "#E8F1FC", color: "#0A57B8" }}>
          {icon}
        </span>
        <b>{title}</b>
        <span className="nt">{text}</span>
        <Link href={href} data-tour="applications-find-jobs" className="btn btn-p" style={{ marginTop: 6 }}>
          {cta}
          <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
    </section>
  )
}
