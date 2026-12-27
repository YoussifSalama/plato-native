"use client"

import { useMemo, useState, type CSSProperties, type ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Check, MapPin, Plus, Trash2, UserPlus } from "lucide-react"
import { OptionCombobox, SearchSelect } from "@/components/option-combobox"
import { FormSelect } from "@/components/form-select"
import { DateSelect } from "@/components/date-select"
import { saveProfileAnswers } from "@/lib/preferences/api"
import type { ProfileAnswers, ProfileAnswersState, Reference } from "@/lib/preferences/schema"
import { useLeaveGuard } from "@/lib/use-leave-guard"
import { ANSWER_GROUPS } from "@/lib/profile-strength"
import { ALL_COUNTRIES } from "@/lib/countries"
import { ALL_LANGUAGES } from "@/lib/languages"
import { CURRENCIES } from "@/lib/preference-options"
import {
  ANSWER_SLUGS,
  GRAD_YEARS,
  GULF,
  MAX_REFERENCES,
  MAX_SALARY,
  OTHER_RELATION,
  RELATIONS,
  SECTIONS,
  SPECIFIC,
  birthRange,
  checkAnswers,
  checkReference,
  emptyReference,
  isNone,
  joinGrad,
  joinMoney,
  splitGrad,
  splitMoney,
  weeksOf,
  type Grad,
  type Key,
  type Money,
  type Question,
} from "@/app/onboarding/profile/questions"

// Profile → Form answers → one group (/profile/answers/<group>), board 4c's own language: the Profile shell
// stays (header, strength, side bar), the group opens in its section card. Questions are cards in a grid,
// the groups are tabs along the top, and Save changes saves this group alone (the others stay as saved).
// The questions, their rules and options are the same ones onboarding asks (questions.ts), so nothing is lost.

const COUNTRY_OPTS = [...new Set(ALL_COUNTRIES.map((c) => c.name))].map((n) => ({ value: n, label: n }))
const LANGUAGE_OPTS = ALL_LANGUAGES.map((n) => ({ value: n, label: n }))
const LEVELS = ["Basic", "Good", "Fluent", "Native"]
const NOTICE_CHIPS = ["Now", "2 weeks", "1 month"]
const PERIODS = [
  { value: "month", label: "a month" },
  { value: "year", label: "a year" },
]
const REL_OPTS = [...RELATIONS, OTHER_RELATION].map((r) => ({ value: r, label: r }))
// Wide questions take the full row; the rest sit two to a row.
const WIDE = new Set<Question["kind"]>(["home", "countries", "langs", "refs", "money", "relocate", "notice"])
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
// The group tabs' short names (the full name is the title).
const TAB = ["Personal details", "Education", "Experience and pay", "Work rights", "Availability"] // ponytail: same order as ANSWER_GROUPS

type Draft = { a: ProfileAnswers; money: Record<"pay" | "cur", Money>; grad: Grad; skipped: string[] }
const draftOf = ({ answers: a, skipped = [] }: ProfileAnswersState): Draft => ({ a, skipped, money: { pay: splitMoney(a.pay), cur: splitMoney(a.cur) }, grad: splitGrad(a.grad) })
// What gets saved: the answers with the salaries and graduation joined from their parts.
const answersOf = (d: Draft): ProfileAnswers => ({ ...d.a, pay: joinMoney(d.money.pay), cur: joinMoney(d.money.cur), grad: joinGrad(d.grad) })
const keyOf = (d: Draft) => JSON.stringify([answersOf(d), d.skipped])

