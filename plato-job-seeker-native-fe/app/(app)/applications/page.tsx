"use client"

import { Suspense, useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, ArrowRight, Check, CircleAlert, FileText, PencilLine, RotateCw, Send, SkipForward } from "lucide-react"
import { BoardMark } from "@/components/board-ui"
import { ApplyChoose } from "../jobs/components/apply-choose"
import { getApplyQueue, getApplyReadiness, retryApplication, type ApplyQueue, type ApplyReadiness } from "@/lib/jobs/api"
import { applicationHref, failureLabel } from "@/lib/jobs/application-status"
import { JOBS_HOME } from "@/lib/jobs/links"
import { detailsHref } from "@/lib/readiness-link"
import { usePoll } from "@/lib/use-poll"
import { applicationsChanged, errorText, getBoard, listGroup, type AppRow, type Board, type Group, type Page } from "@/lib/applications/api"
import { day, DetailsDrawer, Empty, JobHead, NeedStep, Pager, Problem, TONE } from "./parts"
import { ROUND_BOX_ID, RoundBox } from "./round"

// Applications (design board 4a): what Plato is working on, what needs the seeker, what was sent. "See all" opens one
// group as a list with pages (?tab=), which is also where the assistant, notifications and the dock link to.
const COL = 6
const PAGE_SIZE = 20
const TABS: { key: string; group: Group; label: string; sub: string }[] = [
  { key: "active", group: "progress", label: "In progress", sub: "Plato is working on these" },
  { key: "needs", group: "needs", label: "Needs you", sub: "One quick step and it's sent" },
  { key: "applied", group: "sent", label: "Sent", sub: "Sent to the company" },
  { key: "problems", group: "failed", label: "Didn't go through", sub: "Nothing was sent for these" },
  { key: "skipped", group: "skipped", label: "Skipped", sub: "Let go before anything was sent" },
]
// Quick while something moves, quiet when nothing does.
const pace = (moving: boolean) => (moving ? 5_000 : 30_000)

function ApplicationsContent() {
  const router = useRouter()
  const params = useSearchParams()
  const focus = params.get("focus")
  const tab = TABS.find((t) => t.key === params.get("tab")) ?? null
  const page = Math.max(0, Number(params.get("page") ?? 1) - 1 || 0)
  const job = params.get("job")
  const [sel, setSel] = useState<AppRow | null>(null)
  const [again, setAgain] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  // A notification about one application opens that application.
  useEffect(() => {
    if (focus) router.replace(applicationHref(focus))
  }, [focus, router])

  // One job's questions on their own (?job=<item>), or all of them. Picked: pushed, so Back returns to all; its
  // questions ran out (auto): replaced. From a card further down (a phone's stacked columns), the box scrolls into view.
  const onJob = useCallback(
    (item: string | null, auto?: boolean) => {
      const q = new URLSearchParams(window.location.search)
      if (item) q.set("job", item)
      else q.delete("job")
      const href = `/applications${q.size ? `?${q}` : ""}`
      if (auto) router.replace(href, { scroll: false })
      else router.push(href, { scroll: false })
      if (item) requestAnimationFrame(() => document.getElementById(ROUND_BOX_ID)?.scrollIntoView({ behavior: "smooth", block: "start" }))
    },
    [router],
  )

  async function retry(row: AppRow) {
    setSel(null)
    setError(null)
    if (row.engine !== "LEGACY") return setAgain([row.job_id])
    try {
      await retryApplication(row.application_id!)
      applicationsChanged()
    } catch (e) {
      setError(errorText(e, e instanceof Error ? e.message : "Could not try this one again."))
    }
  }

  if (focus) return null
  const shared = { onOpen: setSel, onRetry: retry, job, onJob }
  return (
    <div className="pb pb-apps">
      <main className="ap-main">
        {error && (
          <p role="alert" className="ap-err">
            {error}
          </p>
        )}
        {tab ? <GroupList key={tab.key} tab={tab} page={page} {...shared} /> : <BoardView {...shared} />}
      </main>
      <DetailsDrawer row={sel} onClose={() => setSel(null)} onRetry={(r) => void retry(r)} />
      <ApplyChoose
        jobIds={again}
        onClose={() => setAgain(null)}
        onStarted={() => {
          setAgain(null)
          applicationsChanged()
        }}
      />
    </div>
  )
}

