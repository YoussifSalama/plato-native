"use client"

import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check, Circle, LoaderCircle, X } from "lucide-react"
import { cn } from "cn"
import { BoardMark, CompanyTile } from "@/components/board-ui"
import { JobHead, NeedStep } from "@/app/(app)/applications/parts"
import { listNeeds } from "@/lib/applications/api"
import { applicationHref } from "@/lib/jobs/application-status"
import { usePoll } from "@/lib/use-poll"
import { getExtensionProgress, type ExtensionProgress } from "@/lib/extension/api"

// What the browser extension is doing, available on every page. It only READS the state the extension already
// records on the server; it never controls the extension.
function useProgress(open: boolean) {
  const [data, setData] = useState<ExtensionProgress | null>(null)
  useEffect(() => {
    let alive = true
    const load = () =>
      getExtensionProgress()
        .then((d) => alive && setData(d))
        .catch(() => undefined)
    load()
    const id = setInterval(load, open ? 4000 : 15000) // faster while it is on screen
    // Linking (here or in the extension's panel) shows at once, not on the next tick: the pill said
    // "not linked" next to a linked sidebar.
    window.addEventListener("plato:extension-linked", load)
    window.addEventListener("plato:applications-changed", load) // the live stream: a job skipped or removed shows now
    window.addEventListener("focus", load)
    return () => {
      alive = false
      clearInterval(id)
      window.removeEventListener("plato:extension-linked", load)
      window.removeEventListener("plato:applications-changed", load)
      window.removeEventListener("focus", load)
    }
  }, [open])
  return data
}

// The drawer is portalled to <body>: the sidebar is a backdrop-filtered glass panel, which
// would otherwise become the containing block of this fixed drawer and trap it inside.
const noop = () => () => {}
const useMounted = () => useSyncExternalStore(noop, () => true, () => false)

// "Plato activity" (design board 3b): what needs the seeker, what is happening now, what is done today.
const BOX: CSSProperties = { display: "flex", flexDirection: "column", gap: 7, padding: "12px 14px", borderRadius: 14 }
const STEP_AT = { tailoring: 0, ready: 0, working: 1, sent: 3 } as Record<string, number>