export function AnswersGroup({ group, state, onSaved, say }: { group: number; state: ProfileAnswersState; onSaved: (s: ProfileAnswersState) => void; say: (text: string, bad?: boolean) => void }) {
  // Profile's group (lib/profile-strength.ts): onboarding's questions minus what About you owns (photo, links).
  const G = ANSWER_GROUPS[group]
  const S = { name: G.name, hint: G.sub, qs: SECTIONS[group].qs.filter((q) => G.keys.some((x) => x.k === q.k)) }
  const [base, setBase] = useState(() => draftOf(state))
  const [d, setD] = useState(base)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const dirty = keyOf(d) !== keyOf(base)
  useLeaveGuard(dirty, `Your changes in ${S.name} aren't saved. Leave without saving?`)

  // Only this group's answers are checked and saved; one left wrong elsewhere doesn't block it.
  const allErrs = useMemo(() => checkAnswers(answersOf(d), d.money, d.grad, d.skipped), [d])
  const errs = Object.fromEntries(S.qs.filter((q) => allErrs[q.k]).map((q) => [q.k, allErrs[q.k]!])) as Partial<Record<Key, string>>
  const shown = tried ? errs : {}
  const isDone = (q: Question) => !allErrs[q.k]
  const doneOf = (qs: Question[]) => qs.filter(isDone).length

  const set = <K extends keyof ProfileAnswers>(k: K, v: ProfileAnswers[K]) => {
    setD((x) => ({ ...x, a: { ...x.a, [k]: v } }))
    setSaved(false)
  }
  const setMoney = (k: "pay" | "cur", part: Partial<Money>) => (setD((x) => ({ ...x, money: { ...x.money, [k]: { ...x.money[k], ...part } } })), setSaved(false))
  const setNone = (q: Question, on: boolean) => {
    setD((x) => ({ ...x, skipped: on ? [...new Set([...x.skipped, q.k])] : x.skipped.filter((k) => k !== q.k), ...(on && q.k === "cur" && { money: { ...x.money, cur: { ...x.money.cur, amount: "", currency: "" } } }) }))
    setSaved(false)
  }
  const setGrad = (part: Partial<Grad>) => (setD((x) => ({ ...x, grad: { ...x.grad, ...part } })), setSaved(false))

  // A refused save jumps to the first wrong answer (next frame: its message is drawn by then).
  const jump = (k: Key) =>
    requestAnimationFrame(() => {
      const el = document.getElementById(`qa-${k}`)
      el?.scrollIntoView({ block: "center", behavior: "smooth" })
      el?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true })
    })

  const save = async () => {
    if (saving) return
    setTried(true)
    const first = S.qs.find((q) => errs[q.k])
    if (first) return void jump(first.k)
    setSaving(true)
    try {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- changed through their own APIs
      const { wish, photo, ...answers } = answersOf(d)
      // confirm: false = this group alone; the server still checks every answer's format.
      const next = await saveProfileAnswers({ answers, confirm: false, skipped: d.skipped })
      const merged = { ...next, answers: { ...next.answers, photo: state.answers.photo } }
      const nb = draftOf(merged)
      setBase(nb)
      setD(nb)
      setTried(false)
      setSaved(true)
      onSaved(merged)
      say(`${S.name} saved`)
    } catch (e) {
      say(e instanceof Error && e.message ? e.message : "Something went wrong. Try again.", true)
    } finally {
      setSaving(false)
    }
  }
  const discard = () => (setD(base), setTried(false))

  const nextGroup = group < SECTIONS.length - 1 ? group + 1 : null
  const nErr = Object.keys(shown).length

  return (
    <div key={`g-${group}`} className="body ag">
      <Link href="/profile/answers" className="lk ag-back">
        <ArrowLeft size={15} aria-hidden="true" />
        Form answers
      </Link>

      <div className="hd">
        <div className="ht">
          <h2>{S.name}</h2>
          <p>{S.hint}</p>
        </div>
        <span className={`ag-count${doneOf(S.qs) === S.qs.length ? " full" : ""}`}>
          {doneOf(S.qs)} of {S.qs.length} answered
        </span>
      </div>

      <nav className="ag-tabs" aria-label="Question groups">
        {SECTIONS.map((x, i) => {
          const full = x.qs.filter((q) => ANSWER_GROUPS[i].keys.some((y) => y.k === q.k)).every(isDone)
          return (
            <Link key={x.name} href={`/profile/answers/${ANSWER_SLUGS[i]}`} scroll={false} className={`ag-tab${i === group ? " on" : ""}`} aria-current={i === group ? "page" : undefined}>
              <span className={`ag-dot${full ? " full" : ""}`} aria-hidden="true">
                {full && <Check size={10} strokeWidth={3.2} />}
              </span>
              {TAB[i] ?? x.name}
            </Link>
          )
        })}
      </nav>

      <div className="ag-grid">
        {S.qs.map((q, i) => (
          <QuestionCard key={q.k} i={i} q={q} d={d} done={isDone(q)} err={shown[q.k]} set={set} setMoney={setMoney} setGrad={setGrad} none={isNone(q, answersOf(d), d.skipped)} setNone={(on) => setNone(q, on)} />
        ))}
      </div>

      <div className="ag-bar" role="region" aria-label="Save this group">
        <span className="ag-state" aria-live="polite">
          {nErr ? (
            <span style={{ color: "#B42318" }}>{nErr === 1 ? "One answer needs you. It is marked in red." : `${nErr} answers need you. They are marked in red.`}</span>
          ) : dirty ? (
            "You have unsaved changes"
          ) : saved && nextGroup !== null ? (
            <Link className="lk" href={`/profile/answers/${ANSWER_SLUGS[nextGroup]}`}>
              Next: {ANSWER_GROUPS[nextGroup].name}
              <ArrowRight size={14} aria-hidden="true" style={{ marginLeft: 4, verticalAlign: -2 }} />
            </Link>
          ) : (
            'Plato always writes cover letters and answers "Why us?" questions for you.'
          )}
        </span>
        <button type="button" className="btn btn-s" disabled={!dirty || saving} onClick={discard} style={{ height: 42 }}>
          Discard
        </button>
        <button type="button" className={`btn btn-p${saved && !dirty ? " saved" : ""}`} disabled={(!dirty && !tried) || saving} onClick={() => void save()} style={{ height: 42, minWidth: 140 }}>
          {saving ? <span className="spin" aria-hidden="true" /> : saved && !dirty ? <Check size={16} className="tick" aria-hidden="true" /> : null}
          {saving ? "Saving…" : saved && !dirty ? "Saved" : "Save changes"}
        </button>
      </div>
    </div>
  )
}