const Head = ({ title, sub, children }: { title: string; sub: string; children?: ReactNode }) => (
  <header data-tour="page-header" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
    {children}
    <h1>{title}</h1>
    <p className="ap-sub">{sub}</p>
  </header>
)

type JobPick = { job: string | null; onJob: (item: string | null, auto?: boolean) => void }

function BoardView({ onOpen, onRetry, job, onJob }: { onOpen: (r: AppRow) => void; onRetry: (r: AppRow) => void } & JobPick) {
  const { data: b, error, reload } = usePoll<Board>("board", () => getBoard(COL), (d) => pace(!d || d.progress.total + d.needs.total > 0))
  const toCheck = b?.cvs_to_check ?? 0
  const empty = b && !toCheck && !b.progress.total && !b.needs.total && !b.sent.total && !b.failed.total && !b.skipped.total
  const needs = b ? b.counts.needs : 0 // the server counts it, so the extension panel says the same number
  return (
    <div data-tour-state={!b ? undefined : empty ? "applications.empty" : needs ? "applications.needs" : "applications.list"} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Head title="Applications" sub="Every job Plato applied to for you, and how it's going." />
      <Notices />
      <RoundBox job={job} onJob={onJob} />
      {!b && error ? (
        <Problem text={error} onRetry={() => void reload()} />
      ) : empty ? (
        <Empty icon={<Send size={24} />} title="No applications yet" text="Pick jobs you like and Plato applies to them for you. Each one shows here, from the first step until it is sent." href={JOBS_HOME} cta="Find jobs" />
      ) : (
        <>
          <div className="cols" data-tour="applications-list" aria-busy={!b}>
            <Column name="In progress" sub={TABS[0].sub} bg="#E0F4FB" fg="#035E80" icon={<RotateCw size={18} />} count={b?.progress.total} foot={b && b.progress.total > 0 ? <>{b.progress.total > COL && <SeeAll tab="active" text={`See all ${b.progress.total}`} />}<Link href="/applications/live" className="lk2">See Plato at work</Link></> : null}>
              {!b ? (
                <Waiting n={4} tall />
              ) : b.progress.total ? (
                b.progress.items.map((r, i) => <ProgressCard key={r.key} row={r} i={i} onOpen={onOpen} />)
              ) : (
                <None icon={<Send size={22} />} title="Nothing in progress" text="Pick jobs and Plato starts on them right away." href={JOBS_HOME} cta="Find jobs" />
              )}
            </Column>
            <Column className="needs" name="Needs you" sub={TABS[1].sub} bg="#E8F1FC" fg="#0A57B8" icon={<PencilLine size={18} />} count={b ? needs : undefined} foot={b && needs > 0 ? b.needs.total > COL ? <SeeAll tab="needs" text={`See all ${b.needs.total}`} /> : "Everything else is handled for you" : null}>
              {!b ? (
                <Waiting n={2} tall />
              ) : needs ? (
                <>
                  {toCheck > 0 && (
                    <div className="mc ask ap-in">
                      <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <span className="logo" style={{ background: "#0A57B8", borderColor: "#0A57B8", color: "#fff" }}>
                          <FileText size={18} aria-hidden />
                        </span>
                        <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span className="ttl">{toCheck === 1 ? "1 CV is ready to check" : `${toCheck} CVs are ready to check`}</span>
                          <span className="cmp">Plato applies as soon as you approve</span>
                        </span>
                      </span>
                      <Link href="/jobs/review" className="btn btn-p sm" style={{ width: "100%" }}>
                        {toCheck === 1 ? "Check the CV" : "Check the CVs"}
                      </Link>
                    </div>
                  )}
                  {b.needs.items.map((r, i) => (
                    <NeedCard key={r.key} row={r} i={i} onOpen={onOpen} job={job} onJob={onJob} />
                  ))}
                </>
              ) : (
                <None icon={<Check size={24} strokeWidth={2.6} />} good title="Nothing needs you" text="Plato's got it from here." />
              )}
            </Column>
            <Column name="Sent" sub={TABS[2].sub} bg="#E4F5EC" fg="#0F7A45" icon={<Check size={18} strokeWidth={2.6} />} count={b?.sent.total} foot={b && b.sent.total > 0 ? <SeeAll tab="applied" text={`See all ${b.sent.total} sent`} /> : null}>
              {!b ? <Waiting n={6} /> : b.sent.total ? b.sent.items.map((r, i) => <SentCard key={r.key} row={r} i={i} onOpen={onOpen} />) : <None icon={<Check size={24} strokeWidth={2.6} />} title="Nothing sent yet" text="Applications land here the moment the company has them." />}
            </Column>
          </div>
          {/* Not on the board: the ones that never reached the company need a place too. */}
          {b && b.failed.total > 0 && <NotSent page={b.failed} tab="problems" title={b.failed.total === 1 ? "1 application didn't go through" : `${b.failed.total} applications didn't go through`} icon={<CircleAlert size={18} aria-hidden />} onOpen={onOpen} onRetry={onRetry} />}
          {b && b.skipped.total > 0 && <NotSent page={b.skipped} tab="skipped" title={b.skipped.total === 1 ? "1 job skipped" : `${b.skipped.total} jobs skipped`} icon={<SkipForward size={18} aria-hidden />} onOpen={onOpen} onRetry={onRetry} />}
        </>
      )}
    </div>
  )
}