// The first jobs that need the seeker, answered right here with the same cards as the Applications page.
const FIRST = 3
function NeedsHere({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const { data } = usePoll("activity-needs", () => listNeeds(FIRST), () => 10_000)
  return (
    <div className="pb-apps" style={{ background: "none", display: "flex", flexDirection: "column", gap: 10 }} aria-busy={!data}>
      {data?.items.map((r) => (
        <div key={r.key} className="mc ask">
          <JobHead row={r} />
          <NeedStep
            row={r}
            small
            onOpen={() => {
              onClose()
              router.push(r.application_id ? applicationHref(r.application_id) : "/applications?tab=needs")
            }}
            onDone={() => undefined}
          />
        </div>
      ))}
    </div>
  )
}

function ProgressDrawer({ open, onClose, data }: { open: boolean; onClose: () => void; data: ExtensionProgress | null }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])
  const needs = data?.recent.filter((r) => r.stage === "needs") ?? []
  const now = data?.recent.filter((r) => r.stage === "working") ?? []
  const waiting = data?.counts.waiting ?? 0
  const today = data?.today
  const status = !data ? "Loading…" : !data.linked ? "Chrome isn't connected yet" : now.length ? "Working" : data.online ? "Ready" : "Chrome isn't running Plato right now"
  const done = today
    ? ([
        [today.sent, `Sent ${today.sent} application${today.sent === 1 ? "" : "s"}`, "/applications?tab=applied"],
        [today.tailored, `Tailored ${today.tailored} CV${today.tailored === 1 ? "" : "s"}`, "/applications/live"],
        [today.found, `Found ${today.found} new match${today.found === 1 ? "" : "es"}`, "/jobs"],
      ] as const).filter(([n]) => n > 0)
    : []
  return (
    <aside aria-label="Plato activity" aria-hidden={!open} inert={!open} className={cn("pb pb-act", open && "open")}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 20px", borderBottom: "1px solid #EEF2F7" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <BoardMark size={32} radius={9} />
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>Plato activity</h2>
            <span style={{ fontSize: 12.5, color: "#4A5B73", display: "flex", alignItems: "center", gap: 6 }}>
              {now.length ? <span className="dot" aria-hidden="true" style={{ width: 6, height: 6 }} /> : <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: "50%", background: data?.online ? "#19A463" : "#B5C4D6" }} />}
              {status}
            </span>
          </div>
        </div>
        <button type="button" className="iconbtn" aria-label="Close" onClick={onClose} style={{ width: 40, height: 40, border: 0 }}>
          <X size={20} aria-hidden />
        </button>
      </header>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", padding: "14px 20px", display: "flex", flexDirection: "column", gap: 18 }}>
        {data && !data.linked && (
          <section style={{ ...BOX, background: "#F0F6FE", border: "1px solid #C9DCF5" }}>
            <span style={{ fontSize: 14.5, fontWeight: 700 }}>Connect Chrome, once</span>
            <span style={{ fontSize: 13.5, color: "#33445C", lineHeight: 1.45 }}>Plato fills the forms in your own Chrome, where you are already signed in.</span>
            <Link href="?connect=chrome" onClick={onClose} className="btn btn-p" style={{ height: 36, alignSelf: "flex-start" }}>
              Connect Chrome
            </Link>
          </section>
        )}
        {needs.length > 0 && (
          <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h3 className="eyebrow" style={{ color: "#8A5200" }}>
              Needs you · {data!.counts.needsYou}
            </h3>
            {open && <NeedsHere onClose={onClose} />}
            <Link href="/applications?tab=needs" onClick={onClose} className="btn btn-p" style={{ height: 36, alignSelf: "flex-start" }}>
              {data!.counts.needsYou === 1 ? "See it in Applications" : `See all ${data!.counts.needsYou}`}
            </Link>
          </section>
        )}
        {(now.length > 0 || waiting > 0) && (
          <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h3 className="eyebrow">Working now</h3>
            {now.slice(0, 3).map((r) => {
              const at = r.step === "Sending now" ? 2 : (STEP_AT[r.stage] ?? 1)
              const steps = [...(r.resume_choice === "tailored" ? ["CV tailored"] : []), "Filling the form", "Sending it"]
              const on = at - (r.resume_choice === "tailored" ? 0 : 1)
              return (
                <div key={r.id} style={{ ...BOX, gap: 10, background: "#F7FAFD", border: "1px solid #C9DCF5" }}>
                  <div style={{ display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
                    <CompanyTile name={r.company} logo={r.logo} domain={r.domain} />
                    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                      <span style={{ fontSize: 14.5, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.title}</span>
                      <span style={{ fontSize: 13, color: "#4A5B73" }}>{r.company}</span>
                    </div>
                  </div>
                  <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6, fontSize: 14 }}>
                    {steps.map((label, i) => (
                      <li key={label} style={{ display: "flex", gap: 10, alignItems: "center", fontWeight: i === on ? 700 : 400, color: i > on ? "#7A8BA3" : undefined }}>
                        {i < on ? <Check size={18} color="#19A463" aria-hidden /> : i === on ? <LoaderCircle size={18} color="#0A57B8" className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Circle size={18} color="#D5DFEA" aria-hidden />}
                        {label}
                      </li>
                    ))}
                  </ol>
                </div>
              )
            })}
            {waiting > 0 && <span style={{ fontSize: 13.5, color: "#4A5B73" }}>{now.length ? `Next: ${waiting} more in line` : `${waiting} in line`}</span>}
            <Link href="/applications/live" onClick={onClose} className="btn btn-s" style={{ height: 36, alignSelf: "flex-start" }}>
              See every job
            </Link>
          </section>
        )}
        {done.length > 0 && (
          <section style={{ display: "flex", flexDirection: "column" }}>
            <h3 className="eyebrow" style={{ marginBottom: 6 }}>
              Done today
            </h3>
            {done.map(([, label, href]) => (
              <div key={label} className="ln">
                <Check size={18} color="#19A463" aria-hidden />
                <span style={{ flex: 1 }}>{label}</span>
                <Link href={href} onClick={onClose} style={{ fontWeight: 600 }}>
                  View
                </Link>
              </div>
            ))}
          </section>
        )}
        {data?.linked && !needs.length && !now.length && !waiting && !done.length && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, textAlign: "center", padding: 20 }}>
            <BoardMark size={48} radius={14} />
            <b style={{ fontSize: 16, marginTop: 4 }}>Nothing going on right now</b>
            <span style={{ fontSize: 13.5, lineHeight: 1.5, color: "#4A5B73" }}>Pick jobs and Plato starts on them right away. What it does shows here.</span>
            <Link href="/jobs" onClick={onClose} className="btn btn-p" style={{ height: 40, marginTop: 6 }}>
              Find jobs
            </Link>
          </div>
        )}
      </div>
    </aside>
  )
}

