"use client"

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { isAxiosError } from "axios"
import { motion, useReducedMotion } from "motion/react"
import { BarChart3, Briefcase, Building2, Check, CircleAlert, Clock, Loader2, MapPin, Plus, RotateCcw, Search, X, type LucideIcon } from "lucide-react"
import { cn } from "cn"
import { PAGE, PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { OptionCombobox } from "@/components/option-combobox"
import { apiClient } from "@/lib/api-client"
import { fadeUpItem, staggerContainer } from "@/lib/motion-variants"
import { createThread, getRun, previewSearch, type DiscoveryRun, type SearchRules, type StartSearch } from "@/lib/jobs/api"
import { JOBS_HOME, threadHref } from "@/lib/jobs/links"
import { COVERED_COUNTRIES, codeOf, nameOf } from "@/lib/countries"
import { getPreferences } from "@/lib/preferences/api"
import type { Preferences } from "@/lib/preferences/schema"
import { getProfile } from "@/lib/documents/api"
import { SearchProgressCard, useRunProgress } from "../components/search-progress-card"
import { formatTokens, getTokenEstimates, reportOutOfTokens } from "@/lib/credits/api"
import { useTokens } from "@/components/plato-tokens"

// New search: what job, where, work setup, level, how recent. Prefilled from the profile, so the common case is one
// press. The count on the button is a database count over Plato's own job index (no AI, no tokens) and updates as the
// seeker edits. Everything else the engine reads (visa, where they live, relocation, words and companies to leave out)
// comes from their saved preferences, sent the same way to the count and the search so the number stays honest.

const LEVELS = [
  { value: null, label: "Any" },
  { value: "entry", label: "Entry" },
  { value: "mid", label: "Mid" },
  { value: "senior", label: "Senior" },
] as const
const POSTED = [
  { value: null, label: "Any time" },
  { value: 1, label: "24 hours" },
  { value: 3, label: "3 days" },
  { value: 7, label: "7 days" },
  { value: 14, label: "14 days" },
  { value: 30, label: "30 days" },
]
const WORK = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
]
const MAX_TITLES = 8 // the server's cap
const HOW = [
  {
    title: "Finding open jobs",
    text: "Every open job we cover with your titles, in the places and setups you picked.",
  },
  {
    title: "Keeping the ones that fit",
    text: "Your level and how recent the posting is, plus what your profile says.",
  },
  {
    title: "Scoring each one against your CV",
    text: "Results open best match first, newest first among equal matches. Usually under half a minute.",
  },
]

type Draft = {
  roles: string[]
  countries: string[]
  work: string[]
  level: "entry" | "mid" | "senior" | null
  posted: number | null
}
const levelOf = (s: string | null | undefined): Draft["level"] => (s === "internship" || s === "entry" ? "entry" : s === "mid" ? "mid" : s ? "senior" : null)
const covered = (c: string) => COVERED_COUNTRIES.includes(c)
const fromPrefs = (p: Preferences | null): Draft => ({
  roles: (p?.roles ?? []).slice(0, 2),
  countries: [...new Set((p?.preferred_locations ?? []).map(codeOf).filter((c): c is string => !!c && covered(c)))],
  work: (p?.work_setup ?? []).filter((w) => WORK.some((x) => x.value === w)),
  level: levelOf(p?.seniority),
  posted: null,
})
// The saved preferences the engine also applies. Not on this screen (they live in Preferences), but sent with the
// count and the search alike.
const savedRules = (p: Preferences | null, home: string | null) => ({
  visaSponsorshipRequired: !!p?.visa_sponsorship_required,
  residenceCountry: home,
  willingToRelocate: !!p?.willing_to_relocate,
  excludeKeywords: (p?.avoid_words ?? []).slice(0, 10),
  excludeCompanies: (p?.avoid_companies ?? []).slice(0, 10),
})
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

// A search the server refused, in words the seeker can act on.
type StartProblem = {
  message: string
  running?: { threadId: string; runId: string }
}
function startProblem(e: unknown): StartProblem {
  if (!isAxiosError(e)) return { message: "The search could not start. Try again." }
  if (!e.response)
    return {
      message: "Plato can't be reached. Check your connection, then try again.",
    }
  const status = e.response.status
  const body = e.response.data as
    | {
        code?: string
        message?: unknown
        runId?: string
        threadId?: string | null
      }
    | undefined
  const said = typeof body?.message === "string" ? body.message : null
  if (status === 409 && body?.code === "search_running")
    return {
      message: "You already have a search running. Open it, or try again when it finishes.",
      ...(body.threadId &&
        body.runId && {
          running: { threadId: body.threadId, runId: body.runId },
        }),
    }
  if (status === 402)
    return {
      message: said ?? "You have run out of Plato tokens, so the search did not start.",
    }
  if (status === 429)
    return {
      message: "Too many searches in a short time. Wait a minute, then try again.",
    }
  if (status === 400 || status === 404)
    return {
      message: said ?? "Something in the search wasn't accepted. Check the job titles, then try again.",
    }
  return {
    message: "Something went wrong on our side. Try again in a moment.",
  }
}

