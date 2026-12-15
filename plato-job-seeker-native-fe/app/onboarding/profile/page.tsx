"use client"

import { Suspense, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, ArrowRight, BriefcaseBusiness, CalendarClock, Check, CloudAlert, CloudCheck, GraduationCap, ImagePlus, Link2, LoaderCircle, MapPin, Plus, ShieldCheck, UserRound, X, type LucideIcon } from "lucide-react"
import { OnboardingHeader, fileSize } from "@/app/onboarding/components/onboarding-header"
import { flushProfileDraft, getProfileAnswers, saveProfileAnswers, saveProfileDraft } from "@/lib/preferences/api"
import type { OtherAnswers, ProfileAnswers, ProfileDraft } from "@/lib/preferences/schema"
import { getMe, removePhoto, safeNext, uploadPhoto } from "@/lib/auth/api"
import { OptionCombobox, SearchSelect } from "@/components/option-combobox"
import { FormSelect } from "@/components/form-select"
import { DateSelect, isFullDate } from "@/components/date-select"
import { ALL_COUNTRIES } from "@/lib/countries"
import { ALL_LANGUAGES } from "@/lib/languages"
import { CURRENCIES } from "@/lib/preference-options"
import { FOCUS_SECTION, SECTIONS, GRAD_YEARS, MAX_SALARY, birthRange, checkAnswers, joinGrad, joinMoney, splitGrad, splitMoney, weeksOf, type Errors, type Grad, type Money, type Question } from "./questions"

// Step 2 of 3, design board 1b "Your Plato profile": one page with a side bar, only the questions
// application forms ask (5 groups, 25 questions). Everything saves on Continue; the photo uploads when
// picked. The answers this screen no longer asks (what jobs to look for) are sent back as loaded.
const cnt = (v: unknown) => (Array.isArray(v) ? v.length : typeof v === "boolean" ? (v ? 1 : 0) : v && String(v).trim() ? 1 : 0)
const FOOT_TIP = 'Plato always writes cover letters and answers "Why us?" questions for you.'
// By name, once each (old codes like "DD" share their country's name).
const COUNTRY_OPTS = [...new Set(ALL_COUNTRIES.map((c) => c.name))].map((n) => ({ value: n, label: n }))
const LANGUAGE_OPTS = ALL_LANGUAGES.map((n) => ({ value: n, label: n }))
const splitList = (v: string) => v.split(/\s*,\s*/).filter(Boolean)
// Photos the server takes: JPG, PNG or WebP up to 5 MB.
const PHOTO_MAX = 5 * 1024 * 1024
// Autosave: this long after the last change (a section change saves at once).
const DRAFT_DELAY = 800
type DraftBody = Omit<ProfileDraft, "saved_at">
// A salary as typed so far, currency or amount alone included (the real answer needs both).
const draftMoney = (m: Money) => (m.amount || m.currency ? `${m.amount} ${m.currency} a ${m.period}` : "")
// One icon per question group, in SECTIONS order: the tile beside the open group's title.
const SECTION_ICONS: LucideIcon[] = [UserRound, GraduationCap, BriefcaseBusiness, ShieldCheck, CalendarClock]
const PERIODS = [
  { value: "month", label: "a month" },
  { value: "year", label: "a year" },
]
// The open lists are drawn outside the page (a portal), so they carry their own onboarding class.
const POP = "ob-pop"