// Top bar pill: "● Plato · applying 2" / "● Plato · ready". Opens the same drawer.
// `board`: the find-jobs boards' top bar pill ("Plato · applying 3 of 10" with a pulsing dot, "Plato · ready" green).
export function PlatoStatusPill({ board = false }: { board?: boolean }) {
  const [open, setOpen] = useState(false)
  const data = useProgress(open)
  const close = useCallback(() => setOpen(false), [])
  const mounted = useMounted()
  useEffect(() => {
    const on = () => setOpen(true)
    window.addEventListener("plato:open-extension-progress", on)
    return () => window.removeEventListener("plato:open-extension-progress", on)
  }, [])
  const active = data?.active ?? 0
  const needs = data?.counts.needsYou ?? 0
  // "applying" counts only the jobs being worked on; ones waiting on the person read as "need you".
  const working = data?.counts.working ?? 0
  const label = !data ? "Plato" : !data.linked ? "Plato · not linked" : working ? `Plato · applying ${working}` : needs ? `Plato · ${needs} need you` : data.online ? "Plato · ready" : "Plato · offline"
  const dot = !data || !data.linked || (!data.online && !active) ? "bg-lavender" : working ? "bg-azure animate-pulse" : needs ? "bg-warning" : "bg-success"
  if (board) {
    const waiting = data?.counts.waiting ?? 0
    const text = working ? `Plato · applying ${working} of ${working + waiting}` : label
    const color = !data || !data.linked || (!data.online && !active) ? "#B5C4D6" : needs ? "#F5B841" : "#19A463"
    return (
      <>
        <button type="button" data-ai="nav.extension-progress" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={text} className="pill" style={{ gap: 10 }}>
          {working ? <span className="dot" aria-hidden="true" /> : <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: color }} />}
          {/* a phone has room for the count only; the dot says the rest */}
          <span className="hidden sm:inline">{text}</span>
          {working > 0 && <span className="sm:hidden">{`${working}/${working + waiting}`}</span>}
        </button>
        {mounted && createPortal(<ProgressDrawer open={open} onClose={close} data={data} />, document.body)}
      </>
    )
  }
  return (
    <>
      <button type="button" data-ai="nav.extension-progress" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="What the Plato extension is doing: jobs it's applying to or waiting on you for. Click for details." className="surface-panel flex h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-[13px] font-semibold text-foreground tabular-nums transition-colors hover:border-primary-line sm:px-3.5">
        <span className={cn("size-2 rounded-full", dot)} aria-hidden />
        <span className="hidden sm:inline">{label}</span>
      </button>
      {mounted && createPortal(<ProgressDrawer open={open} onClose={close} data={data} />, document.body)}
    </>
  )
}