// One line for a group with no column: the latest job, and the way to all of them.
function NotSent({ page, tab, title, icon, onOpen, onRetry }: { page: Page; tab: string; title: string; icon: ReactNode; onOpen: (r: AppRow) => void; onRetry: (r: AppRow) => void }) {
  const last = page.items[0]
  return (
    <div className="list ap-in">
      <div className="arow">
        <button type="button" className="hd" onClick={() => onOpen(last)}>
          <span className="logo" style={{ background: "#F1F5FA" }}>
            {icon}
          </span>
          <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="ttl">{title}</span>
            <span className="cmp ell">
              Latest: {last.title}, {last.company}
            </span>
          </span>
        </button>
        {page.total === 1 && last.failure_kind !== "closed" && (
          <button type="button" className="lk2" data-ai={`applications.retry:${last.application_id ?? last.key}`} onClick={() => onRetry(last)}>
            Try again
          </button>
        )}
        <SeeAll tab={tab} text={page.total === 1 ? "See it" : "See them"} />
      </div>
    </div>
  )
}

const SeeAll = ({ tab, text }: { tab: string; text: string }) => (
  <Link href={`/applications?tab=${tab}`} data-ai={`applications.tab.${tab}`} className="lk2">
    {text}
  </Link>
)

function Column({ name, sub, bg, fg, icon, count, foot, children, className = "" }: { name: string; sub: string; bg: string; fg: string; icon: ReactNode; count?: number; foot: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`col ${className}`} aria-label={name}>
      <div className="colh">
        <span className="coli" aria-hidden="true" style={{ background: bg, color: fg }}>
          {icon}
        </span>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h2>{name}</h2>
            {count !== undefined && (
              <span className="coln" style={{ background: bg, color: fg }}>
                {count}
              </span>
            )}
          </span>
          <span style={{ fontSize: 12.5, color: "#4A5B73" }}>{sub}</span>
        </div>
      </div>
      {children}
      {foot && <div className="colf">{foot}</div>}
    </section>
  )
}

const at = (i: number) => ({ "--i": i }) as CSSProperties
const rowId = (r: AppRow) => `applications.row:${r.application_id ?? r.key}`

function ProgressCard({ row, i, onOpen }: { row: AppRow; i: number; onOpen: (r: AppRow) => void }) {
  return (
    <button type="button" className="mc ap-in" style={at(i)} data-ai={rowId(row)} onClick={() => onOpen(row)} aria-label={`Details for ${row.title} at ${row.company}: ${row.step}`}>
      <JobHead row={row} />
      <span style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span className="bar" aria-hidden="true">
          <span style={{ width: `${row.percent}%` }} />
        </span>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: "#035E80" }}>{row.step}</span>
      </span>
    </button>
  )
}

