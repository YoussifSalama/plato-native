"use client"

import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { OnboardingHeader, Ico, ICONS } from "@/app/onboarding/components/onboarding-header"
import { getProfileAnswers, saveProfileAnswers } from "@/lib/preferences/api"
import type { OtherAnswers, ProfileAnswers } from "@/lib/preferences/schema"
import { getMe, safeNext, uploadPhoto } from "@/lib/auth/api"
import { FOCUS_SECTION, SECTIONS, type Question } from "./questions"

// Step 2 of 3, design board 1b "Your Plato profile": one page with a side bar, only the questions
// application forms ask (5 groups, 25 questions). Everything saves on Continue; the photo uploads when
// picked. The answers this screen no longer asks (what jobs to look for) are sent back as loaded.
const cnt = (v: unknown) => (Array.isArray(v) ? v.length : typeof v === "boolean" ? (v ? 1 : 0) : v && String(v).trim() ? 1 : 0)
const FOOT_TIP = 'Plato always writes cover letters and answers "Why us?" questions for you.'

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
  const photoInput = useRef<HTMLInputElement>(null)
  const [photoBusy, setPhotoBusy] = useState(false)

  useEffect(() => {
    getProfileAnswers()
      .then((r) => {
        setAns(r.answers)
        setOther(r.other)
        setSkipped(r.skipped ?? [])
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load your profile"))
  }, [])
  useEffect(() => {
    if (back) getMe().then((me) => setEditing(me.onboarding_completed !== false), () => undefined)
  }, [back])

  async function save() {
    if (!ans) return
    setSaving(true)
    setError(null)
    try {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- changed through their own APIs
      const { wish, photo, ...answers } = ans
      await saveProfileAnswers({ answers, other, skipped })
      router.push(editing && back ? back : "/onboarding/connect")
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong")
      setSaving(false)
    }
  }
  const leave = () => router.push(editing && back ? back : "/onboarding/documents")

  async function pickPhoto(file: File) {
    setPhotoBusy(true)
    setError(null)
    try {
      await uploadPhoto(file)
      setAns((cur) => (cur ? { ...cur, photo: true } : cur))
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not upload the photo")
    } finally {
      setPhotoBusy(false)
    }
  }

  const isDone = (q: Question) => !!ans && (cnt(ans[q.k]) > 0 || skipped.includes(q.k))
  const all = SECTIONS.flatMap((s) => s.qs)
  const doneN = all.filter(isDone).length
  const totalN = all.length
  const pctN = Math.round((doneN / totalN) * 100)
  const mcol = pctN >= 85 ? "#0F7A45" : "#0A57B8"
  const last = sec === SECTIONS.length - 1
  const S = SECTIONS[sec]
  const set = <K extends keyof ProfileAnswers>(k: K, v: ProfileAnswers[K]) => setAns((cur) => (cur ? { ...cur, [k]: v } : cur))

  return (
    <div className="lg:h-dvh lg:overflow-hidden" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "#F3F7FB" }}>
      <OnboardingHeader step={2} padding="10px 40px" />
      <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => (e.target.files?.[0] && void pickPhoto(e.target.files[0]), (e.target.value = ""))} />

      <main className="ob-pad" style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 1360, margin: "0 auto", padding: "2px 40px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 24, flexWrap: "wrap" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.15, fontWeight: 800, letterSpacing: "-.02em" }}>Set up your Plato profile</h1>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: "#4A5B73" }}>The questions application forms ask. Answer once and Plato fills every form for you.</p>
          </div>
          <div style={{ display: "flex", gap: 10, flex: "none" }}>
            <button type="button" className="btn btn-s" onClick={leave} disabled={saving} style={{ height: 46 }}>
              {editing ? "Cancel" : "Back"}
            </button>
            <button type="button" className="btn btn-p" onClick={() => void save()} disabled={!ans || saving} style={{ height: 46, padding: "0 26px", fontSize: 15.5 }}>
              {saving && <Ico d={ICONS.spinner} size={18} className="ob-spin" />}
              {editing ? "Save" : "Continue"}
              {!editing && <Ico d={ICONS.arrow} />}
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
                    <span className="sn" style={{ background: full ? "#19A463" : i === sec ? "#0A57B8" : "#E1E8F0", color: full || i === sec ? "#fff" : "#33445C" }}>
                      {full ? "✓" : i + 1}
                    </span>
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
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>{S.name}</h2>
                <span style={{ fontSize: 13, color: "#4A5B73" }}>{S.hint}</span>
              </div>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "#4A5B73", whiteSpace: "nowrap" }}>
                Section {sec + 1} of {SECTIONS.length}
              </span>
            </div>
            <div key={sec} style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column" }}>
              {ans ? (
                S.qs.map((q) => (
                  <Row key={q.k} q={q} ans={ans} other={other} done={isDone(q)} photoBusy={photoBusy} set={set} setOther={(k, v) => setOther((o) => ({ ...o, [k]: v }))} pickPhoto={() => photoInput.current?.click()} />
                ))
              ) : (
                <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#4A5B73" }}>{!error && <Ico d={ICONS.spinner} size={24} className="ob-spin" />}</div>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, paddingTop: 10, borderTop: "1px solid #EEF2F7" }}>
              <button type="button" className="btn btn-s" onClick={() => setSec(Math.max(0, sec - 1))} disabled={sec === 0} style={{ height: 40 }}>
                Previous
              </button>
              <span style={{ fontSize: 12.5, color: "#4A5B73", textAlign: "center" }}>{FOOT_TIP}</span>
              <button type="button" className="btn btn-p" onClick={() => (last ? void save() : setSec(sec + 1))} disabled={last && (!ans || saving)} style={{ height: 40 }}>
                {last ? "All done" : `Next: ${SECTIONS[sec + 1].name}`}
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
  photoBusy: boolean
  set: <K extends keyof ProfileAnswers>(k: K, v: ProfileAnswers[K]) => void
  setOther: (k: keyof OtherAnswers, v: string) => void
  pickPhoto: () => void
}

const X_ICON = <Ico d={ICONS.x} size={13} />

// One question: label and hint on the left; tags, languages, a text box and/or chips on the right.
function Row({ q, ans, other, done, photoBusy, set, setOther, pickPhoto }: RowProps) {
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
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const t = e.currentTarget.value.trim()
    if (e.key !== "Enter" || !t) return
    e.preventDefault()
    addTag(t)
    e.currentTarget.value = ""
  }
  const removeTag = (j: number) => set("nationality", ans.nationality.filter((_, x) => x !== j))

  const opts = (q.opts ?? []).filter((n) => !showOther || n === q.otherOpt)
  return (
    <div className="qrow">
      <div className="ql">
        <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
          {done && (
            <span className="ok" aria-hidden="true">
              <Ico d={ICONS.check} style={{ width: 11, height: 11, color: "#fff", strokeWidth: 3 }} />
            </span>
          )}
          <span className="qt">{q.label}</span>
        </span>
        <span className="qh">{q.hint}</span>
      </div>
      <div className="qc">
        {q.tags && (
          <div className="tf">
            {names.map((name, j) => (
              <span key={`${name}-${j}`} className="tag">
                {name}
                <button type="button" aria-label={`Remove ${name}`} onClick={() => removeTag(j)}>
                  {X_ICON}
                </button>
              </span>
            ))}
            <input aria-label={q.label} placeholder={q.ph} onKeyDown={onKey} />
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
            <input className="fi lgi" aria-label="Add a language" placeholder={q.ph} onKeyDown={onKey} />
          </div>
        )}
        {q.input && <input className="fi" aria-label={q.label} value={(ans[k] as string) ?? ""} placeholder={q.ph} onChange={(e) => set(k as "pay", e.target.value)} />}
        <div className="cg">
          {opts.map((name) => {
            const on = q.upload ? ans.photo : ov === name
            const label = q.upload ? (photoBusy ? "Uploading…" : on ? "Photo added ✓ · Change" : "Upload a photo") : name === q.otherOpt && !showOther ? `${name}…` : name
            return (
              <button
                key={name}
                type="button"
                className={`ch ${on ? "on" : ""}`}
                aria-pressed={on}
                disabled={q.upload && photoBusy}
                onClick={() => {
                  if (q.upload) return pickPhoto()
                  set(ok as "gender", on ? "" : name)
                }}
              >
                {label}
              </button>
            )
          })}
          {showOther && <input className="fi oth" aria-label={`${q.label}: specify`} value={other[otherKey] ?? ""} placeholder={q.otherPh} onChange={(e) => setOther(otherKey, e.target.value)} />}
        </div>
        {sug.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12.5, color: "#4A5B73" }}>Quick add:</span>
            {sug.map((name) => (
              <button key={name} type="button" className="sug" onClick={() => addTag(name)}>
                + {name}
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
