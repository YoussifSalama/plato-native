"use client"

import { useEffect, useState } from "react"
import { motion, useReducedMotion } from "motion/react"
import { Check, Loader2, RotateCcw, X } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { getRun, runEventsUrl, type DiscoveryRun, type RunProgress, type RunStage } from "@/lib/jobs/api"

// While a search runs. A search is a read of Plato's own job index, the search rules applied to each job, then the
// ranking against the CV: three real steps with the real numbers (the index read takes a second or two, the ranking
// most of the time: about 20 seconds on 72 jobs, measured 15 Dec 2026). Nothing is estimated.

const STAGES: { label: string; detail: string }[] = [
  { label: "Finding open jobs", detail: "Open jobs with your titles" },
  { label: "Keeping the ones that fit", detail: "Jobs that fit" },
  { label: "Scoring each one against your CV", detail: "Scored for you" },
]
// The server's stages on the three steps: the index read, the rules (merging + filtering), the ranking.
const STEP: Record<RunStage, number> = {
  crawling: 0,
  merging: 1,
  filtering: 1,
  ranking: 2,
  done: 3,
  failed: 0,
}

/** Live progress of one run: Server-Sent Events, polling as the fallback. */
export function useRunProgress(run: DiscoveryRun | null) {
  const [progress, setProgress] = useState<RunProgress | null>(run?.progress ?? null)
  const [seen, setSeen] = useState(run?.id)
  if (run?.id !== seen) {
    // a run handed in later (restored after a refresh) brings its saved progress, even a finished one
    setSeen(run?.id)
    setProgress(run?.progress ?? null)
  }
  useEffect(() => {
    if (!run || run.status !== "RUNNING") return
    const es = new EventSource(runEventsUrl(run.id), { withCredentials: true })
    let poll: ReturnType<typeof setInterval> | null = null
    es.onmessage = (e) => {
      const p = JSON.parse(e.data) as RunProgress
      setProgress(p)
      if (p.stage === "done" || p.stage === "failed") es.close()
    }
    es.onerror = () => {
      es.close()
      poll ??= setInterval(() => {
        getRun(run.id)
          .then((r) => {
            // A restart ends a run without moving its stage: the run's own status is the last word.
            const over = r.status === "RUNNING" ? null : r.status === "DONE" ? "done" : "failed"
            if (over) setProgress({ ...(r.progress ?? run.progress), stage: over } as RunProgress)
            else if (r.progress) setProgress(r.progress)
            if (over && poll) clearInterval(poll)
          })
          .catch(() => undefined)
      }, 4000)
    }
    return () => {
      es.close()
      if (poll) clearInterval(poll)
    }
  }, [run])
  return progress
}