// One question of the form: an icon, its name, an optional hint, the control.
function Field({ title, hint, icon: Icon, children }: { title: string; hint?: ReactNode; icon: LucideIcon; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 border-t border-divider pt-5 first:border-t-0 first:pt-0">
      <legend className="float-left flex w-full items-center gap-2.5 text-[15px] font-semibold">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <Icon className="size-4" />
        </span>
        {title}
        {hint && <span className="ml-auto text-xs font-normal text-text-tertiary">{hint}</span>}
      </legend>
      <div className="clear-both pt-3">{children}</div>
    </fieldset>
  )
}

// One value from a few: a segmented control (a radio group; arrow keys move the choice).
function Segmented<T extends string | number | null>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (v: T) => void
  className?: string
}) {
  const at = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  )
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("grid gap-1 rounded-xl bg-muted p-1", className)}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0
        if (!step) return
        e.preventDefault()
        const next = (at + step + options.length) % options.length
        onChange(options[next]!.value)
        ;(e.currentTarget.children[next] as HTMLElement | undefined)?.focus()
      }}
    >
      {options.map((o, i) => (
        <button
          key={o.label}
          type="button"
          role="radio"
          aria-checked={i === at}
          tabIndex={i === at ? 0 : -1}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-10 rounded-lg px-2 text-sm font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
            i === at ? "bg-card text-primary shadow-sm ring-1 ring-border" : "text-text-secondary hover:bg-card/60 hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// The job titles: chips, a box to type one more (Enter, a comma or leaving the box adds it; Enter on an empty box
// starts the search), and the profile's own titles one press away.
const TITLE_INPUT = "new-search-title"
function TitlesField({ titles, suggestions, onChange, onSubmit, error }: { titles: string[]; suggestions: string[]; onChange: (t: string[]) => void; onSubmit: () => void; error: string | null }) {
  const [text, setText] = useState("")
  const full = titles.length >= MAX_TITLES
  const add = (raw: string) => {
    const t = raw.trim().replace(/\s+/g, " ")
    setText("")
    if (t.length < 2 || full || titles.some((x) => x.toLowerCase() === t.toLowerCase())) return
    onChange([...titles, t])
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {titles.map((r) => (
          <span key={r} className="inline-flex h-10 max-w-full items-center gap-1 rounded-full border border-primary-line bg-primary-tint pr-1 pl-3.5 text-sm font-medium text-foreground">
            <span className="truncate">{r}</span>
            <button
              type="button"
              onClick={() => onChange(titles.filter((x) => x !== r))}
              aria-label={`Remove ${r}`}
              className="grid size-8 shrink-0 place-items-center rounded-full text-text-secondary transition-colors outline-none hover:bg-card hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              <X className="size-3.5" />
            </button>
          </span>
        ))}
        {!full && (
          <label
            className={cn(
              "flex h-10 min-w-[180px] flex-1 items-center gap-2 rounded-full border bg-card px-3.5 transition-colors focus-within:border-primary focus-within:ring-3 focus-within:ring-ring/20 hover:border-primary-line",
              error && "border-destructive",
            )}
          >
            <Plus className="size-4 shrink-0 text-text-tertiary" />
            <input
              id={TITLE_INPUT}
              value={text}
              onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
              onBlur={() => add(text)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  if (text.trim()) add(text)
                  else onSubmit()
                } else if (e.key === "Backspace" && !text && titles.length) onChange(titles.slice(0, -1))
              }}
              maxLength={80}
              placeholder={titles.length ? "Add another title" : "e.g. Accountant"}
              aria-label="Add a job title"
              aria-invalid={!!error || undefined}
              aria-describedby={error ? `${TITLE_INPUT}-error` : undefined}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-text-tertiary"
            />
          </label>
        )}
      </div>
      {error && (
        <p id={`${TITLE_INPUT}-error`} role="alert" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-destructive">
          <CircleAlert className="size-3.5 shrink-0" />
          {error}
        </p>
      )}
      {suggestions.length > 0 && !full && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-text-tertiary">From your profile</span>
          {suggestions.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onChange([...titles, r])}
              className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-dashed px-3 text-[13px] font-medium text-text-secondary transition-colors outline-none hover:border-primary hover:bg-primary-tint hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              <Plus className="size-3.5 shrink-0" />
              <span className="truncate">{r}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export default function NewSearchPage() {
  const router = useRouter()
  const params = useSearchParams()
  const threadId = params.get("thread") ?? undefined // an empty search being set up on this thread
  const runParam = params.get("run") // a search started here: a refresh picks its progress back up
  const reduce = useReducedMotion()
  const [prefs, setPrefs] = useState<Preferences | null>(null)
  const [home, setHome] = useState<string | null>(null)
  const [d, setD] = useState<Draft>(fromPrefs(null))
  const [profileTitles, setProfileTitles] = useState<string[]>([]) // the jobs on the CV
  const [loaded, setLoaded] = useState(false)
  const [count, setCount] = useState<{
    state: "idle" | "loading" | "error"
    n: number | null
  }>({ state: "idle", n: null })
  const [recount, setRecount] = useState(0)
  const [tried, setTried] = useState(false) // Find was pressed: an empty title box now says so
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<StartProblem | null>(null)
  const [running, setRunning] = useState<{
    run: DiscoveryRun
    threadId: string
  } | null>(null)
  const runProgress = useRunProgress(running?.run ?? null)
  const madeThread = useRef<string | null>(null) // the thread made for this search: a retry reuses it
  const [cost, setCost] = useState(0)
  const live = useTokens()
  const set = (patch: Partial<Draft>) => (setD((x) => ({ ...x, ...patch })), setProblem(null))

  useEffect(() => {
    Promise.all([getPreferences().catch(() => null), getProfile().catch(() => null), runParam ? getRun(runParam).catch(() => null) : null]).then(([p, prof, r]) => {
      setPrefs(p)
      setHome(codeOf(prof?.location?.country))
      setProfileTitles([...new Set((prof?.experiences ?? []).map((x) => x.title?.trim()).filter((t): t is string => !!t))].slice(0, 4))
      const q = r?.query
      // A refresh during (or after) a search shows that search's details; otherwise the profile's.
      setD(
        q
          ? {
              roles: (q.requestedTitles?.length ? q.requestedTitles : q.titles).slice(0, MAX_TITLES),
              countries: q.countries ?? [],
              work: q.remoteTypes.filter((w) => WORK.some((x) => x.value === w)),
              level: q.level === "entry" || q.level === "mid" || q.level === "senior" ? q.level : null,
              posted: q.postedWithinDays ?? null,
            }
          : fromPrefs(p),
      )
      if (r?.thread_id) setRunning({ run: r, threadId: r.thread_id })
      setLoaded(true)
    })
    getTokenEstimates()
      .then((e) => setCost(e.estimates.find((x) => x.action === "deep_search")?.about ?? 0))
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on load: after Find the address changes and nothing must reload
  }, [])

  // Everything the search enforces, as the server takes it. The count and the search send the same rules.
  const rules: SearchRules & {
    titles: string[]
    countries: string[]
    remoteTypes: string[]
    jobTypes: string[]
    visaSponsorshipRequired: boolean
  } = {
    titles: d.roles,
    countries: d.countries,
    remoteTypes: d.work,
    jobTypes: [],
    level: d.level,
    postedWithinDays: d.posted,
    ...savedRules(prefs, home),
  }
  const key = JSON.stringify(rules)

  // The live count over Plato's own index (a database count, no AI, no tokens). Only the latest answer is shown.
  useEffect(() => {
    if (!loaded || !d.roles.length) return
    let stale = false
    const t = setTimeout(() => {
      setCount((c) => ({ ...c, state: "loading" }))
      previewSearch(rules)
        .then((pv) => !stale && setCount({ state: "idle", n: pv.canTake }))
        .catch(() => !stale && setCount((c) => ({ ...c, state: "error" })))
    }, 300)
    return () => {
      stale = true
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key covers every field the count reads
  }, [key, loaded, recount])

  const roleSuggestions = useMemo(() => {
    const have = new Set(d.roles.map((r) => r.toLowerCase()))
    return [...new Set([...(prefs?.roles ?? []), ...profileTitles])].filter((r) => !have.has(r.toLowerCase())).slice(0, 4)
  }, [prefs, profileTitles, d.roles])
  // The countries the job index covers; a country already on the search (from an earlier one) stays listed.
  const countryOptions = useMemo(
    () =>
      [...new Set([...COVERED_COUNTRIES, ...d.countries])].map((c) => ({
        value: c,
        label: nameOf(c),
      })),
    [d.countries],
  )
  const titleError = tried && !d.roles.length ? "Add at least one job title." : null
  const n = d.roles.length && count.state !== "error" ? count.n : null
  const balance = live?.balance ?? null
  const low = cost > 0 && balance !== null && balance < cost

  async function find() {
    if (starting || running) return // one search per press
    if (!d.roles.length) {
      setTried(true)
      document.getElementById(TITLE_INPUT)?.focus()
      return
    }
    // No tokens: say so at once, before anything runs (the server's guard says the same).
    if (live && live.balance <= 0)
      return reportOutOfTokens({
        code: live.awaitingEmail ? "email_unverified" : "insufficient_tokens",
        message: live.awaitingEmail ? "Confirm your email to get your free tokens" : "You have run out of Plato tokens for this month.",
        balance: live.balance,
        resetsAt: live.resetsAt,
        needed: cost || undefined,
      })
    setStarting(true)
    setProblem(null)
    try {
      const id = threadId ?? (madeThread.current ??= (await createThread()).id)
      // The form is the whole search (exact): no country or work setup picked means any, never a saved preference.
      const body: StartSearch = { threadId: id, exact: true, ...rules }
      // Posted straight through the client (not the api helper) so the status code is there to explain a refusal.
      const started = (await apiClient.post<DiscoveryRun>("/job-seeker/discover", body)).data
      setRunning({ run: started, threadId: id })
      // The address carries the search, so a refresh shows its progress again instead of an empty form.
      router.replace(`/jobs/search?thread=${id}&run=${started.id}`, {
        scroll: false,
      })
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" })
    } catch (e) {
      setProblem(startProblem(e))
    } finally {
      setStarting(false)
    }
  }

  // A search that stopped: back to the form with everything as it was, on the same thread.
  function again() {
    if (!running) return
    const id = running.threadId
    setRunning(null)
    router.replace(`/jobs/search?thread=${id}`, { scroll: false })
  }

  return (
    <div className={PAGE}>
      <PageHeader
        crumbs={[{ label: "Jobs", href: JOBS_HOME }]}
        title={running ? "Finding your jobs" : "New search"}
        description={running ? "Usually under half a minute. Your results open as soon as they're ready." : "Pick what you're looking for. Results come best match first, each scored against your CV."}
      />

      <motion.div variants={staggerContainer} initial={reduce ? false : "hidden"} animate="show" className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <motion.form
          variants={fadeUpItem}
          aria-label="Search details"
          noValidate
          inert={!!running}
          onSubmit={(e) => (e.preventDefault(), void find())}
          className={cn("flex min-w-0 flex-col gap-5 rounded-2xl border bg-card p-5 shadow-card transition-opacity duration-300 sm:p-6", running && "hidden opacity-60 xl:flex")}
        >
          <Field title="What job?" icon={Briefcase}>
            <TitlesField titles={d.roles} suggestions={roleSuggestions} onChange={(roles) => set({ roles })} onSubmit={() => void find()} error={titleError} />
          </Field>

          <Field title="Where?" icon={MapPin}>
            <OptionCombobox
              id="new-search-countries"
              options={countryOptions}
              value={d.countries}
              onChange={(countries) => set({ countries })}
              placeholder={d.countries.length ? "Add another country" : "Anywhere we cover"}
            />
          </Field>

          <Field title="Work setup" icon={Building2} hint="Pick any you'd take">
            <div className="grid grid-cols-3 gap-2">
              {WORK.map((w) => {
                const on = d.work.includes(w.value)
                return (
                  <button
                    key={w.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ work: toggle(d.work, w.value) })}
                    className={cn(
                      "inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border text-sm font-medium transition-colors duration-150 outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
                      on ? "border-primary bg-primary-tint text-primary" : "bg-card text-text-secondary hover:border-primary-line hover:text-foreground",
                    )}
                  >
                    {on && <Check className="size-3.5" />}
                    {w.label}
                  </button>
                )
              })}
            </div>
          </Field>

          <Field title="Level" icon={BarChart3}>
            <Segmented label="Level" options={LEVELS} value={d.level} onChange={(level) => set({ level })} className="grid-cols-4" />
          </Field>

          <Field title="Posted within" icon={Clock}>
            <Segmented label="Posted within" options={POSTED} value={d.posted} onChange={(posted) => set({ posted })} className="grid-cols-3 sm:grid-cols-6" />
          </Field>

          {/* The one action, with the live count on it. Phones: it stays in reach above the bottom bar. */}
          <div className="sticky bottom-[92px] z-10 -mx-5 -mb-5 flex flex-col gap-3 rounded-b-2xl border-t border-divider bg-card/95 px-5 py-3 backdrop-blur sm:py-4 sm:-mx-6 sm:-mb-6 sm:px-6 lg:bottom-0">
            {problem && (
              <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-foreground">
                <CircleAlert className="size-4 shrink-0 text-destructive" />
                <span className="min-w-0 flex-1">{problem.message}</span>
                {problem.running ? (
                  <Link href={`/jobs/search?thread=${problem.running.threadId}&run=${problem.running.runId}`} className="font-semibold text-primary hover:underline">
                    Open it
                  </Link>
                ) : (
                  <button type="submit" className="inline-flex items-center gap-1 font-semibold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                    <RotateCcw className="size-3.5" /> Try again
                  </button>
                )}
              </div>
            )}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              {/* Phones: the button already carries the count, so the line shows only when it says something else. */}
              <p aria-live="polite" className={cn("min-w-0 text-sm text-text-secondary", n && !low && "sr-only sm:not-sr-only")}>
                {!d.roles.length ? (
                  "Add a job title to see how many open jobs match."
                ) : count.state === "error" ? (
                  <>
                    Couldn&apos;t count the jobs right now.{" "}
                    <button type="button" onClick={() => setRecount((x) => x + 1)} className="font-semibold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30">
                      Count again
                    </button>
                  </>
                ) : n === null ? (
                  "Counting open jobs…"
                ) : n === 0 ? (
                  "No open jobs match yet. Try a shorter title, another country or more work setups."
                ) : (
                  <>
                    <span className={cn("font-semibold text-foreground tabular-nums transition-opacity", count.state === "loading" && "opacity-50")}>{n.toLocaleString("en-US")}</span> open{" "}
                    {n === 1 ? "job matches" : "jobs match"}
                    {low && (
                      <span className="text-warning-ink">
                        {" "}
                        · you have {formatTokens(balance)} tokens, a search uses about {formatTokens(cost)}
                      </span>
                    )}
                  </>
                )}
              </p>
              <Button type="submit" disabled={starting} aria-busy={starting} className="h-12 w-full shrink-0 gap-2 rounded-xl px-6 text-[15px] sm:w-auto">
                {starting ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Search className="size-4" />}
                {starting ? "Starting…" : n ? `Find ${n.toLocaleString("en-US")} ${n === 1 ? "job" : "jobs"}` : "Find jobs"}
              </Button>
            </div>
          </div>
        </motion.form>

        {/* Beside the form: what a search does, step by step; after Find, the same steps run live. */}
        <motion.aside variants={fadeUpItem} className={cn("min-w-0 xl:sticky xl:top-24", !running && "hidden xl:block")}>
          {running ? (
            <SearchProgressCard run={running.run} progress={runProgress} onDone={() => router.push(threadHref(running.threadId))} onRetry={again} />
          ) : (
            <section aria-labelledby="how-title" className="rounded-2xl border bg-card p-5 shadow-card">
              <h2 id="how-title" className="text-xs font-semibold tracking-[0.08em] text-text-tertiary uppercase">
                What happens when you press Find
              </h2>
              <ol className="mt-4 flex flex-col gap-4">
                {HOW.map((h, i) => (
                  <li key={h.title} className="flex gap-3">
                    <span className="grid size-7 shrink-0 place-items-center rounded-full border border-primary-line text-xs font-semibold text-primary">{i + 1}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-foreground">{h.title}</span>
                      <span className="block text-xs leading-relaxed text-text-tertiary">{h.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-4 border-t border-divider pt-4 text-xs leading-relaxed text-text-tertiary">
                Your visa needs, relocation and the words and companies you skip come from{" "}
                <Link href="/profile" className="font-medium text-primary hover:underline">
                  your profile
                </Link>
                .{cost > 0 && balance !== null && ` A search uses about ${formatTokens(cost)} tokens; you have ${formatTokens(balance)}.`}
              </p>
            </section>
          )}
        </motion.aside>
      </motion.div>
    </div>
  )
}
