"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, ArrowRight, BriefcaseBusiness, CalendarClock, Check, CloudAlert, CloudCheck, GraduationCap, ImagePlus, Link2, LoaderCircle, MapPin, Plus, ShieldCheck, UserRound, X, type LucideIcon } from "lucide-react"
import { OnboardingHeader, StepTop, fileSize } from "@/app/onboarding/components/onboarding-header"
import { flushProfileDraft, getProfileAnswers, saveProfileAnswers, saveProfileDraft } from "@/lib/preferences/api"
import type { ProfileAnswers, ProfileDraft } from "@/lib/preferences/schema"
import { getMe, removePhoto, uploadPhoto } from "@/lib/auth/api"
import { reportStrengthChanged } from "@/lib/profile-strength"
import { OptionCombobox, SearchSelect } from "@/components/option-combobox"
import { FormSelect } from "@/components/form-select"
import { DateSelect, isFullDate } from "@/components/date-select"
import { ALL_COUNTRIES } from "@/lib/countries"
import { ALL_LANGUAGES } from "@/lib/languages"
import { CURRENCIES } from "@/lib/preference-options"
import { ALL_QUESTIONS, ANSWER_SLUGS, FOCUS_SECTION, GULF, answersHref, REQUIRED_TOTAL, SECTIONS, SPECIFIC, GRAD_YEARS, MAX_SALARY, birthRange, checkAnswers, filled, joinGrad, joinMoney, splitGrad, splitMoney, weeksOf, type Errors, type Grad, type Key, type Money, type Question } from "./questions"
import { ReferencesEditor } from "./references"

// The form answers, two places, one form:
// - onboarding step 2 of 3 (/onboarding/profile): autosaved as a draft, Continue goes on to Connect;
// - Profile → Form answers after onboarding (/profile/answers/<group>, `edit` = the group): inside the app,
//   no draft, Cancel / Save go back to /profile/answers. A finished seeker who opens /onboarding/profile lands there.
// Design board 1b "Your Plato profile": one page with a side bar, only the questions
// application forms ask (5 groups, 25 questions; the required ones marked *, the rest "Optional").
// Next and Continue stop at the first required answer missing or wrong, with the reason under it.
// Everything saves on Continue; the photo uploads when picked. The answers this screen no longer asks
// (what jobs to look for) are sent back as loaded.
const FOOT_TIP = 'Plato always writes cover letters and answers "Why us?" questions for you.'
// By name, once each (old codes like "DD" share their country's name).
const COUNTRY_OPTS = [...new Set(ALL_COUNTRIES.map((c) => c.name))].map((n) => ({ value: n, label: n }))
const LANGUAGE_OPTS = ALL_LANGUAGES.map((n) => ({ value: n, label: n }))
const NOTICE_CHIPS = ["Now", "2 weeks", "1 month"]
const OPTIONAL_TOTAL = ALL_QUESTIONS.length - REQUIRED_TOTAL
// The first box or chip inside a question, for "jump to the first missing answer".
const FOCUSABLE = 'input:not([type="file"]):not([readonly]), button.fi, button.ch, [data-slot="combobox-input"]'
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