export function SearchProgressCard({ run, progress, onDone, onRetry, className }: { run: DiscoveryRun; progress: RunProgress | null; onDone?: () => void; onRetry?: () => void; className?: string }) {
  const reduce = useReducedMotion()
  const stage = progress?.stage ?? "crawling"
  const done = stage === "done"
  const failed = stage === "failed" || run.status === "FAILED"
  useEffect(() => {
    if (!done || !onDone) return
    const t = setTimeout(onDone, 700) // the finished state is seen, then the results open
    return () => clearTimeout(t)
  }, [done, onDone])
  // A search that is still going after a while says so, instead of spinning in silence.
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (done || failed) return
    const t = setTimeout(() => setSlow(true), Math.max(0, 45_000 - (Date.now() - new Date(run.started_at).getTime())))
    return () => clearTimeout(t)
  }, [done, failed, run.started_at])

  // Where it stopped: the last step that has its number.
  const at = failed ? (progress?.filtered != null ? 2 : progress?.merged != null ? 1 : 0) : STEP[stage]
  const found = progress?.sources.index?.fetched ?? Object.values(progress?.sources ?? {}).reduce((n, s) => n + (s?.fetched ?? 0), 0)
  const indexRead = progress?.sources.index ? progress.sources.index.status !== "RUNNING" : at > 0
  const value = [indexRead ? found : null, progress?.merged ?? null, progress?.ranked ?? progress?.filtered ?? null]
  const results = progress?.ranked ?? progress?.filtered ?? progress?.merged ?? (indexRead ? found : null)

  return (
    <section className={cn("rounded-2xl border bg-card p-5 shadow-card", failed ? "border-destructive/40" : "border-primary-line", className)} aria-live="polite" aria-busy={!done && !failed}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-[0.08em] text-text-tertiary uppercase">{failed ? "Search stopped" : done ? "Search complete" : "Searching"}</p>
        {!done && !failed && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-1 text-xs font-medium text-primary">
            <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" /> Live
          </span>
        )}
      </div>

      <p className="mt-3 flex items-baseline gap-2.5">
        <motion.span key={results ?? -1} initial={reduce ? false : { opacity: 0.4, y: 4 }} animate={{ opacity: 1, y: 0 }} className={cn("text-5xl font-semibold tracking-tight tabular-nums", failed ? "text-text-tertiary" : "text-primary")}>
          {results === null ? (failed ? "0" : "…") : results.toLocaleString("en-US")}
        </motion.span>
        <span className="text-[15px] text-text-secondary">{done ? `job${results === 1 ? "" : "s"} ready for you` : failed ? "jobs found before it stopped" : at >= 1 ? "jobs fit so far" : "jobs found so far"}</span>
      </p>
      <p className="mt-1 text-sm text-text-tertiary">
        {failed
          ? "The search couldn't finish. Your choices are kept: try it again."
          : done
            ? "Opening your results…"
            : slow
              ? "Taking longer than usual. You can leave this page; the search keeps going and shows up under Jobs."
              : at >= 2
                ? "Scoring each job against your CV. This is the longest step, usually under half a minute."
                : at === 1
                  ? "Keeping the ones that fit your choices."
                  : "Finding open jobs with your titles. This takes a second or two."}
      </p>
      {!done && !failed && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <motion.div className="h-full rounded-full bg-primary" initial={false} animate={{ width: `${[12, 45, 80][at] ?? 100}%` }} transition={{ duration: reduce ? 0 : 0.5, ease: "easeOut" }} />
        </div>
      )}

      <ol className="mt-5 flex flex-col gap-3 border-t border-divider pt-4">
        {STAGES.map((s, i) => {
          const state = failed ? (i < at ? "done" : i === at ? "stopped" : "todo") : i < at || done ? "done" : i === at ? "active" : "todo"
          return (
            <li key={s.label} className="flex items-center gap-3">
              <span
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-full border text-xs transition-colors duration-300",
                  state === "done" && "border-primary bg-primary text-primary-foreground",
                  state === "active" && "border-primary text-primary",
                  state === "todo" && "border-border text-text-tertiary",
                  state === "stopped" && "border-destructive text-destructive",
                )}
              >
                {state === "done" ? <Check className="size-3.5" /> : state === "active" ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : state === "stopped" ? <X className="size-3.5" /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn("block text-sm", state === "todo" ? "text-text-tertiary" : "font-medium text-foreground")}>{s.label}</span>
                {value[i] !== null && state === "done" && (
                  <motion.span initial={reduce ? false : { opacity: 0, y: -2 }} animate={{ opacity: 1, y: 0 }} className="block text-xs text-text-tertiary">
                    {s.detail}: <span className="font-semibold text-text-secondary tabular-nums">{value[i]!.toLocaleString("en-US")}</span>
                  </motion.span>
                )}
              </span>
            </li>
          )
        })}
      </ol>
      {failed && onRetry && (
        <Button onClick={onRetry} variant="outline" className="mt-4 h-10 w-full gap-2 rounded-xl">
          <RotateCcw className="size-4" />
          Change the search and try again
        </Button>
      )}
    </section>
  )
}
