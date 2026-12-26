"use client"

import Image from "next/image"
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Check, Copy, Loader2, Lock, MoreVertical, MousePointer2, Pin, Puzzle, Star, TriangleAlert, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { FormSelect } from "@/components/form-select"
import { InfoTip } from "@/components/info-tip"
import { getExtensionProgress, getExtensionSettings, saveResumeMode, startPairing, type PairingCode, type ResumeMode, type SubmitMode } from "@/lib/extension/api"
import { cn } from "cn"
import { getIntake, queueForExtension, saveIntake, type IntakeItem } from "@/lib/jobs/api"
import { createApplyBatch, NotStarted } from "@/lib/extension/api"
import { askExtension } from "@/components/extension-auto-link"
import { reportStrengthChanged } from "@/lib/profile-strength"

// "Apply with Plato": first the seeker picks how (owner, 2026-11-18):
//  - Apply now: the jobs are queued and the extension is told to start them as a batch at once (it opens its panel
//    when Chrome lets it; otherwise the seeker clicks the Plato icon and it starts by itself);
//  - Mark to apply via extension: the jobs are only queued, ticked in the panel for the seeker to start there.
// Nothing is applied from the web; the extension does the applying. Not linked yet: the same 3 connect steps.
// `resumes`: per job, chosen on the review screen (their own CV, or the approved tailored one).
// `reapply`: how many of these Plato already marked as sent; picking them again is the seeker's call.
// `submit`: the Submit choice made in the apply modal; it goes on every batch made from here.
type Req = { top?: number; jobIds?: string[]; threadId?: string; resumes?: Record<string, "profile" | "tailored">; resume?: ResumeMode; reapply?: number; submit?: SubmitMode }
type Mode = "now" | "mark"

const STEPS = ["Open extension", "Enter code", "Start applying"]
const LINK_STEPS = ["Open extension", "Enter code", "Connected"]

// `start`: the seeker already chose on the Jobs page (board 2c), so go straight to linking the browser and starting.
export function ExtensionApplyModal({ open, count, req, onClose, start }: { open: boolean; count: number; req: Req; onClose: () => void; start?: Mode }) {
  return <Shell open={open} onClose={onClose}>{open && <Content count={count} req={req} onClose={onClose} start={start} />}</Shell>
}

// "Connect Chrome" anywhere in the app (Profile strength, Settings, Home next steps, the extension's own
// "Get my code from Plato"): any link to `?connect=chrome` opens this, the same steps without queueing jobs.
export const CONNECT_HREF = "?connect=chrome"
export function ExtensionConnectHost() {
  const params = useSearchParams()
  const router = useRouter()
  const path = usePathname()
  const open = params.get("connect") === "chrome"
  const close = () => {
    const q = new URLSearchParams(params.toString())
    q.delete("connect")
    router.replace(q.size ? `${path}?${q}` : path, { scroll: false })
    reportStrengthChanged() // the shell's Profile strength card reads the link again
  }
  return <Shell open={open} onClose={close}>{open && <Connect count={0} req={{}} mode="mark" onClose={close} linkOnly />}</Shell>
}

function Shell({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])
  return (
    <dialog ref={ref} onCancel={(e) => (e.preventDefault(), onClose())} onClick={(e) => e.target === ref.current && onClose()} className="m-auto max-h-[calc(100dvh-2rem)] w-[min(860px,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-2xl border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/40">
      {children}
    </dialog>
  )
}

// Mounted only while open, so every opening starts from fresh state.
function Content({ count, req, onClose, start }: { count: number; req: Req; onClose: () => void; start?: Mode }) {
  const [mode, setMode] = useState<Mode | null>(start ?? null)
  const [resume, setResume] = useState<ResumeMode | null>(null)
  const [prefsDone, setPrefsDone] = useState(prefsSeen)
  const prefsFinished = useCallback(() => (markPrefsSeen(), setPrefsDone(true)), [])
  if (!prefsDone && !start) return <ApplyPrefs onDone={prefsFinished} onClose={onClose} />
  // Resumes chosen per job already (Tailor & apply review): no question here.
  if (!mode) return <Choose count={count} reapply={req.reapply ?? 0} askResume={!req.resumes} onPick={(m, r) => (setResume(r), setMode(m))} onClose={onClose} />
  return <Connect count={count} req={resume ? { ...req, resume } : req} mode={mode} onClose={onClose} />
}