export function AnswersForm({ edit }: { edit?: number }) {
  const router = useRouter()
  const params = useSearchParams()
  const focus = params.get("focus")
  const editing = edit !== undefined
  const [ans, setAns] = useState<ProfileAnswers | null>(null)
  // "I don't have one" on Profile → Form answers: counted as done here too, kept on save (the server
  // drops any answered since).
  const [skipped, setSkipped] = useState<string[]>([])
  const [sec, setSec] = useState(() => edit ?? ((focus && FOCUS_SECTION[focus]) || 0))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  // Name and size of the photo picked on this visit (the server keeps only the image).
  const [photoMeta, setPhotoMeta] = useState<{ name: string; size: number } | null>(null)
  // Salaries and graduation are edited as parts; the answer is their joined text.
  const [money, setMoney] = useState<Record<"pay" | "cur", Money>>({ pay: splitMoney(""), cur: splitMoney("") })
  const [grad, setGrad] = useState<Grad>({ year: "", gpa: "" })
  // A section's errors show once Next or Continue was pressed on it, then follow every change.
  const [tried, setTried] = useState<Set<number>>(() => new Set())
  // The question to scroll to and focus after a refused Next / Continue.
  const [focusKey, setFocusKey] = useState<Key | null>(null)
  // Autosave of the answers so far (a draft on the server, nothing confirmed): survives a refresh,
  // a closed tab and another device. Continue still checks everything and saves for real.
  const [draftState, setDraftState] = useState<"saving" | "saved" | "error" | null>(null)
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastDraft = useRef<string | null>(null)
  const pendingDraft = useRef<DraftBody | null>(null)
  const draftInFlight = useRef<Promise<unknown>>(Promise.resolve())
  const stopDrafts = useRef(editing)
  const draftSec = useRef(sec)
  const focusSec = focus ? FOCUS_SECTION[focus] : undefined

  useEffect(() => {
    getProfileAnswers()
      .then((r) => {
        // A draft left half done goes over what is saved, answer by answer, and reopens its section.
        const d = editing ? null : r.draft
        const a = d ? { ...r.answers, ...d.answers } : r.answers
        const m = { pay: splitMoney(a.pay), cur: splitMoney(a.cur) }
        const g = splitGrad(a.grad)
        setAns({ ...a, pay: joinMoney(m.pay), cur: joinMoney(m.cur), grad: joinGrad(g) })
        setMoney(m)
        setGrad(g)
        setSkipped(d?.skipped ?? r.skipped ?? [])
        if (d && focusSec === undefined && typeof d.section === "number") setSec(Math.min(d.section, SECTIONS.length - 1))
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load your profile"))
  }, [focusSec, editing])

  // Each change saves the draft DRAFT_DELAY later; moving to another section saves at once.
  useEffect(() => {
    if (!ans || stopDrafts.current) return
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- changed through their own APIs
    const { wish, photo, ...answers } = ans
    const body: DraftBody = { answers: { ...answers, pay: draftMoney(money.pay), cur: draftMoney(money.cur) }, skipped, section: sec }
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
  }, [ans, skipped, sec, money])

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
  // Onboarding done: answers are edited in the app, never here.
  useEffect(() => {
    if (!editing) getMe().then((me) => me.onboarding_completed && router.replace(answersHref(focus)), () => undefined)
  }, [editing, focus, router])
  // In the app each group has its own address; moving between groups keeps the answers typed so far (the
  // view stays mounted: the address changes without a navigation).
  useEffect(() => {
    const path = `/profile/answers/${ANSWER_SLUGS[sec]}`
    if (editing && window.location.pathname !== path) window.history.replaceState(null, "", path)
  }, [editing, sec])

  // Refused: the sections checked show their errors; the first wrong answer opens, scrolls in and takes focus.
  // The open section's own problems come first (All done on the last section), then the earliest.
  function refuse(secs: number[], errs: Errors) {
    setTried((cur) => new Set([...cur, ...secs]))
    const first = S.qs.find((q) => errs[q.k]) ?? ALL_QUESTIONS.find((q) => errs[q.k] && secs.includes(SECTIONS.findIndex((x) => x.qs.includes(q))))
    if (!first) return
    setSec(SECTIONS.findIndex((x) => x.qs.includes(first)))
    setFocusKey(first.k)
    setError(null)
  }
  useEffect(() => {
    if (!focusKey) return
    const t = requestAnimationFrame(() => {
      const row = document.getElementById(`q-${focusKey}`)
      row?.scrollIntoView({ block: "center", behavior: "smooth" })
      row?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true })
      setFocusKey(null)
    })
    return () => cancelAnimationFrame(t)
  }, [focusKey, sec])
  // Next: only this section's answers must be right.
  function next() {
    if (!ans) return
    const errs = checkAnswers(ans, money, grad)
    if (S.qs.some((q) => errs[q.k])) return refuse([sec], errs)
    setError(null)
    setSec(sec + 1)
  }

  async function save() {
    if (!ans) return
    const errs = checkAnswers(ans, money, grad)
    if (Object.keys(errs).length) return refuse(SECTIONS.map((_, i) => i), errs)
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
      await saveProfileAnswers({ answers, skipped })
      if (editing) reportStrengthChanged()
      router.push(editing ? "/profile/answers" : "/onboarding/connect")
    } catch (e) {
      stopDrafts.current = false
      lastDraft.current = ""
      setError(e instanceof Error ? e.message : "Something went wrong")
      setSaving(false)
    }
  }
  const leave = () => router.push(editing ? "/profile/answers" : "/onboarding/documents")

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

  // Every answer's problem, whether shown yet or not: a question is done when given and right. A required
  // one is never done by "I don't have one" (Profile's skip, optional questions only).
  const allErrs: Errors = ans ? checkAnswers(ans, money, grad) : {}
  const isDone = (q: Question) => !!ans && !allErrs[q.k] && (q.req || (q.kind === "date" ? isFullDate(ans[q.k]) : filled(ans[q.k])) || skipped.includes(q.k))
  const reqDone = ALL_QUESTIONS.filter((q) => q.req && isDone(q)).length
  const optDone = ALL_QUESTIONS.filter((q) => !q.req && isDone(q)).length
  const pctN = Math.round((reqDone / REQUIRED_TOTAL) * 100)
  const mcol = pctN === 100 ? "#0F7A45" : "#0A57B8"
  const last = sec === SECTIONS.length - 1
  const S = SECTIONS[sec]
  const SecIcon = SECTION_ICONS[sec]
  const set = <K extends keyof ProfileAnswers>(k: K, v: ProfileAnswers[K]) => setAns((cur) => (cur ? { ...cur, [k]: v } : cur))
  const errors: Errors = tried.has(sec) ? allErrs : {}
  // How many answers still need the seeker, in the sections already checked: the line under the title, live.
  const needN = ALL_QUESTIONS.filter((q) => allErrs[q.k] && tried.has(SECTIONS.findIndex((x) => x.qs.includes(q)))).length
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
    <div className={editing ? undefined : "lg:h-dvh lg:overflow-hidden"} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "#F3F7FB" }}>
      {!editing && <OnboardingHeader step={2} />}

      <main className="ob-pad" style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 1360, margin: "0 auto", padding: "2px 40px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
        <StepTop title={editing ? "Form answers" : "Set up your Plato profile"} sub={editing ? "Change any answer. Plato fills every application form with these." : "The questions application forms ask. Answer once and Plato fills every form for you."}>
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
        </StepTop>
        {(error || needN > 0) && (
          <p role="alert" style={{ margin: 0, fontSize: 13.5, color: "#B42318" }}>
            {error ?? (needN === 1 ? "One answer needs you. It is marked in red." : `${needN} answers need you. They are marked in red.`)}
          </p>
        )}

        <div className="ob-split" style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: editing ? "244px minmax(0,1fr)" : "300px minmax(0,1fr)", gap: 16 }}>
          <aside aria-label="Question groups" style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
            <div className="meter">
              <span style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 800, color: "#0A3F86" }}>Required answers</span>
                <span style={{ fontSize: 22, fontWeight: 800, color: mcol }}>{pctN}%</span>
              </span>
              <div className="pbar" aria-hidden="true" style={{ flex: "none", width: "100%" }}>
                <span style={{ width: `${pctN}%`, background: mcol }} />
              </div>
              <span style={{ fontSize: 12.5, color: "#33445C" }}>
                {reqDone} of {REQUIRED_TOTAL} required done · {optDone} of {OPTIONAL_TOTAL} optional
              </span>
            </div>
            <nav className="card" style={{ flex: 1, padding: 8, display: "flex", flexDirection: "column", gap: 2 }}>
              <span className="navh">Questions forms ask</span>
              {SECTIONS.map((x, i) => {
                const r = x.qs.filter((q) => q.req)
                const d = r.filter(isDone).length
                const full = !!ans && d === r.length
                const wrong = tried.has(i) && x.qs.some((q) => allErrs[q.k])
                return (
                  <button key={x.name} type="button" className={`sec ${i === sec ? "on" : ""}`} aria-current={i === sec ? "step" : "false"} onClick={() => setSec(i)}>
                    <span className={`sn ${full ? "full" : ""}`}>{full ? <Check size={14} /> : i + 1}</span>
                    <span style={{ flex: 1, textAlign: "left" }}>{x.name}</span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: wrong ? "#B42318" : "#4A5B73" }} aria-label={`${d} of ${r.length} required done`}>
                      {d}/{r.length}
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
                    done={isDone(q)}
                    err={errors[q.k]}
                    money={q.k === "pay" || q.k === "cur" ? money[q.k] : undefined}
                    grad={grad}
                    setMoney={(part) => setMoneyPart(q.k as "pay" | "cur", part)}
                    setGrad={setGradPart}
                    photoBusy={photoBusy}
                    photoMeta={photoMeta}
                    set={set}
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
              <button type="button" className="btn btn-p" onClick={() => (last ? void save() : next())} disabled={!ans || (last && saving)} style={{ height: 40 }}>
                {last ? (editing ? "Save" : "All done") : `Next: ${SECTIONS[sec + 1].name}`}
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
  done: boolean
  err?: string
  money?: Money
  grad: Grad
  setMoney: (part: Partial<Money>) => void
  setGrad: (part: Partial<Grad>) => void
  photoBusy: boolean
  photoMeta: { name: string; size: number } | null
  set: <K extends keyof ProfileAnswers>(k: K, v: ProfileAnswers[K]) => void
  pickPhoto: (file: File) => void
  dropPhoto: () => void
}

const X_ICON = <X size={15} />

// Quick-add buttons under a country or language list: one press adds it.
function QuickAdd({ items }: { items: { label: string; add: () => void }[] }) {
  if (!items.length) return null
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
      <span style={{ fontSize: 12.5, color: "#4A5B73" }}>Quick add:</span>
      {items.map((x) => (
        <button key={x.label} type="button" className="sug" onClick={x.add}>
          <Plus size={14} />
          {x.label}
        </button>
      ))}
    </div>
  )
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// Notice period: the three usual answers as chips, and a number of weeks beside them for anything else.
function NoticeControl({ q, value, set, err }: { q: Question; value: string; set: (v: string) => void; err?: string }) {
  const [weeks, setWeeks] = useState(() => (NOTICE_CHIPS.includes(value) ? "" : weeksOf(value)))
  return (
    <div className="cg" style={{ alignItems: "center" }}>
      {(q.opts ?? []).map((name) => {
        const on = value === name
        return (
          <button key={name} type="button" className={`ch ${on ? "on" : ""}`} aria-pressed={on} onClick={() => (setWeeks(""), set(on ? "" : name))}>
            {name}
          </button>
        )
      })}
      <span className="orw" aria-hidden="true">
        or
      </span>
      <span className="fx has-suf fit fit-wk">
        <input
          className="fi oth"
          aria-label="Notice period in weeks"
          {...(err ? { "aria-invalid": true as const, "aria-describedby": `${q.k}-err` } : {})}
          type="number"
          inputMode="numeric"
          min={1}
          max={52}
          step={1}
          value={weeks}
          placeholder="e.g. 6"
          onChange={(e) => {
            const v = e.target.value
            setWeeks(v)
            set(v ? `${v} week${v === "1" ? "" : "s"}` : "")
          }}
        />
        <span className="fxu suf" aria-hidden="true">
          weeks
        </span>
      </span>
    </div>
  )
}

// One question: label (with * when required, "Optional" when not) and hint on the left, its control on the right.
function Row({ q, ans, done, err, money, grad, setMoney, setGrad, photoBusy, photoMeta, set, pickPhoto, dropPhoto }: RowProps) {
  const k = q.k
  const ok = (q.optKey ?? k) as keyof ProfileAnswers
  const inv = err ? { "aria-invalid": true as const, "aria-describedby": `${k}-err` } : {}
  const invBox = (bad: boolean) => (bad ? inv : {})
  const langNames = ans.langs2.map((l) => l.name)
  const addLang = (t: string) => !langNames.some((m) => same(m, t)) && set("langs2", [...ans.langs2, { name: t, level: "" }])
  // Countries one press adds: Gulf at once, and where you live or hold a passport.
  const countryAdds = (list: string[], put: (v: string[]) => void, own: boolean) => {
    const miss = (n: string) => !list.some((m) => same(m, n))
    const items: { label: string; add: () => void }[] = []
    if (own) for (const n of [...new Set([ans.country, ...ans.nationality].filter(Boolean))]) if (miss(n)) items.push({ label: n, add: () => put([...list, n]) })
    if (GULF.some(miss)) items.push({ label: "Gulf countries", add: () => put([...list, ...GULF.filter(miss)]) })
    return items
  }
  const chips = (names: string[], key: keyof ProfileAnswers = ok) =>
    names.map((name) => {
      const on = ans[key] === name
      return (
        <button key={name} type="button" className={`ch ${on ? "on" : ""} ${err && key === k && !ans[key] ? "need" : ""}`} aria-pressed={on} onClick={() => set(key as "gender", on ? "" : name)}>
          {name}
        </button>
      )
    })
  // Where you live: which part is missing or wrong gets the red border.
  const homeBad = err ? (!ans.country ? "country" : !ans.city.trim() || /city/.test(err) ? "city" : "street") : null
  const errLine = err && q.kind !== "refs" && (
    <p id={`${k}-err`} className="ferr" role="alert">
      {err}
    </p>
  )

  return (
    <div className={`qrow ${q.kind === "refs" && ans.refs === "Add people" ? "top" : ""}`} id={`q-${k}`}>
      <div className="ql">
        <span style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          {done && !err && (
            <span className="ok" aria-hidden="true">
              <Check size={11} />
            </span>
          )}
          <span className="qt">
            {q.label}
            {q.req && (
              <>
                <span className="rq" aria-hidden="true">
                  {" *"}
                </span>
                <span className="sr"> (required)</span>
              </>
            )}
          </span>
          {!q.req && <span className="opt">Optional</span>}
        </span>
        <span className="qh">{q.hint}</span>
      </div>
      <div className="qc">
        {q.kind === "countries" && k === "nationality" && (
          <>
            <div className="pick">
              <OptionCombobox id={k} options={COUNTRY_OPTS} value={ans.nationality} max={5} onChange={(v) => set("nationality", v)} placeholder={ans.nationality.length ? "Add another" : q.ph} invalid={!!err} describedBy={err ? `${k}-err` : undefined} />
            </div>
            {errLine}
            <QuickAdd items={(q.sug ?? []).filter((n) => !ans.nationality.some((m) => same(m, n))).map((n) => ({ label: n, add: () => set("nationality", [...ans.nationality, n].slice(0, 5)) }))} />
          </>
        )}
        {q.kind === "countries" && k === "work" && (
          <>
            <div className="pick">
              <OptionCombobox id={k} options={COUNTRY_OPTS} value={ans.work} max={30} onChange={(v) => set("work", v)} placeholder={ans.work.length ? "Add another country" : q.ph} invalid={!!err} describedBy={err ? `${k}-err` : undefined} />
            </div>
            {errLine}
            <QuickAdd items={countryAdds(ans.work, (v) => set("work", v.slice(0, 30)), true)} />
          </>
        )}
        {q.kind === "relocate" && (
          <>
            <div className="cg">{chips(q.opts ?? [])}</div>
            {ans.relocate === SPECIFIC && (
              <>
                <div className="pick">
                  <OptionCombobox id="relocate_to" options={COUNTRY_OPTS} value={ans.relocate_to} max={20} onChange={(v) => set("relocate_to", v)} placeholder={ans.relocate_to.length ? "Add another country" : "Which countries? Search a country"} invalid={!!err} describedBy={err ? `${k}-err` : undefined} />
                </div>
                <QuickAdd items={countryAdds(ans.relocate_to, (v) => set("relocate_to", v.slice(0, 20)), false)} />
              </>
            )}
            {errLine}
          </>
        )}
        {q.kind === "notice" && (
          <>
            <NoticeControl q={q} value={ans.notice} set={(v) => set("notice", v)} err={err} />
            {errLine}
          </>
        )}
        {q.kind === "refs" && <ReferencesEditor refs={ans.refs} people={ans.people} setRefs={(v) => set("refs", v)} setPeople={(v) => set("people", v)} showErrors={!!err} err={err} />}
        {q.kind === "langs" && (
          <>
            <div className="lgl">
              {ans.langs2.map((l, j) => (
                <div key={`${l.name}-${j}`} className="lg">
                  <span className="lgn">{l.name}</span>
                  <div className="lgc" role="group" aria-label={`${l.name} level`}>
                    {["Basic", "Good", "Fluent", "Native"].map((lv) => (
                      <button key={lv} type="button" className={`ch sm ${l.level === lv ? "on" : ""} ${err && !l.level ? "need" : ""}`} aria-pressed={l.level === lv} onClick={() => set("langs2", ans.langs2.map((y, x) => (x === j ? { ...y, level: y.level === lv ? "" : lv } : y)))}>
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
                <OptionCombobox id={k} options={LANGUAGE_OPTS.filter((o) => !langNames.some((n) => same(n, o.value)))} value={[]} onChange={(v) => v[0] && addLang(v[0])} placeholder={q.ph} invalid={!!err && !ans.langs2.length} describedBy={err ? `${k}-err` : undefined} />
              </div>
            </div>
            {errLine}
            <QuickAdd items={(q.sug ?? []).filter((n) => !langNames.some((m) => same(m, n))).map((n) => ({ label: n, add: () => addLang(n) }))} />
          </>
        )}
        {q.kind === "home" && (
          <>
            <div className="fis">
              <SearchSelect label="Country you live in" placeholder="Country" options={COUNTRY_OPTS} value={ans.country} onChange={(v) => set("country", v)} invalid={homeBad === "country"} describedBy={err ? `${k}-err` : undefined} className="fit fit-cty" inputClassName="fi" popupClassName={POP} />
              <input className="fi fit fit-city" aria-label="City" {...invBox(homeBad === "city")} autoComplete="address-level2" maxLength={80} value={ans.city} placeholder="City, e.g. Cairo" onChange={(e) => set("city", e.target.value)} />
            </div>
            <span className="fx has-ico fit-line">
              <span className="fxi" aria-hidden="true">
                <MapPin size={16} />
              </span>
              <input className="fi" aria-label="Street and area" {...invBox(homeBad === "street")} autoComplete="street-address" minLength={5} maxLength={200} value={ans.address} placeholder={q.ph} onChange={(e) => set("address", e.target.value)} />
            </span>
            {errLine}
          </>
        )}
        {q.kind === "money" && money && (
          <>
            <div className="fis">
              <span className={`fx fit fit-amt ${money.currency ? "has-pre" : ""}`}>
                {money.currency && (
                  <span className="fxu pre" aria-hidden="true">
                    {money.currency}
                  </span>
                )}
                <input className="fi" aria-label={`${q.label}: amount`} {...invBox(!!err && !/currency/i.test(err))} type="number" inputMode="decimal" min={1} max={MAX_SALARY} step="any" value={money.amount} placeholder={q.ph} onChange={(e) => setMoney({ amount: e.target.value })} />
              </span>
              <SearchSelect label={`${q.label}: currency`} placeholder="Currency" options={CURRENCIES} value={money.currency} onChange={(v) => setMoney({ currency: v })} invalid={!!err && !money.currency} describedBy={err ? `${k}-err` : undefined} className="fit fit-cur" inputClassName="fi" popupClassName={POP} />
              <FormSelect label={`${q.label}: per`} value={money.period} options={PERIODS} onChange={(v) => setMoney({ period: v as Money["period"] })} className="fi fit fit-per" contentClassName={POP} alignItemWithTrigger={false} />
            </div>
            {q.opts && <div className="cg">{chips(q.opts)}</div>}
            {errLine}
          </>
        )}
        {q.kind === "grad" && (
          <>
            <div className="fis">
              <input className="fi fit fit-num" aria-label="Graduation year" {...invBox(!!err && !/GPA/.test(err))} type="number" inputMode="numeric" min={GRAD_YEARS.min} max={GRAD_YEARS.max} step={1} value={grad.year} placeholder="Year, e.g. 2024" onChange={(e) => setGrad({ year: e.target.value })} />
              <input className="fi fit fit-num" aria-label="GPA, optional" {...invBox(!!err && /GPA/.test(err))} type="number" inputMode="decimal" min={0.01} max={100} step="any" value={grad.gpa} placeholder="GPA (optional)" onChange={(e) => setGrad({ gpa: e.target.value })} />
            </div>
            {errLine}
          </>
        )}
        {q.kind === "date" && (
          <>
            <DateSelect label={q.label} value={(ans[k] as string) ?? ""} onChange={(v) => set("dob", v)} {...birthRange()} invalid={!!err} describedBy={err ? `${k}-err` : undefined} className="fis fit-dob" classNames={{ day: "fi fit fit-dd", month: "fi fit fit-mm", year: "fi fit fit-yy" }} contentClassName={POP} clearClassName="lgx dclr" />
            {errLine}
          </>
        )}
        {q.kind === "url" && (
          <>
            <span className="fx has-ico fit-line">
              <span className="fxi" aria-hidden="true">
                <Link2 size={16} />
              </span>
              <input className="fi" aria-label={q.label} {...inv} type="url" inputMode="url" autoComplete="url" spellCheck={false} maxLength={300} value={(ans[k] as string) ?? ""} placeholder={q.ph} onChange={(e) => set(k as "linkedin", e.target.value)} />
            </span>
            {errLine}
          </>
        )}
        {q.kind === "upload" && (
          <div className="cg" style={{ alignItems: "center" }}>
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
          </div>
        )}
        {!q.kind && (
          <>
            <div className="cg" role="group" aria-label={q.label} {...(err ? { "aria-describedby": `${k}-err` } : {})}>
              {chips(q.opts ?? [])}
            </div>
            {errLine}
          </>
        )}
      </div>
    </div>
  )
}
