"use client"

import { useState } from "react"
import { Check, Mail, Pencil, Phone, UserPlus, UserRound, X } from "lucide-react"
import { FormSelect } from "@/components/form-select"
import type { Reference } from "@/lib/preferences/schema"
import { MAX_REFERENCES, OTHER_RELATION, RELATIONS, checkReference, emptyReference, type RefErrors } from "./questions"

// References (board 1b, "Experience, pay and links"): "Available on request", or up to three people as
// cards. A card opens as a small form (name, how they know you, company, email and/or phone), checks
// itself on Done and closes into one line. Every keystroke goes into the answers, so the draft keeps it.
const REL_OPTS = [...RELATIONS, OTHER_RELATION].map((r) => ({ value: r, label: r }))
const POP = "ob-pop"
const isListed = (rel: string) => (RELATIONS as string[]).includes(rel)
// Indexes after the card at `i` is removed.
const without = (s: Set<number>, i: number) => new Set([...s].filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)))

type Props = {
  refs: string
  people: Reference[]
  setRefs: (v: string) => void
  setPeople: (v: Reference[]) => void
  // Continue / Next was pressed: every card shows its problems and the wrong ones open.
  showErrors: boolean
  err?: string
}

export function ReferencesEditor({ refs, people, setRefs, setPeople, showErrors, err }: Props) {
  // Cards open as forms: on load, the ones not finished (an old free-text answer read into cards).
  const [open, setOpen] = useState<Set<number>>(() => new Set(people.flatMap((p, i) => (Object.keys(checkReference(p)).length ? [i] : []))))
  // Cards whose Done was pressed: their problems show from then on.
  const [checked, setChecked] = useState<Set<number>>(() => new Set())
  const adding = refs === "Add people"
  const bad = people.map((p) => Object.keys(checkReference(p)).length > 0)

  // Continue found a wrong card: it shows open, so the reason is beside the field.
  const isOpen = (i: number) => open.has(i) || (showErrors && bad[i])

  const pick = (v: string) => {
    const next = refs === v ? "" : v
    setRefs(next)
    // "Add people" with nobody yet starts the first card.
    if (next === "Add people" && !people.length) {
      setPeople([emptyReference()])
      setOpen(new Set([0]))
    }
  }
  const add = () => {
    setPeople([...people, emptyReference()])
    setOpen((cur) => new Set([...cur, people.length]))
  }
  const remove = (i: number) => {
    setPeople(people.filter((_, x) => x !== i))
    setOpen((cur) => without(cur, i))
    setChecked((cur) => without(cur, i))
  }
  const edit = (i: number, part: Partial<Reference>) => setPeople(people.map((p, x) => (x === i ? { ...p, ...part } : p)))
  const done = (i: number) => {
    setChecked((cur) => new Set([...cur, i]))
    if (!bad[i]) setOpen((cur) => new Set([...cur].filter((x) => x !== i)))
  }

  return (
    <>
      <div className="cg">
        {["Available on request", "Add people"].map((v) => (
          <button key={v} type="button" className={`ch ${refs === v ? "on" : ""}`} aria-pressed={refs === v} onClick={() => pick(v)}>
            {v === "Add people" ? "Name them now" : v}
          </button>
        ))}
      </div>
      {adding && (
        <div className="refl">
          {people.map((p, i) =>
            isOpen(i) ? (
              <RefForm key={i} i={i} p={p} errs={showErrors || checked.has(i) ? checkReference(p) : {}} edit={(part) => edit(i, part)} done={() => done(i)} remove={() => remove(i)} />
            ) : (
              <div key={i} className={`ref ${showErrors && bad[i] ? "bad" : ""}`}>
                <span className="si" aria-hidden="true">
                  <UserRound size={18} />
                </span>
                <div className="refb">
                  <span className="refn">{p.name || "No name yet"}</span>
                  <span className="refm">{[p.relation, p.company].filter(Boolean).join(" · ")}</span>
                  <span className="refc">
                    {p.email && (
                      <span>
                        <Mail size={13} />
                        {p.email}
                      </span>
                    )}
                    {p.phone && (
                      <span>
                        <Phone size={13} />
                        {p.phone}
                      </span>
                    )}
                  </span>
                </div>
                <button type="button" className="add" aria-label={`Edit ${p.name || "this reference"}`} onClick={() => setOpen((cur) => new Set([...cur, i]))}>
                  <Pencil size={15} />
                  Edit
                </button>
                <button type="button" className="add rm" aria-label={`Remove ${p.name || "this reference"}`} title="Remove" onClick={() => remove(i)}>
                  <X size={16} />
                </button>
              </div>
            )
          )}
          {people.length < MAX_REFERENCES ? (
            <button type="button" className="add refadd" onClick={add}>
              <UserPlus size={16} />
              {people.length ? "Add another person" : "Add a person"}
            </button>
          ) : (
            <span className="qh">That&apos;s the most forms ask for: {MAX_REFERENCES} people.</span>
          )}
        </div>
      )}
      {err && (
        <p id="refs-err" className="ferr" role="alert">
          {err}
        </p>
      )}
    </>
  )
}