function NeedCard({ row, i, onOpen, job, onJob }: { row: AppRow; i: number; onOpen: (r: AppRow) => void } & JobPick) {
  const n = row.round_questions ?? 0
  // Its questions are in the box on top: answer only this job's there (the same answers, the same check).
  if (n > 0 && row.item_id) {
    const on = job === row.item_id
    return (
      <div className={`mc ask ap-in${on ? " on" : ""}`} data-tour="need-card" style={at(i)}>
        <button type="button" className="hd" data-ai={rowId(row)} onClick={() => onOpen(row)} aria-label={`Details for ${row.title} at ${row.company}`}>
          <JobHead row={row} />
        </button>
        <span className="asks">{n === 1 ? "1 question from its form" : `${n} questions from its form`}</span>
        <button type="button" className={`btn sm ${on ? "btn-s" : "btn-p"}`} style={{ width: "100%" }} aria-pressed={on} onClick={() => onJob(on ? null : row.item_id)}>
          {on ? "Answering above · show all" : "Answer this job's questions"}
        </button>
      </div>
    )
  }
  return (
    <div className="mc ask ap-in" data-tour="need-card" style={at(i)}>
      <button type="button" className="hd" data-ai={rowId(row)} onClick={() => onOpen(row)} aria-label={`Details for ${row.title} at ${row.company}`}>
        <JobHead row={row} />
      </button>
      <NeedStep row={row} small onOpen={() => onOpen(row)} onDone={() => undefined} />
    </div>
  )
}

function SentCard({ row, i, onOpen }: { row: AppRow; i: number; onOpen: (r: AppRow) => void }) {
  return (
    <button type="button" className="mc ap-in" style={{ ...at(i), flexDirection: "row", alignItems: "center", gap: 12, padding: "10px 14px" }} data-ai={rowId(row)} onClick={() => onOpen(row)} aria-label={`Details for ${row.title} at ${row.company}, sent ${day(row.at)}`}>
      <span style={{ flex: 1, minWidth: 0 }}>
        <JobHead row={row} />
      </span>
      <span style={{ flex: "none", fontSize: 12.5, fontWeight: 600, color: "#0F7A45" }}>{day(row.at)}</span>
    </button>
  )
}

function Waiting({ n, tall }: { n: number; tall?: boolean }) {
  return Array.from({ length: n }, (_, i) => (
    <div key={i} className="mc" aria-hidden="true" style={{ pointerEvents: "none" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span className="sk" style={{ width: 36, height: 36, borderRadius: 10 }} />
        <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 7 }}>
          <span className="sk" style={{ width: "70%", height: 13 }} />
          <span className="sk" style={{ width: "40%", height: 11 }} />
        </span>
      </span>
      {tall && <span className="sk" style={{ width: "100%", height: 6 }} />}
    </div>
  ))
}

function None({ icon, title, text, good, href, cta }: { icon: ReactNode; title: string; text: string; good?: boolean; href?: string; cta?: string }) {
  return (
    <div className="none">
      <span className="ni" aria-hidden="true" style={good ? { background: "#E4F5EC", color: "#0F7A45" } : { background: "#F1F5FA", color: "#4A5B73" }}>
        {icon}
      </span>
      <b>{title}</b>
      <span className="nt">{text}</span>
      {href && (
        <Link href={href} className="lk2">
          {cta}
          <ArrowRight size={15} aria-hidden />
        </Link>
      )}
    </div>
  )
}

// What stops Plato from applying at all: details it never asks per job, and its own worker being off.
function Notices() {
  const [ready, setReady] = useState<ApplyReadiness | null>(null)
  const [queue, setQueue] = useState<ApplyQueue | null>(null)
  useEffect(() => {
    getApplyReadiness().then(setReady, () => undefined)
    getApplyQueue().then(setQueue, () => undefined)
  }, [])
  const worker = queue && Object.keys(queue.positions).length ? queue.worker : null
  return (
    <>
      {ready && !ready.ready && (
        <section data-tour="applications-readiness" className="say amb ap-in">
          <BoardMark size={40} radius={11} />
          <div className="tx">
            <b>Plato can&apos;t apply for you yet</b>
            <span>It needs these once, then never asks again: {ready.missing.map((m) => m.label).join(", ")}.</span>
          </div>
          <Link href={detailsHref(ready.missing)} className="btn btn-p sm">
            Complete my details
          </Link>
        </section>
      )}
      {worker?.enabled && worker.dryRun && (
        <section className="say ap-in">
          <div className="tx">
            <b>Practice mode is on</b>
            <span>Plato fills each form and stops before Submit, so nothing is sent.</span>
          </div>
        </section>
      )}
      {worker && !worker.enabled && (
        <section className="say ap-in">
          <div className="tx">
            <b>Applying is paused</b>
            <span>Your applications stay in line and start again by themselves.</span>
          </div>
        </section>
      )}
    </>
  )
}