// "Apply preferences" (owner, 2026-11-21): the first Apply asks, once and optionally, the answers forms keep asking
// (preferred name, work setup, shifts, checks…) so the AI stops less to ask. They are the intake bank (apply_facts),
// the same answers as onboarding and Profile > Application answers. Personal ones stay there: forms offer "decline".
// ponytail: "seen" per browser; a server flag if seekers re-see it on every new device.
const PREFS_KEY = "plato.applyPrefsSeen"
const prefsSeen = () => {
  try {
    return localStorage.getItem(PREFS_KEY) === "1"
  } catch {
    return false
  }
}
const markPrefsSeen = () => {
  try {
    localStorage.setItem(PREFS_KEY, "1")
  } catch {
    /* asked again next time: harmless */
  }
}

function ApplyPrefs({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [qs, setQs] = useState<IntakeItem[] | null>(null)
  const [vals, setVals] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    getIntake()
      .then((all) => {
        const open = all.filter((q) => !q.sensitive && q.value === null)
        if (open.length) setQs(open)
        else onDone() // nothing left to ask
      })
      .catch(() => onDone()) // never block applying on this
  }, [onDone])
  const save = async () => {
    const facts = Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim()))
    if (!Object.keys(facts).length) return onDone()
    setSaving(true)
    setError(null)
    try {
      await saveIntake(facts)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.")
    } finally {
      setSaving(false)
    }
  }
  if (!qs) return <p className="flex items-center gap-2 p-7 text-sm text-text-secondary"><Loader2 className="size-4 animate-spin" />Loading…</p>
  const set = (k: string, v: string) => setVals((x) => ({ ...x, [k]: v }))
  return (
    <div className="flex max-h-[calc(100dvh-4rem)] flex-col gap-5 p-7">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-2xl font-bold">Apply preferences</h2>
          <p className="text-sm text-text-secondary">Optional. Forms keep asking these. Answer once and Plato fills them on every application, so it stops to ask you less. Change them any time in Profile, Application answers.</p>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1.5 text-text-secondary hover:bg-muted">
          <X className="size-5" />
        </button>
      </div>
      <div className="-mx-1 flex flex-col divide-y divide-divider overflow-y-auto px-1">
        {qs.map((q) => (
          <div key={q.key} className="grid grid-cols-1 items-center gap-2 py-2.5 sm:grid-cols-[1fr_minmax(0,1fr)]">
            <label htmlFor={`pref-${q.key}`} className="text-[15px] text-text-secondary">{q.question}</label>
            {q.options?.length ? (
              <FormSelect id={`pref-${q.key}`} label={q.question} value={vals[q.key] ?? ""} onChange={(v) => set(q.key, v)} options={q.options.map((o) => ({ value: o, label: o }))} optional />
            ) : q.type === "paragraph" ? (
              <Textarea id={`pref-${q.key}`} maxLength={1000} value={vals[q.key] ?? ""} onChange={(e) => set(q.key, e.target.value)} />
            ) : (
              <Input id={`pref-${q.key}`} type={q.type === "date" ? "date" : q.type === "number" ? "number" : "text"} maxLength={200} value={vals[q.key] ?? ""} onChange={(e) => set(q.key, e.target.value)} />
            )}
          </div>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" size="lg" disabled={saving} onClick={onDone}>Skip for now</Button>
        <Button type="button" size="lg" disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="size-4 animate-spin" />}Save and continue</Button>
      </div>
    </div>
  )
}

function Choose({ count, reapply, askResume, onPick, onClose }: { count: number; reapply: number; askResume: boolean; onPick: (m: Mode, r: ResumeMode | null) => void; onClose: () => void }) {
  const jobs = `${count} job${count === 1 ? "" : "s"}`
  // Asked on every Apply from the site (owner, 4 Dec), the last answer preselected, like the extension's own sheet.
  const [resume, setResume] = useState<ResumeMode>("profile")
  useEffect(() => {
    if (askResume) getExtensionSettings().then((s) => s.resumeMode && setResume(s.resumeMode)).catch(() => undefined)
  }, [askResume])
  const pick = (m: Mode) => {
    if (askResume) void saveResumeMode(resume).catch(() => undefined) // the extension's default from now on; the batch carries it anyway
    onPick(m, askResume ? resume : null)
  }
  const option = (value: ResumeMode, title: string, body: string) => (
    <button type="button" role="radio" aria-checked={resume === value} onClick={() => setResume(value)} className={cn("flex flex-1 flex-col items-start gap-0.5 rounded-xl border p-3.5 text-left transition-colors duration-200", resume === value ? "border-primary bg-primary-tint ring-1 ring-primary" : "bg-card hover:border-primary-line")}>
      <span className="font-semibold text-foreground">{title}</span>
      <span className="text-[13px] text-text-secondary">{body}</span>
    </button>
  )
  return (
    <div className="flex flex-col gap-5 p-7">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-2xl font-bold">Apply to {jobs}?</h2>
          <p className="text-sm text-text-secondary">Plato applies in your browser with the Plato extension. Start now, or keep them ticked in the extension for later.</p>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1.5 text-text-secondary hover:bg-muted">
          <X className="size-5" />
        </button>
      </div>
      {reapply > 0 && (
        <p role="note" className="flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {reapply === 1 ? "1 of these jobs is" : `${reapply} of these jobs are`} already marked as applied. Plato sends a new application if you go on: check the site or your email first if you are not sure.
        </p>
      )}
      {askResume && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-foreground">Resume to send</span>
          <div role="radiogroup" aria-label="Resume to send" className="flex flex-col gap-2 sm:flex-row">
            {option("profile", "My profile resume", "The CV on your profile, as it is.")}
            {option("tailored", "One built per job", "Plato tailors your CV to each job before applying.")}
          </div>
        </div>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" size="lg" onClick={() => pick("mark")}>Mark to apply via extension</Button>
        <Button type="button" size="lg" onClick={() => pick("now")}>Apply now</Button>
      </div>
    </div>
  )
}

// `linkOnly`: no jobs, just link this browser (Connect Chrome).
function Connect({ count, req, mode, onClose, linkOnly }: { count: number; req: Req; mode: Mode; onClose: () => void; linkOnly?: boolean }) {
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])
  const [jobIds, setJobIds] = useState<string[]>([]) // queued for the extension: what "Apply now" hands it
  const [started, setStarted] = useState(false) // the extension took the "Apply now"
  const [sentBefore, setSentBefore] = useState<string[]>([]) // refused as already sent: the seeker decides
  const [againBusy, setAgainBusy] = useState(false)
  // "Apply again anyway": queue the ones Plato marked as sent, with the seeker's explicit go-ahead.
  const applyAgain = async () => {
    setAgainBusy(true)
    try {
      const b = await createApplyBatch(sentBefore, req.resumes ?? (req.resume && Object.fromEntries(sentBefore.map((id) => [id, req.resume!]))) ?? undefined, true, undefined, req.submit)
      setQueued((q) => (q ?? 0) + b.items.length)
      setJobIds((ids) => [...ids, ...b.items.map((i) => i.job_id)])
      setSentBefore([])
    } catch (e) {
      setError(e instanceof NotStarted ? e.message : "Could not add those jobs. Try again.")
    } finally {
      setAgainBusy(false)
    }
  }
  const [queued, setQueued] = useState<number | null>(null)
  const [unsupported, setUnsupported] = useState(0) // jobs on sites the extension cannot apply on
  const [closed, setClosed] = useState(0) // postings taken down since Plato found them
  const [code, setCode] = useState<PairingCode | null>(null)
  const [left, setLeft] = useState(0)
  const [connected, setConnected] = useState(false)
  const [opened, setOpened] = useState(false)
  const [checking, setChecking] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  // "I opened it": check right now whether the extension is running, and say what to do if not.
  const checkOpened = async () => {
    setOpened(true)
    setChecking(true)
    setHint(null)
    try {
      if ((await getExtensionProgress()).online) return setConnected(true)
      setHint(code ? "Plato can't see the extension yet. In the extension, type the code on the right and press “Link this browser”. If it is already linked, just keep it open: this updates within a few seconds." : "Plato can't see the extension yet. Keep it open: this updates within a few seconds.")
    } catch {
      setHint("Could not check right now. Try again in a moment.")
    } finally {
      setChecking(false)
    }
  }
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // On open: tag the jobs, see whether a browser is already linked, otherwise get a code.
  const newCode = useCallback(async () => {
    try {
      const p = await startPairing()
      setCode(p)
      setCopied(false)
      setLeft(Math.max(0, Math.round((new Date(p.expires_at).getTime() - Date.now()) / 1000)))
    } catch {
      setError("Could not create a code. Try again in a minute.")
    }
  }, [])
  const reqKey = JSON.stringify(req)
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        if (linkOnly) {
          const linked = (await getExtensionProgress()).online
          if (!alive) return
          setConnected(linked)
          if (!linked) await newCode()
          return
        }
        const { resumes: chosen, resume, reapply, submit, ...queueReq } = JSON.parse(reqKey) as Req
        const r = await queueForExtension(queueReq)
        if (!alive) return
        // the modal's "Resume to send" for every job (top N is known only now)
        const resumes = chosen ?? (resume && Object.fromEntries((r.jobIds ?? []).map((id) => [id, resume])))
        // straight into the extension's queue: they show up in the panel as waiting jobs
        const b = r.jobIds?.length ? await createApplyBatch(r.jobIds, resumes || undefined, !!reapply, undefined, submit).catch((e) => { if (e instanceof NotStarted) throw e; return null }) : null
        if (!alive) return
        const sent = b?.rejected.filter((x) => x.reason === "applied").map((x) => x.job_id) ?? []
        setSentBefore(sent)
        const gone = b?.rejected.filter((x) => x.reason === "closed").map((x) => x.job_id) ?? []
        const short = b?.rejected.filter((x) => x.reason === "tokens").map((x) => x.job_id) ?? []
        setClosed(gone.length)
        setJobIds((r.jobIds ?? []).filter((id) => !sent.includes(id) && !gone.includes(id) && !short.includes(id)))
        const already = b?.rejected.filter((x) => x.reason === "duplicate").length ?? 0
        setQueued((b?.items.length ?? 0) + already)
        setUnsupported(b ? b.rejected.filter((x) => x.reason === "no_provider" || x.reason === "provider_blocked").length : 0)
        // a device row can outlive a removed extension: "connected" = it is running and talking to Plato now
        const linked = (await getExtensionProgress()).online
        if (!alive) return
        setConnected(linked)
        if (!linked) await newCode()
      } catch (e) {
        if (alive && e instanceof NotStarted) return close.current()
        if (alive) setError(linkOnly ? "Could not reach Plato. Try again in a moment." : "Could not add the jobs to your extension queue. Try again.")
      }
    })()
    return () => {
      alive = false
    }
  }, [reqKey, newCode, linkOnly])

  // "Apply now": tell the extension to start these jobs. Not installed or not linked yet: ask again every 3 s while
  // this is open, so installing / linking it now still starts the batch. Held while the seeker decides on the
  // ones already sent, so they join the same batch.
  useEffect(() => {
    if (mode !== "now" || !jobIds.length || started || sentBefore.length) return
    let alive = true
    const send = async () => {
      const r = await askExtension({ type: "plato:apply-now", jobIds })
      if (!alive || !r?.linked) return
      setStarted(true)
      setConnected(true) // the extension answered: it is linked here
    }
    void send()
    const id = setInterval(() => void send(), 3000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [mode, jobIds, started, sentBefore.length])

  // Countdown; an expired code is replaced. Poll for the browser linking itself.
  useEffect(() => {
    if (connected || !code) return
    const id = setInterval(async () => {
      const s = Math.max(0, Math.round((new Date(code.expires_at).getTime() - Date.now()) / 1000))
      setLeft(s)
      if (s === 0) return void newCode()
      if (s % 3 === 0) {
        try {
          if ((await getExtensionProgress()).online) setConnected(true)
        } catch {
          /* keep waiting */
        }
      }
    }, 1000)
    return () => clearInterval(id)
  }, [connected, code, newCode])

  const copy = async () => {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code.code)
      setCopied(true)
    } catch {
      /* the code is on screen */
    }
  }
  const step = connected ? 3 : opened ? 2 : 1

  return (
        <div className="flex flex-col gap-6 p-7">
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <h2 className="text-2xl font-bold">{linkOnly ? "Connect Plato Apply in Chrome" : `Apply to ${count} job${count === 1 ? "" : "s"} with Plato`}</h2>
              <p className="text-sm text-text-secondary">{linkOnly ? "Open the Plato extension and enter the code, so Plato can apply for you in this browser." : "To apply, you need to open the Plato extension and connect it to your account."}</p>
            </div>
            <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1.5 text-text-secondary hover:bg-muted">
              <X className="size-5" />
            </button>
          </div>

          <ol className="flex items-center gap-3 px-2" aria-label="Steps">
            {(linkOnly ? LINK_STEPS : STEPS).map((label, i) => (
              <li key={label} className="flex flex-1 flex-col items-center gap-1.5 last:flex-none">
                <div className="flex w-full items-center gap-3">
                  <span className={`flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${i + 1 < step ? "border-transparent bg-primary-soft text-primary" : i + 1 === step ? "border-primary bg-primary text-primary-foreground" : "bg-card text-text-tertiary"}`}>{i + 1 < step ? <Check className="size-4" /> : i + 1}</span>
                  {i < 2 && <span className={`h-0.5 flex-1 rounded ${i + 1 < step ? "bg-primary" : "bg-border"}`} />}
                </div>
                <span className={`self-start text-sm ${i + 1 === step ? "font-semibold text-primary" : "text-text-secondary"}`}>{label}</span>
              </li>
            ))}
          </ol>

          {error && <p className="text-sm text-destructive">{error}</p>}
          {sentBefore.length > 0 && (
            <div role="alert" className="flex flex-col gap-3 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning sm:flex-row sm:items-center">
              <p className="flex flex-1 items-start gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                {sentBefore.length === 1 ? "1 job is" : `${sentBefore.length} jobs are`} already marked as applied, so Plato didn&apos;t add {sentBefore.length === 1 ? "it" : "them"}. Apply again only if you are sure it didn&apos;t go through: check the site or your email first.
              </p>
              <div className="flex shrink-0 gap-2">
                <Button type="button" variant="ghost" size="sm" disabled={againBusy} onClick={() => setSentBefore([])}>Skip</Button>
                <Button type="button" variant="outline" size="sm" disabled={againBusy} onClick={() => void applyAgain()}>{againBusy && <Loader2 className="size-4 animate-spin" />}Apply again anyway</Button>
              </div>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <section className="flex flex-col gap-3 rounded-xl border p-5">
              <h3 className="flex items-center gap-2 font-semibold"><span className="flex size-6 items-center justify-center rounded-md bg-primary-soft text-sm text-primary">1</span>Open the Plato extension</h3>
              <p className="text-sm text-text-secondary">Click the Plato icon in your browser toolbar. If you can’t see it, click the puzzle icon and pin Plato.</p>
              <Button type="button" size="lg" className="h-11 gap-2" disabled={checking} onClick={() => void checkOpened()}>
                {checking ? <Loader2 className="size-4 animate-spin" /> : <Puzzle className="size-4" />}
                {checking ? "Checking…" : "I opened the Plato extension"}
              </Button>
              {hint && <p role="status" className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">{hint}</p>}
              <p className="text-center text-xs text-text-secondary">Can’t find it? Click the puzzle icon <Puzzle className="inline size-3.5 align-[-2px]" /> in your browser toolbar and pin Plato.</p>
              {/* How it looks in Chrome: toolbar, the puzzle (Extensions) button, and Plato pinned in the list */}
              <div aria-hidden className="relative mt-1 overflow-hidden rounded-xl border bg-muted/60 select-none">
                <div className="flex items-center justify-end gap-3 bg-[#2b2b33] px-4 py-3 text-white/80">
                  <Star className="size-4" />
                  <span className="relative flex size-8 items-center justify-center rounded-full bg-white/15 ring-2 ring-primary/70">
                    <Puzzle className="size-4 text-white" />
                    <MousePointer2 className="absolute -right-2 -bottom-3 size-5 fill-primary text-primary" />
                  </span>
                  <Image src="/logo.png" alt="" width={24} height={24} className="size-6 rounded-md bg-white p-0.5" />
                </div>
                <div className="relative -mt-1 ml-auto mr-4 mb-4 w-[min(260px,85%)] rounded-lg border bg-card p-3 shadow-lg">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold">Extensions<X className="size-3.5 text-text-tertiary" /></div>
                  <div className="flex items-center gap-2 text-sm">
                    <Image src="/logo.png" alt="" width={24} height={24} className="size-6 rounded-md bg-white p-0.5" />
                    <span className="flex-1 font-medium">Plato</span>
                    <Pin className="size-4 fill-primary text-primary" />
                    <MoreVertical className="size-4 text-text-tertiary" />
                  </div>
                </div>
              </div>
            </section>

            <section className="flex flex-col gap-3 rounded-xl border p-5">
              <h3 className="flex items-center gap-2 font-semibold"><span className="flex size-6 items-center justify-center rounded-md bg-primary-soft text-sm text-primary">2</span>{connected ? "Connected" : "Enter the code in the extension"}
                {!connected && <InfoTip text="A one-time code that links the Plato extension in this browser to your account. It works once, and a fresh one replaces it when the timer runs out." label="What the pairing code is" />}
              </h3>
              {connected ? (
                <div className="flex flex-col gap-3 text-sm">
                  <p className="flex items-center gap-2 font-medium text-success"><Check className="size-4" />Your browser is linked to Plato.</p>
                  {linkOnly ? (
                    <p className="text-text-secondary">Plato can now apply for you in this browser. Pick jobs on the Jobs page and press Apply.</p>
                  ) : queued && started ? (
                    <p className="text-text-secondary">
                      Plato is starting {queued} job{queued === 1 ? "" : "s"} in the extension now. If its panel didn&apos;t open by itself, click the Plato icon in your toolbar: the batch starts on its own.
                    </p>
                  ) : queued ? (
                    <p className="text-text-secondary">
                      {queued} job{queued === 1 ? " is" : "s are"} in your extension&apos;s queue. Open the extension and press <b>Start applying</b>.{" "}
                      <InfoTip className="align-[-3px]" text="Queued jobs wait in the extension. Nothing is sent until you press Start applying there; it then fills each form in this browser." label="What the extension queue is" />
                    </p>
                  ) : sentBefore.length ? null : (
                    <p className="text-text-secondary">None of these jobs can be applied by the extension.</p>
                  )}
                  {closed > 0 && <p className="text-sm text-text-secondary">{closed} job{closed === 1 ? " was" : "s were"} taken down by the company since Plato found {closed === 1 ? "it" : "them"}, so Plato skipped {closed === 1 ? "it" : "them"} and removed {closed === 1 ? "it" : "them"} from your results.</p>}
                  {unsupported > 0 && <p className="text-sm text-warning">{unsupported} job{unsupported === 1 ? " has" : "s have"} no web page Plato can open to apply on. Apply on the posting itself.</p>}
                  <div className="flex flex-wrap gap-2">
                    {linkOnly && <Button type="button" onClick={onClose}>Done</Button>}
                    <Button type="button" variant="outline" onClick={() => (setConnected(false), void newCode())}>Link another browser</Button>
                  </div>
                </div>
              ) : code ? (
                <>
                  <p className="text-sm text-text-secondary">After opening the extension, enter this code to connect it to your account.</p>
                  <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted px-4 py-3">
                    <span className="font-mono text-2xl font-bold tracking-widest select-all">{code.code}</span>
                    <button type="button" onClick={copy} aria-label="Copy code" className="rounded-md p-2 text-primary hover:bg-card">{copied ? <Check className="size-5" /> : <Copy className="size-5" />}</button>
                  </div>
                  <p className="text-xs text-text-tertiary tabular-nums" aria-live="polite">Valid for {left}s · one use · waiting for your browser…</p>
                </>
              ) : (
                <p className="flex items-center gap-2 text-sm text-text-secondary"><Loader2 className="size-4 animate-spin" />Getting your code…</p>
              )}
              {!connected && (
                <p className="text-xs text-text-tertiary">Already linked this browser? Just open the extension: this turns green by itself.</p>
              )}
            </section>
          </div>

          <p className="flex items-center gap-3 rounded-lg bg-primary-tint px-4 py-3 text-sm text-text-secondary">
            <Lock className="size-4 shrink-0 text-primary" />
            This only connects your browser. Nothing is applied from here, and you stay in control.
          </p>
        </div>
  )
}