function RefForm({ i, p, errs, edit, done, remove }: { i: number; p: Reference; errs: RefErrors; edit: (part: Partial<Reference>) => void; done: () => void; remove: () => void }) {
  const id = (f: string) => `ref-${i}-${f}`
  // "Other": the select shows Other and a box beside it takes their own words (kept as the relation).
  const other = !!p.relation && !isListed(p.relation)
  const inv = (f: keyof Reference) => (errs[f] ? { "aria-invalid": true as const, "aria-describedby": id(`${f}-err`) } : {})
  const msg = (f: keyof Reference) =>
    errs[f] ? (
      <span id={id(`${f}-err`)} className="ferr">
        {errs[f]}
      </span>
    ) : null
  return (
    <div className="ref edit" role="group" aria-label={`Reference ${i + 1}`}>
      <div className="refg">
        <div className="fld">
          <label className="fll" htmlFor={id("name")}>
            Full name <span className="rq">*</span>
          </label>
          <input id={id("name")} className="fi" {...inv("name")} autoComplete="off" maxLength={80} value={p.name} placeholder="e.g. Sara Adel" onChange={(e) => edit({ name: e.target.value })} autoFocus={!p.name} />
          {msg("name")}
        </div>
        <div className="fld">
          <span className="fll" id={id("rel-l")}>
            How they know you <span className="rq">*</span>
          </span>
          <FormSelect label="How they know you" value={other ? OTHER_RELATION : p.relation} options={REL_OPTS} placeholder="Pick one" onChange={(v) => edit({ relation: v })} invalid={!!errs.relation && !other} describedBy={errs.relation ? id("relation-err") : undefined} className="fi" contentClassName={POP} alignItemWithTrigger={false} />
          {other && (
            <input
              id={id("relation")}
              className="fi"
              aria-label="How they know you, in your words"
              {...inv("relation")}
              maxLength={60}
              value={p.relation === OTHER_RELATION ? "" : p.relation}
              placeholder="e.g. Mentor, Team lead"
              autoFocus={p.relation === OTHER_RELATION}
              onChange={(e) => edit({ relation: e.target.value.trim() ? e.target.value : OTHER_RELATION })}
            />
          )}
          {msg("relation")}
        </div>
        <div className="fld">
          <label className="fll" htmlFor={id("company")}>
            Company <span className="opt">Optional</span>
          </label>
          <input id={id("company")} className="fi" autoComplete="off" maxLength={80} value={p.company} placeholder="Where you worked together" onChange={(e) => edit({ company: e.target.value })} />
        </div>
        <div className="fld">
          <label className="fll" htmlFor={id("email")}>
            Email
          </label>
          <input id={id("email")} className="fi" {...inv("email")} type="email" inputMode="email" autoComplete="off" spellCheck={false} maxLength={120} value={p.email} placeholder="sara@company.com" onChange={(e) => edit({ email: e.target.value })} />
          {msg("email")}
        </div>
        <div className="fld">
          <label className="fll" htmlFor={id("phone")}>
            Phone
          </label>
          <input id={id("phone")} className="fi" {...inv("phone")} type="tel" inputMode="tel" autoComplete="off" maxLength={30} value={p.phone} placeholder="+20 100 123 4567" onChange={(e) => edit({ phone: e.target.value })} />
          {msg("phone")}
        </div>
      </div>
      <div className="refa">
        <span className="qh">An email or a phone is needed, so employers can reach them.</span>
        <button type="button" className="add rm refrm" onClick={remove}>
          <X size={15} />
          Remove
        </button>
        <button type="button" className="btn btn-p refok" onClick={done}>
          <Check size={16} />
          Done
        </button>
      </div>
    </div>
  )
}