function GroupList({ tab, page, onOpen, onRetry, job, onJob }: { tab: (typeof TABS)[number]; page: number; onOpen: (r: AppRow) => void; onRetry: (r: AppRow) => void } & JobPick) {
  const router = useRouter()
  const { data: d, error, reload } = usePoll<Page>(`${tab.group}:${page}`, () => listGroup(tab.group, page * PAGE_SIZE, PAGE_SIZE), () => pace(tab.group === "progress" || tab.group === "needs"))
  const go = (p: number) => router.push(`/applications?tab=${tab.key}${p ? `&page=${p + 1}` : ""}`)
  // The last row of the last page moved on: show the page before it.
  useEffect(() => {
    if (d && !d.items.length && page > 0) router.replace(`/applications?tab=${tab.key}`)
  }, [d, page, router, tab.key])
  return (
    <div data-tour-state={!d ? undefined : tab.key === "needs" && d.total ? "applications.needs" : "applications.list"} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Head title={d ? `${tab.label} · ${d.total}` : tab.label} sub={tab.sub}>
        <Link href="/applications" className="lk2" style={{ alignSelf: "flex-start", marginBottom: 4 }}>
          <ArrowLeft size={16} aria-hidden />
          Back to Applications
        </Link>
      </Head>
      <nav className="tabs" aria-label="Applications">
        {TABS.map((t) => (
          <Link key={t.key} href={`/applications?tab=${t.key}`} data-ai={`applications.tab.${t.key}`} aria-current={t.key === tab.key ? "page" : undefined} className="utab">
            {t.label}
          </Link>
        ))}
      </nav>
      {tab.key === "needs" && <RoundBox job={job} onJob={onJob} />}
      {!d && error ? (
        <Problem text={error} onRetry={() => void reload()} />
      ) : !d ? (
        <div className="list" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="arow" aria-hidden="true">
              <span className="sk" style={{ width: 40, height: 40, borderRadius: 11 }} />
              <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 7 }}>
                <span className="sk" style={{ width: "38%", height: 13 }} />
                <span className="sk" style={{ width: "22%", height: 11 }} />
              </span>
              <span className="sk" style={{ width: 92, height: 26, borderRadius: 999 }} />
            </div>
          ))}
        </div>
      ) : !d.total ? (
        <section className="card ap-in" style={{ minHeight: "calc(100dvh - 300px)" }}>
          {tab.key === "needs" ? <None icon={<Check size={24} strokeWidth={2.6} />} good title="Nothing needs you" text="Plato's got it from here." /> : tab.key === "problems" ? <None icon={<Check size={24} strokeWidth={2.6} />} good title="Nothing went wrong" text="Every application Plato finished was sent." /> : tab.key === "skipped" ? <None icon={<SkipForward size={22} />} title="Nothing skipped" text="Jobs you skip show here, and you can apply to them again." /> : <None icon={<Send size={22} />} title={tab.key === "active" ? "Nothing in progress" : "Nothing sent yet"} text="Pick jobs and Plato starts on them right away." href={JOBS_HOME} cta="Find jobs" />}
        </section>
      ) : tab.key === "needs" ? (
        <div className="grid2">
          {d.items.map((r, i) => (
            <NeedCard key={r.key} row={r} i={i} onOpen={onOpen} job={job} onJob={onJob} />
          ))}
        </div>
      ) : (
        <ul className="list">
          {d.items.map((r, i) => (
            <li key={r.key} className="arow ap-in" style={at(i)}>
              <button type="button" className="hd" data-ai={rowId(r)} onClick={() => onOpen(r)} aria-label={`Details for ${r.title} at ${r.company}`}>
                <JobHead row={r} size={40} />
              </button>
              <span className="when">{day(r.at)}</span>
              <span className={`chip ${TONE[r.stage]}`} title={r.error ?? undefined}>
                {r.label || (r.stage === "failed" || r.stage === "skipped" ? (failureLabel(r.failure_kind) ?? r.step) : r.step)}
              </span>
              {(tab.key === "problems" || tab.key === "skipped") && r.failure_kind !== "closed" && (
                <button type="button" className="lk2" data-ai={`applications.retry:${r.application_id ?? r.key}`} onClick={() => onRetry(r)}>
                  {r.stage === "skipped" && r.failure_kind === "ineligible" ? "Apply anyway" : "Try again"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {d && <Pager page={page} size={PAGE_SIZE} total={d.total} onPage={go} />}
    </div>
  )
}

export default function ApplicationsPage() {
  return (
    <Suspense fallback={null}>
      <ApplicationsContent />
    </Suspense>
  )
}