function ProfileStep() {
  const router = useRouter()
  const params = useSearchParams()
  const back = safeNext(params.get("return"))
  const focus = params.get("focus")
  const [editing, setEditing] = useState(false)
  const [ans, setAns] = useState<ProfileAnswers | null>(null)
  const [other, setOther] = useState<OtherAnswers>({ refs: "", work: "", notice: "", relocate: "" })
  // "I don't have one" on Profile → Form answers: counted as done here too, kept on save (the server
  // drops any answered since).
  const [skipped, setSkipped] = useState<string[]>([])
  const [sec, setSec] = useState(() => (focus && FOCUS_SECTION[focus]) || 0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  // Name and size of the photo picked on this visit (the server keeps only the image).
  const [photoMeta, setPhotoMeta] = useState<{ name: string; size: number } | null>(null)
  // Salaries and graduation are edited as parts; the answer is their joined text.
  const [money, setMoney] = useState<Record<"pay" | "cur", Money>>({ pay: splitMoney(""), cur: splitMoney("") })
  const [grad, setGrad] = useState<Grad>({ year: "", gpa: "" })
  // Errors show once Continue was pressed, then follow every change.
  const [tried, setTried] = useState(false)
  // Autosave of the answers so far (a draft on the server, nothing confirmed): survives a refresh,
  // a closed tab and another device. Continue still checks everything and saves for real.
  const [draftState, setDraftState] = useState<"saving" | "saved" | "error" | null>(null)
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastDraft = useRef<string | null>(null)
  const pendingDraft = useRef<DraftBody | null>(null)
  const draftInFlight = useRef<Promise<unknown>>(Promise.resolve())
  const stopDrafts = useRef(false)
  const draftSec = useRef(sec)
  const focusSec = focus ? FOCUS_SECTION[focus] : undefined

  useEffect(() => {
    getProfileAnswers()
      .then((r) => {
        // A draft left half done goes over what is saved, answer by answer, and reopens its section.
        const d = r.draft
        const a = d ? { ...r.answers, ...d.answers } : r.answers
        const m = { pay: splitMoney(a.pay), cur: splitMoney(a.cur) }
        const g = splitGrad(a.grad)
        setAns({ ...a, pay: joinMoney(m.pay), cur: joinMoney(m.cur), grad: joinGrad(g) })
        setOther(d ? { ...r.other, ...d.other } : r.other)
        setMoney(m)
        setGrad(g)
        setSkipped(d?.skipped ?? r.skipped ?? [])
        if (d && focusSec === undefined && typeof d.section === "number") setSec(Math.min(d.section, SECTIONS.length - 1))
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load your profile"))
  }, [focusSec])

  // Each change saves the draft DRAFT_DELAY later; moving to another section saves at once.
  useEffect(() => {
    if (!ans || stopDrafts.current) return
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- changed through their own APIs
    const { wish, photo, ...answers } = ans
    const body: DraftBody = { answers: { ...answers, pay: draftMoney(money.pay), cur: draftMoney(money.cur) }, other, skipped, section: sec }
    const json = JSON.stringify(body)
    // The first one is what was just loaded: nothing to save yet.
    if (lastDraft.current === null) {
      lastDraft.current = json
      draftSec.current = sec
      return
    }
    if (json === lastDraft.current) return
    const now = draftSec.current !== sec
    draftSec.current = sec
    pendingDraft.current = body
    clearTimeout(draftTimer.current)
    draftTimer.current = setTimeout(
      () => {
        if (stopDrafts.current) return
        lastDraft.current = json
        pendingDraft.current = null
        setDraftState("saving")
        draftInFlight.current = saveProfileDraft(body).then(
          () => !stopDrafts.current && setDraftState("saved"),
          () => {
            lastDraft.current = ""
            setDraftState("error")
          }
        )
      },
      now ? 0 : DRAFT_DELAY
    )
  }, [ans, other, skipped, sec, money])

  // Leaving before the delay ran out (refresh, tab closed, Back): the last change still goes.
  useEffect(() => {
    const flush = () => {
      clearTimeout(draftTimer.current)
      if (pendingDraft.current && !stopDrafts.current) flushProfileDraft(pendingDraft.current)
      pendingDraft.current = null
    }
    window.addEventListener("pagehide", flush)
    return () => {
      window.removeEventListener("pagehide", flush)
      flush()
    }
  }, [])
  useEffect(() => {
    if (back) getMe().then((me) => setEditing(me.onboarding_completed !== false), () => undefined)
  }, [back])

  async function save() {
    if (!ans) return
    const errs = checkAnswers(ans, other, money, grad)
    if (Object.keys(errs).length) {
      setTried(true)
      setSec(SECTIONS.findIndex((x) => x.qs.some((q) => errs[q.k])))
      setError("Some answers need fixing. They are marked in red.")
      return
    }
    setSaving(true)
    setError(null)
    // No draft after the real save (it clears the draft on the server); one already sent lands first.
    stopDrafts.current = true
    clearTimeout(draftTimer.current)
    pendingDraft.current = null
    try {
      await draftInFlight.current
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- changed through their own APIs
      const { wish, photo, ...answers } = ans
      await saveProfileAnswers({ answers, other, skipped })
      router.push(editing && back ? back : "/onboarding/connect")
    } catch (e) {
      stopDrafts.current = false
      lastDraft.current = ""
      setError(e instanceof Error ? e.message : "Something went wrong")
      setSaving(false)
    }
  }
  const leave = () => router.push(editing && back ? back : "/onboarding/documents")

  async function pickPhoto(file: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > PHOTO_MAX) {
      setError("The photo must be a JPG, PNG or WebP image up to 5 MB.")
      return
    }
    setPhotoBusy(true)
    setError(null)
    try {
      await uploadPhoto(file)
      setAns((cur) => (cur ? { ...cur, photo: true } : cur))
      setPhotoMeta({ name: file.name, size: file.size })
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not upload the photo")
    } finally {
      setPhotoBusy(false)
    }
  }
  async function dropPhoto() {
    setPhotoBusy(true)
    setError(null)
    try {
      await removePhoto()
      setAns((cur) => (cur ? { ...cur, photo: false } : cur))
      setPhotoMeta(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove the photo")
    } finally {
      setPhotoBusy(false)
    }
  }

  // A date counts once day, month and year are all picked.
  const isDone = (q: Question) => !!ans && ((q.kind === "date" ? isFullDate(ans[q.k]) : cnt(ans[q.k]) > 0) || skipped.includes(q.k))
  const all = SECTIONS.flatMap((s) => s.qs)
  const doneN = all.filter(isDone).length
  const totalN = all.length
  const pctN = Math.round((doneN / totalN) * 100)
  const mcol = pctN >= 85 ? "#0F7A45" : "#0A57B8"
  const last = sec === SECTIONS.length - 1
  const S = SECTIONS[sec]
  const SecIcon = SECTION_ICONS[sec]
  const set = <K extends keyof ProfileAnswers>(k: K, v: ProfileAnswers[K]) => setAns((cur) => (cur ? { ...cur, [k]: v } : cur))
  const errors: Errors = tried && ans ? checkAnswers(ans, other, money, grad) : {}
  const setMoneyPart = (k: "pay" | "cur", part: Partial<Money>) => {
    const m = { ...money[k], ...part }
    setMoney((cur) => ({ ...cur, [k]: m }))
    set(k, joinMoney(m))
  }
  const setGradPart = (part: Partial<Grad>) => {
    const g = { ...grad, ...part }
    setGrad(g)
    set("grad", joinGrad(g))
  }

  return (
    <div className="lg:h-dvh lg:overflow-hidden" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "#F3F7FB" }}>
      <OnboardingHeader step={2} padding="10px 40px" />

      <main className="ob-pad" style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 1360, margin: "0 auto", padding: "2px 40px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 24, flexWrap: "wrap" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.15, fontWeight: 800, letterSpacing: "-.02em" }}>Set up your Plato profile</h1>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: "#4A5B73" }}>The questions application forms ask. Answer once and Plato fills every form for you.</p>
          </div>
          <div className="ob-acts" style={{ display: "flex", gap: 10, flex: "none", alignItems: "center" }}>
            <span className={`draft ${draftState ?? ""}`} aria-live="polite">
              {draftState === "saving" ? <LoaderCircle size={14} className="ob-spin" /> : draftState === "saved" ? <CloudCheck size={15} /> : draftState === "error" ? <CloudAlert size={15} /> : null}
              {draftState === "saving" ? "Saving…" : draftState === "saved" ? "Saved" : draftState === "error" ? "Not saved yet" : ""}
            </span>
            <button type="button" className="btn btn-s" onClick={leave} disabled={saving} style={{ height: 46 }}>
              {!editing && <ArrowLeft size={18} className="back" />}
              {editing ? "Cancel" : "Back"}
            </button>
            <button type="button" className="btn btn-p" onClick={() => void save()} disabled={!ans || saving} style={{ height: 46, padding: "0 26px", fontSize: 15.5 }}>
              {saving && <LoaderCircle size={18} className="ob-spin" />}
              {editing ? "Save" : "Continue"}
              {!editing && <ArrowRight size={18} className="go" />}
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" style={{ margin: 0, fontSize: 13.5, color: "#B42318" }}>
            {error}
          </p>
        )}

        <div className="ob-split" style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "300px minmax(0,1fr)", gap: 16 }}>
          <aside aria-label="Question groups" style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
            <div className="meter">
              <span style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 800, color: "#0A3F86" }}>Your Plato profile</span>
                <span style={{ fontSize: 22, fontWeight: 800, color: mcol }}>{pctN}%</span>
              </span>
              <div className="pbar" aria-hidden="true" style={{ flex: "none", width: "100%" }}>
                <span style={{ width: `${pctN}%`, background: mcol }} />
              </div>
              <span style={{ fontSize: 12.5, color: "#33445C" }}>
                {doneN} of {totalN} done · Plato fills these into every form
              </span>
            </div>
            <nav className="card" style={{ flex: 1, padding: 8, display: "flex", flexDirection: "column", gap: 2 }}>
              <span className="navh">Questions forms ask</span>
              {SECTIONS.map((x, i) => {
                const d = x.qs.filter(isDone).length
                const full = !!ans && d === x.qs.length
                return (
                  <button key={x.name} type="button" className={`sec ${i === sec ? "on" : ""}`} aria-current={i === sec ? "step" : "false"} onClick={() => setSec(i)}>
                    <span className={`sn ${full ? "full" : ""}`}>{full ? <Check size={14} /> : i + 1}</span>
                    <span style={{ flex: 1, textAlign: "left" }}>{x.name}</span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "#4A5B73" }}>
                      {d}/{x.qs.length}
                    </span>
                  </button>
                )
              })}
            </nav>
          </aside>

          <section className="card" aria-label={S.name} style={{ padding: "18px 24px", display: "flex", flexDirection: "column", gap: 6, minHeight: 0 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBottom: 6 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                <span className="si">
                  <SecIcon size={20} />
                </span>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>{S.name}</h2>
                  <span style={{ fontSize: 13, color: "#4A5B73" }}>{S.hint}</span>
                </div>
              </div>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "#4A5B73", whiteSpace: "nowrap" }}>
                Section {sec + 1} of {SECTIONS.length}
              </span>
            </div>
            <div key={sec} style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column" }}>
              {ans ? (
                S.qs.map((q) => (
                  <Row
                    key={q.k}
                    q={q}
                    ans={ans}
                    other={other}
                    done={isDone(q)}
                    err={errors[q.k]}
                    money={q.k === "pay" || q.k === "cur" ? money[q.k] : undefined}
                    grad={grad}
                    setMoney={(part) => setMoneyPart(q.k as "pay" | "cur", part)}
                    setGrad={setGradPart}
                    photoBusy={photoBusy}
                    photoMeta={photoMeta}
                    set={set}
                    setOther={(k, v) => setOther((o) => ({ ...o, [k]: v }))}
                    pickPhoto={(f) => void pickPhoto(f)}
                    dropPhoto={() => void dropPhoto()}
                  />
                ))
              ) : (
                <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#4A5B73" }}>{!error && <LoaderCircle size={24} className="ob-spin" style={{ color: "#0A57B8" }} />}</div>
              )}
            </div>
            <div className="ob-foot" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, paddingTop: 10, borderTop: "1px solid #EEF2F7" }}>
              <button type="button" className="btn btn-s" onClick={() => setSec(Math.max(0, sec - 1))} disabled={sec === 0} style={{ height: 40 }}>
                <ArrowLeft size={16} className="back" />
                Previous
              </button>
              <span style={{ fontSize: 12.5, color: "#4A5B73", textAlign: "center" }}>{FOOT_TIP}</span>
              <button type="button" className="btn btn-p" onClick={() => (last ? void save() : setSec(sec + 1))} disabled={last && (!ans || saving)} style={{ height: 40 }}>
                {last ? "All done" : `Next: ${SECTIONS[sec + 1].name}`}
                {last ? <Check size={16} /> : <ArrowRight size={16} className="go" />}
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}