type CardProps = {
  i: number
  q: Question
  d: Draft
  done: boolean
  err?: string
  set: <K extends keyof ProfileAnswers>(k: K, v: ProfileAnswers[K]) => void
  setMoney: (k: "pay" | "cur", part: Partial<Money>) => void
  setGrad: (part: Partial<Grad>) => void
  none: boolean
  setNone: (on: boolean) => void
}

// One question as a card: its name, Required, the hint, then its control.
function QuestionCard({ i, q, d, done, err, set, setMoney, setGrad, none, setNone }: CardProps) {
  const k = q.k
  const a = d.a
  const eid = `qa-${k}-err`
  const inv = (bad = !!err) => (bad ? { "aria-invalid": true as const, "aria-describedby": eid } : {})
  const chips = (names: string[], key: keyof ProfileAnswers = (q.optKey ?? k) as keyof ProfileAnswers) => (
    <div className="ag-chips" role="group" aria-label={q.label}>
      {names.map((name) => {
        const on = a[key] === name
        return (
          <button key={name} type="button" className={`chp${on ? " on" : ""}${err && key === k && !a[key] ? " need" : ""}`} aria-pressed={on} onClick={() => set(key as "gender", on ? "" : name)}>
            {name}
          </button>
        )
      })}
    </div>
  )
  // One press adds: the Gulf at once, and where you live or hold a passport.
  const quick = (list: string[], put: (v: string[]) => void, items: string[]) => {
    const add = items.filter((n) => n && !list.some((m) => same(m, n)))
    const gulf = GULF.filter((n) => !list.some((m) => same(m, n)))
    if (!add.length && !gulf.length) return null
    return (
      <div className="ag-quick">
        {add.map((n) => (
          <button key={n} type="button" className="chp sm ghost" onClick={() => put([...list, n])}>
            <Plus size={13} aria-hidden="true" />
            {n}
          </button>
        ))}
        {k !== "nationality" && gulf.length > 0 && (
          <button type="button" className="chp sm ghost" onClick={() => put([...list, ...gulf])}>
            <Plus size={13} aria-hidden="true" />
            Gulf countries
          </button>
        )}
      </div>
    )
  }
  const homeBad = err ? (!a.country ? "country" : !a.city.trim() || /city/.test(err) ? "city" : "street") : null
  const langNames = a.langs2.map((l) => l.name)

  return (
    <div id={`qa-${k}`} className={`qa${WIDE.has(q.kind) ? " wide" : ""}${err ? " bad" : ""}`} style={{ "--i": i } as CSSProperties}>
      <div className="qa-h">
        <span className={`qa-ok${done && !err ? " on" : ""}`} aria-hidden="true">
          {done && !err && <Check size={11} strokeWidth={3.2} />}
        </span>
        <span className="qa-t">{q.label}</span>
        <span className="qa-tag req">Required</span>
      </div>
      <p className="qa-hint">{q.hint}</p>

      <div className="qa-c">
        {!q.kind && chips(q.opts ?? [])}

        {q.kind === "date" && <DateSelect label={q.label} value={(a[k] as string) ?? ""} onChange={(v) => set("dob", v)} {...birthRange()} invalid={!!err} describedBy={err ? eid : undefined} classNames={{ day: "h-11 w-[88px]", month: "h-11 w-36", year: "h-11 w-28" }} />}

        {q.kind === "countries" && (
          <>
            <OptionCombobox id={k} options={COUNTRY_OPTS} value={a[k as "work"]} max={k === "nationality" ? 5 : 30} onChange={(v) => set(k as "work", v)} placeholder={a[k as "work"].length ? "Add another country" : q.ph} invalid={!!err} describedBy={err ? eid : undefined} />
            {k === "nationality" ? quick(a.nationality, (v) => set("nationality", v.slice(0, 5)), q.sug ?? []) : quick(a.work, (v) => set("work", v.slice(0, 30)), [a.country, ...a.nationality])}
          </>
        )}

        {q.kind === "home" && (
          <>
            <div className="ag-row">
              <SearchSelect label="Country you live in" placeholder="Country" options={COUNTRY_OPTS} value={a.country} onChange={(v) => set("country", v)} invalid={homeBad === "country"} describedBy={err ? eid : undefined} className="ag-w2" inputClassName="h-11 rounded-[11px]" />
              <input className="inp ag-w2" aria-label="City" {...inv(homeBad === "city")} autoComplete="address-level2" maxLength={80} value={a.city} placeholder="City, e.g. Cairo" onChange={(e) => set("city", e.target.value)} />
            </div>
            <label className="ag-ico">
              <MapPin size={16} aria-hidden="true" />
              <input className="inp" aria-label="Street and area" {...inv(homeBad === "street")} autoComplete="street-address" maxLength={200} value={a.address} placeholder={q.ph} onChange={(e) => set("address", e.target.value)} />
            </label>
          </>
        )}

        {q.kind === "grad" && (
          <div className="ag-row">
            <input className="inp ag-w2" aria-label="Graduation year" {...inv(!!err && !/GPA/.test(err))} type="number" inputMode="numeric" min={GRAD_YEARS.min} max={GRAD_YEARS.max} step={1} value={d.grad.year} placeholder="Year, e.g. 2024" onChange={(e) => setGrad({ year: e.target.value })} />
            <input className="inp ag-w2" aria-label="GPA, optional" {...inv(!!err && /GPA/.test(err))} type="number" inputMode="decimal" min={0.01} max={100} step="any" value={d.grad.gpa} placeholder="GPA (optional)" onChange={(e) => setGrad({ gpa: e.target.value })} />
          </div>
        )}

        {q.kind === "langs" && (
          <>
            {a.langs2.length > 0 && (
              <div className="ag-langs">
                {a.langs2.map((l, j) => (
                  <div key={`${l.name}-${j}`} className="ag-lang">
                    <span className="ag-ln">{l.name}</span>
                    <div className="ag-chips" role="group" aria-label={`${l.name} level`}>
                      {LEVELS.map((lv) => (
                        <button key={lv} type="button" className={`chp sm${l.level === lv ? " on" : ""}${err && !l.level ? " need" : ""}`} aria-pressed={l.level === lv} onClick={() => set("langs2", a.langs2.map((y, x) => (x === j ? { ...y, level: y.level === lv ? "" : lv } : y)))}>
                          {lv}
                        </button>
                      ))}
                    </div>
                    <button type="button" className="ag-x" aria-label={`Remove ${l.name}`} onClick={() => set("langs2", a.langs2.filter((_, x) => x !== j))}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <OptionCombobox id={k} options={LANGUAGE_OPTS.filter((o) => !langNames.some((n) => same(n, o.value)))} value={[]} onChange={(v) => v[0] && set("langs2", [...a.langs2, { name: v[0], level: "" }])} placeholder={q.ph} invalid={!!err && !a.langs2.length} describedBy={err ? eid : undefined} />
            {quick(langNames, (v) => set("langs2", [...a.langs2, ...v.filter((n) => !langNames.includes(n)).map((name) => ({ name, level: "" }))]), q.sug ?? [])}
          </>
        )}

        {q.kind === "money" && (
          <>
            <div className="ag-row">
              <input className="inp ag-amt" aria-label={`${q.label}: amount`} {...inv(!!err && !/currency/i.test(err))} type="number" inputMode="decimal" min={1} max={MAX_SALARY} step="any" value={d.money[k as "pay"].amount} placeholder={q.ph} onChange={(e) => setMoney(k as "pay", { amount: e.target.value })} />
              <SearchSelect label={`${q.label}: currency`} placeholder="Currency" options={CURRENCIES} value={d.money[k as "pay"].currency} onChange={(v) => setMoney(k as "pay", { currency: v })} invalid={!!err && !d.money[k as "pay"].currency} describedBy={err ? eid : undefined} className="ag-cur" inputClassName="h-11 rounded-[11px]" />
              <FormSelect label={`${q.label}: per`} value={d.money[k as "pay"].period} options={PERIODS} onChange={(v) => setMoney(k as "pay", { period: v as Money["period"] })} className="ag-per h-11 rounded-[11px]" alignItemWithTrigger={false} />
            </div>
            {q.opts && chips(q.opts)}
            {q.none && (
              <div className="ag-chips">
                <button type="button" className={`chp${none ? " on" : ""}`} aria-pressed={none} onClick={() => setNone(!none)}>
                  {q.none}
                </button>
              </div>
            )}
          </>
        )}

        {q.kind === "notice" && <Notice value={a.notice} set={(v) => set("notice", v)} bad={!!err} eid={eid} />}

        {q.kind === "relocate" && (
          <>
            {chips(q.opts ?? [])}
            {a.relocate === SPECIFIC && (
              <>
                <OptionCombobox id="relocate_to" options={COUNTRY_OPTS} value={a.relocate_to} max={20} onChange={(v) => set("relocate_to", v)} placeholder={a.relocate_to.length ? "Add another country" : "Which countries? Search a country"} invalid={!!err} describedBy={err ? eid : undefined} />
                {quick(a.relocate_to, (v) => set("relocate_to", v.slice(0, 20)), [])}
              </>
            )}
          </>
        )}

        {q.kind === "refs" && <References refs={a.refs} people={a.people} setRefs={(v) => set("refs", v)} setPeople={(v) => set("people", v)} showErrors={!!err} />}

        {err && (
          <span id={eid} className="ferr" role="alert">
            {err}
          </span>
        )}
      </div>
    </div>
  )
}

// Notice period: the three usual answers, or a number of weeks.
function Notice({ value, set, bad, eid }: { value: string; set: (v: string) => void; bad: boolean; eid: string }) {
  const [weeks, setWeeks] = useState(() => (NOTICE_CHIPS.includes(value) ? "" : weeksOf(value)))
  return (
    <div className="ag-row" style={{ alignItems: "center" }}>
      <div className="ag-chips" role="group" aria-label="Notice period">
        {NOTICE_CHIPS.map((name) => {
          const on = value === name
          return (
            <button key={name} type="button" className={`chp${on ? " on" : ""}${bad && !value ? " need" : ""}`} aria-pressed={on} onClick={() => (setWeeks(""), set(on ? "" : name))}>
              {name}
            </button>
          )
        })}
      </div>
      <span style={{ fontSize: 13, color: "#4A5B73" }}>or</span>
      <label className="ag-suf">
        <input
          className="inp"
          aria-label="Notice period in weeks"
          {...(bad ? { "aria-invalid": true as const, "aria-describedby": eid } : {})}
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
        <span aria-hidden="true">weeks</span>
      </label>
    </div>
  )
}

// References: "Available on request", or up to three people, each a small card of fields.
function References({ refs, people, setRefs, setPeople, showErrors }: { refs: string; people: Reference[]; setRefs: (v: string) => void; setPeople: (v: Reference[]) => void; showErrors: boolean }) {
  const adding = refs === "Add people"
  const pick = (v: string) => {
    const next = refs === v ? "" : v
    setRefs(next)
    if (next === "Add people" && !people.length) setPeople([emptyReference()])
  }
  const edit = (i: number, part: Partial<Reference>) => setPeople(people.map((p, x) => (x === i ? { ...p, ...part } : p)))
  return (
    <>
      <div className="ag-chips" role="group" aria-label="References">
        {["Available on request", "Add people"].map((v) => (
          <button key={v} type="button" className={`chp${refs === v ? " on" : ""}${showErrors && !refs ? " need" : ""}`} aria-pressed={refs === v} onClick={() => pick(v)}>
            {v}
          </button>
        ))}
      </div>
      {adding && (
        <div className="ag-refs">
          {people.map((p, i) => {
            const e = showErrors ? checkReference(p) : {}
            const listed = !p.relation || (RELATIONS as string[]).includes(p.relation) || p.relation === OTHER_RELATION
            return (
              <div key={i} className="ag-ref">
                <div className="ag-ref-h">
                  <span>Reference {i + 1}</span>
                  <button type="button" className="ag-x" aria-label={`Remove reference ${i + 1}`} onClick={() => setPeople(people.filter((_, x) => x !== i))}>
                    <Trash2 size={15} />
                  </button>
                </div>
                <div className="ag-ref-g">
                  <Field label="Full name" err={e.name}>
                    <input className="inp" aria-invalid={!!e.name} maxLength={80} value={p.name} placeholder="e.g. Sara Ahmed" onChange={(ev) => edit(i, { name: ev.target.value })} />
                  </Field>
                  <Field label="How they know you" err={e.relation}>
                    <FormSelect label="How they know you" value={listed ? p.relation : OTHER_RELATION} options={REL_OPTS} onChange={(v) => edit(i, { relation: v })} invalid={!!e.relation} className="h-11 rounded-[11px]" alignItemWithTrigger={false} />
                    {(!listed || p.relation === OTHER_RELATION) && <input className="inp" aria-label="Say how they know you" maxLength={60} value={p.relation === OTHER_RELATION ? "" : p.relation} placeholder="e.g. Mentor" onChange={(ev) => edit(i, { relation: ev.target.value || OTHER_RELATION })} />}
                  </Field>
                  <Field label="Company (optional)">
                    <input className="inp" maxLength={80} value={p.company} placeholder="Where you worked together" onChange={(ev) => edit(i, { company: ev.target.value })} />
                  </Field>
                  <Field label="Email" err={e.email}>
                    <input className="inp" aria-invalid={!!e.email} type="email" maxLength={120} value={p.email} placeholder="sara@company.com" onChange={(ev) => edit(i, { email: ev.target.value })} />
                  </Field>
                  <Field label="Phone" err={e.phone}>
                    <input className="inp" aria-invalid={!!e.phone} type="tel" maxLength={30} value={p.phone} placeholder="+20 100 123 4567" onChange={(ev) => edit(i, { phone: ev.target.value })} />
                  </Field>
                </div>
              </div>
            )
          })}
          {people.length < MAX_REFERENCES && (
            <button type="button" className="btn btn-s" style={{ height: 40, alignSelf: "flex-start" }} onClick={() => setPeople([...people, emptyReference()])}>
              <UserPlus size={16} aria-hidden="true" />
              Add a person
            </button>
          )}
        </div>
      )}
    </>
  )
}

function Field({ label, err, children }: { label: string; err?: string; children: ReactNode }) {
  return (
    <div className="fl">
      <span className="flab">{label}</span>
      {children}
      {err && <span className="ferr">{err}</span>}
    </div>
  )
}