type RowProps = {
  q: Question
  ans: ProfileAnswers
  other: OtherAnswers
  done: boolean
  err?: string
  money?: Money
  grad: Grad
  setMoney: (part: Partial<Money>) => void
  setGrad: (part: Partial<Grad>) => void
  photoBusy: boolean
  photoMeta: { name: string; size: number } | null
  set: <K extends keyof ProfileAnswers>(k: K, v: ProfileAnswers[K]) => void
  setOther: (k: keyof OtherAnswers, v: string) => void
  pickPhoto: (file: File) => void
  dropPhoto: () => void
}

const X_ICON = <X size={15} />

// One question: label and hint on the left; tags, languages, a text box and/or chips on the right.
function Row({ q, ans, other, done, err, money, grad, setMoney, setGrad, photoBusy, photoMeta, set, setOther, pickPhoto, dropPhoto }: RowProps) {
  const k = q.k
  const ok = (q.optKey ?? k) as keyof ProfileAnswers
  const ov = ans[ok]
  const showOther = !!q.otherOpt && ov === q.otherOpt
  const otherKey = k as keyof OtherAnswers
  const list = (Array.isArray(ans[k]) ? ans[k] : []) as (string | { name: string; level: string })[]
  const names = list.map((x) => (typeof x === "string" ? x : x.name))
  const sug = (q.sug ?? []).filter((n) => !names.some((m) => m.toLowerCase() === n.toLowerCase()))

  const addTag = (t: string) => {
    if (names.some((m) => m.toLowerCase() === t.toLowerCase())) return
    if (k === "langs2") return set("langs2", [...ans.langs2, { name: t, level: "" }])
    set("nationality", [...ans.nationality, t].slice(0, 5))
  }

  const opts = (q.opts ?? []).filter((n) => !showOther || n === q.otherOpt)
  const inv = err ? { "aria-invalid": true as const, "aria-describedby": `${k}-err` } : {}
  return (
    <div className="qrow">
      <div className="ql">
        <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
          {done && !err && (
            <span className="ok" aria-hidden="true">
              <Check size={11} />
            </span>
          )}
          <span className="qt">{q.label}</span>
        </span>
        <span className="qh">{q.hint}</span>
      </div>
      <div className="qc">
        {q.tags && (
          <div className="pick">
            <OptionCombobox id={k} options={COUNTRY_OPTS} value={names} max={5} onChange={(v) => set("nationality", v)} placeholder={names.length ? "Add another" : q.ph} />
          </div>
        )}
        {q.langs && (
          <div className="lgl">
            {ans.langs2.map((l, j) => (
              <div key={`${l.name}-${j}`} className="lg">
                <span className="lgn">{l.name}</span>
                <div className="lgc">
                  {["Basic", "Good", "Fluent", "Native"].map((lv) => (
                    <button key={lv} type="button" className={`ch sm ${l.level === lv ? "on" : ""}`} aria-pressed={l.level === lv} onClick={() => set("langs2", ans.langs2.map((y, x) => (x === j ? { ...y, level: y.level === lv ? "" : lv } : y)))}>
                      {lv}
                    </button>
                  ))}
                </div>
                <button type="button" className="lgx" aria-label={`Remove ${l.name}`} onClick={() => set("langs2", ans.langs2.filter((_, x) => x !== j))}>
                  {X_ICON}
                </button>
              </div>
            ))}
            <div className="pick lgi">
              <OptionCombobox id={k} options={LANGUAGE_OPTS.filter((o) => !names.some((n) => n.toLowerCase() === o.value.toLowerCase()))} value={[]} onChange={(v) => v[0] && addTag(v[0])} placeholder={q.ph} />
            </div>
          </div>
        )}
        {q.input && q.kind === "money" && money && (
          <div className="fis">
            <span className={`fx fit fit-amt ${money.currency ? "has-pre" : ""}`}>
              {money.currency && (
                <span className="fxu pre" aria-hidden="true">
                  {money.currency}
                </span>
              )}
              <input className="fi" aria-label={`${q.label}: amount`} {...inv} type="number" inputMode="decimal" min={1} max={MAX_SALARY} step="any" value={money.amount} placeholder={q.ph} onChange={(e) => setMoney({ amount: e.target.value })} />
            </span>
            <SearchSelect label={`${q.label}: currency`} placeholder="Currency" options={CURRENCIES} value={money.currency} onChange={(v) => setMoney({ currency: v })} invalid={!!err} describedBy={err ? `${k}-err` : undefined} className="fit fit-cur" inputClassName="fi" popupClassName={POP} />
            <FormSelect label={`${q.label}: per`} value={money.period} options={PERIODS} onChange={(v) => setMoney({ period: v as Money["period"] })} className="fi fit fit-per" contentClassName={POP} alignItemWithTrigger={false} />
          </div>
        )}
        {q.input && q.kind === "grad" && (
          <div className="fis">
            <input className="fi fit fit-num" aria-label="Graduation year" {...inv} type="number" inputMode="numeric" min={GRAD_YEARS.min} max={GRAD_YEARS.max} step={1} value={grad.year} placeholder="Year, e.g. 2024" onChange={(e) => setGrad({ year: e.target.value })} />
            <input className="fi fit fit-num" aria-label="GPA" {...inv} type="number" inputMode="decimal" min={0.01} max={100} step="any" value={grad.gpa} placeholder="GPA, e.g. 3.4" onChange={(e) => setGrad({ gpa: e.target.value })} />
          </div>
        )}
        {q.input && q.kind === "date" && (
          <DateSelect label={q.label} value={(ans[k] as string) ?? ""} onChange={(v) => set("dob", v)} {...birthRange()} invalid={!!err} describedBy={err ? `${k}-err` : undefined} className="fis fit-dob" classNames={{ day: "fi fit fit-dd", month: "fi fit fit-mm", year: "fi fit fit-yy" }} contentClassName={POP} clearClassName="lgx dclr" />
        )}
        {q.input && (q.kind === "url" || q.kind === "address") && (
          <span className="fx has-ico fit-line">
            <span className="fxi" aria-hidden="true">
              {q.kind === "url" ? <Link2 size={16} /> : <MapPin size={16} />}
            </span>
            <input
              className="fi"
              aria-label={q.label}
              {...inv}
              {...(q.kind === "url" ? { type: "url", inputMode: "url" as const, autoComplete: "url", spellCheck: false, maxLength: 300 } : { autoComplete: "street-address", minLength: 5, maxLength: 200 })}
              value={(ans[k] as string) ?? ""}
              placeholder={q.ph}
              onChange={(e) => set(k as "address", e.target.value)}
            />
          </span>
        )}
        <div className="cg" style={q.upload ? { alignItems: "center" } : undefined}>
          {q.upload && (
            <>
              {/* The real file input, visually hidden: the label after it is the button people see. */}
              <input id="photo-file" className="fin" type="file" accept="image/jpeg,image/png,image/webp" disabled={photoBusy} aria-label={ans.photo ? "Change your profile photo" : "Upload a profile photo"} onChange={(e) => (e.target.files?.[0] && pickPhoto(e.target.files[0]), (e.target.value = ""))} />
              <label htmlFor="photo-file" className={`ch ${ans.photo ? "on" : ""}`}>
                {photoBusy ? <LoaderCircle size={16} className="ob-spin" /> : ans.photo ? <Check size={16} /> : <ImagePlus size={16} />}
                {photoBusy ? "Uploading…" : ans.photo ? "Photo added · Change" : "Upload a photo"}
              </label>
              {ans.photo && !photoBusy && (
                <>
                  {photoMeta && (
                    <span className="fmeta" title={photoMeta.name}>
                      <span className="fname">{photoMeta.name}</span>
                      <span>· {fileSize(photoMeta.size)}</span>
                    </span>
                  )}
                  <button type="button" className="add rm" aria-label="Remove your profile photo" title="Remove" onClick={dropPhoto}>
                    {X_ICON}
                  </button>
                </>
              )}
            </>
          )}
          {!q.upload &&
            opts.map((name) => {
              const on = ov === name
              const label = name === q.otherOpt && !showOther ? `${name}…` : name
              return (
                <button key={name} type="button" className={`ch ${on ? "on" : ""}`} aria-pressed={on} onClick={() => set(ok as "gender", on ? "" : name)}>
                  {label}
                </button>
              )
            })}
          {showOther && q.otherKind === "countries" && (
            <div className="pick oth">
              <OptionCombobox id={`${k}-other`} options={COUNTRY_OPTS} value={splitList(other[otherKey] ?? "")} max={20} onChange={(v) => setOther(otherKey, v.join(", "))} placeholder={q.otherPh} invalid={!!err} describedBy={err ? `${k}-err` : undefined} />
            </div>
          )}
          {showOther && q.otherKind === "weeks" && (
            <span className="fis" style={{ alignItems: "center" }}>
              <span className="fx has-suf fit fit-wk">
                <input className="fi oth" aria-label={`${q.label}: weeks`} {...inv} type="number" inputMode="numeric" min={1} max={52} step={1} value={weeksOf(other[otherKey] ?? "")} placeholder={q.otherPh} onChange={(e) => setOther(otherKey, e.target.value ? `${e.target.value} week${e.target.value === "1" ? "" : "s"}` : "")} />
                <span className="fxu suf" aria-hidden="true">
                  weeks
                </span>
              </span>
            </span>
          )}
          {showOther && !q.otherKind && <input className="fi oth" aria-label={`${q.label}: specify`} {...inv} maxLength={300} value={other[otherKey] ?? ""} placeholder={q.otherPh} onChange={(e) => setOther(otherKey, e.target.value)} />}
        </div>
        {err && (
          <p id={`${k}-err`} className="ferr" role="alert">
            {err}
          </p>
        )}
        {sug.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12.5, color: "#4A5B73" }}>Quick add:</span>
            {sug.map((name) => (
              <button key={name} type="button" className="sug" onClick={() => addTag(name)}>
                <Plus size={14} />
                {name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default function ProfilePage() {
  return (
    <Suspense fallback={null}>
      <ProfileStep />
    </Suspense>
  )
}
