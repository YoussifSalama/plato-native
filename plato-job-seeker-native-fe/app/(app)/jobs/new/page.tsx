"use client"

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { isAxiosError } from "axios"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import {
  AlertTriangle,
  BarChart3,
  BellRing,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  CircleAlert,
  Clock,
  FileText,
  Upload,
  SlidersHorizontal,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Tag,
  X,
  type LucideIcon,
} from "lucide-react"
import { cn } from "cn"
import { PAGE, PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FilterChip } from "@/components/filter-controls"
import { OptionCombobox } from "@/components/option-combobox"
import { CountUp } from "@/components/count-up"
import { Skeleton } from "@/components/ui/skeleton"
import { apiClient } from "@/lib/api-client"
import { fadeUpItem, staggerContainer } from "@/lib/motion-variants"
import {
  checkSearch,
  createThread,
  getRun,
  listSearchCvs,
  listThreads,
  parseSearch,
  previewSearch,
  uploadSearchCv,
  type DiscoveryRun,
  type ReviewPatch,
  type SearchCv,
  type SearchFit,
  type SearchPreview,
  type StartSearch,
  type ThreadSummary,
} from "@/lib/jobs/api"
import { JOBS_HOME, threadHref } from "@/lib/jobs/links"
import { ALL_COUNTRIES, COVERED_COUNTRIES, codeOf, nameOf } from "@/lib/countries"
import { getPreferences, savePreferences } from "@/lib/preferences/api"
import type { Preferences } from "@/lib/preferences/schema"
import { getProfile } from "@/lib/documents/api"
import { createAlert } from "@/lib/insights/api"
import { SearchProgressCard, useRunProgress } from "../components/search-progress-card"
import { formatTokens, getTokenEstimates, reportOutOfTokens } from "@/lib/credits/api"
import { useTokens } from "@/components/plato-tokens"

// New search: a form over Plato's own job index (open jobs from the ingest feeds; nothing is scraped per search).
// The seeker sets the titles, where, work setup, level and age of the posting; the preview counts the open jobs that
// fit as they edit (a database count, no AI, no tokens); Start runs the search and opens its results. A sentence can
// fill the form instead. Pay, level and visa are saved to preferences only when the seeker asks.

const LEVELS = [
  { value: null, label: "Any" },
  { value: "entry", label: "Entry" },
  { value: "mid", label: "Mid" },
  { value: "senior", label: "Senior" },
] as const
const EMPLOYMENT = [
  { value: "full_time", label: "Full-time" },
  { value: "contract", label: "Contract" },
  { value: "part_time", label: "Part-time" },
  { value: "freelance", label: "Freelance" },
  { value: "internship", label: "Internship" },
]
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
const CURRENCIES = ["USD", "EUR", "GBP", "SAR", "AED", "QAR", "KWD", "EGP", "CAD", "AUD", "INR"]

type Draft = {
  // A CV for this search only (null: the profile's). The search ranks against it; applications from it send it.
  cv?: { id: string; name: string } | null
  roles: string[]
  level: "entry" | "mid" | "senior" | null
  employment: string[]
  countries: string[]
  work: string[]
  home: string | null
  visa: boolean
  pay: number | null
  currency: string
  period: "MONTHLY" | "YEARLY"
  // Advanced search: each one is a hard rule the search applies to every job.
  posted: number | null
  include: string[]
  exclude: string[]
  companies: string[]
  salaryShown: boolean
  relocate: boolean
}
const ADVANCED: Pick<Draft, "posted" | "include" | "exclude" | "companies" | "salaryShown" | "relocate"> = {
  posted: null,
  include: [],
  exclude: [],
  companies: [],
  salaryShown: false,
  relocate: false,
}
const advancedCount = (d: Draft) => [d.visa, d.pay, d.include.length, d.exclude.length, d.companies.length, d.salaryShown, d.relocate].filter(Boolean).length
const levelOf = (s: string | null | undefined): Draft["level"] => (s === "internship" || s === "entry" ? "entry" : s === "mid" ? "mid" : s ? "senior" : null)
const fromPrefs = (p: Preferences | null, home: string | null): Draft => ({
  cv: null,
  roles: (p?.roles ?? []).slice(0, 2),
  level: levelOf(p?.seniority),
  employment: (p?.preferred_job_types ?? []).filter((t) => EMPLOYMENT.some((e) => e.value === t)),
  countries: [...new Set((p?.preferred_locations ?? []).map(codeOf).filter((c): c is string => !!c))],
  work: (p?.work_setup ?? []).filter((w) => WORK.some((x) => x.value === w)),
  home,
  visa: !!p?.visa_sponsorship_required,
  pay: p?.salary_min ?? null,
  currency: p?.salary_currency ?? "USD",
  period: p?.salary_period ?? "MONTHLY",
  ...ADVANCED,
  // The profile's "Leave out of every search", shown here so the form stays the whole search.
  exclude: (p?.avoid_words ?? []).slice(0, 10),
  companies: (p?.avoid_companies ?? []).slice(0, 10),
  relocate: !!p?.willing_to_relocate,
})
// Everything the search enforces, as the server takes it (start, preview and the fit check share it).
const rulesOf = (d: Draft) => ({
  level: d.level,
  salary: d.pay ? { amount: d.pay, currency: d.currency, period: d.period } : null,
  residenceCountry: d.home,
  postedWithinDays: d.posted,
  includeKeywords: d.include,
  excludeKeywords: d.exclude,
  excludeCompanies: d.companies,
  salaryShownOnly: d.salaryShown,
  willingToRelocate: d.relocate,
})
// Kept in this tab (sessionStorage) so a refresh never loses what the seeker set up: the draft while editing, and the
// started search's draft under its run id. A per-tab convenience: the search itself lives on the server.
const DRAFT_KEY = (thread?: string) => `plato:new-search:draft:${thread ?? "new"}`
const RUN_KEY = (runId: string) => `plato:new-search:run:${runId}`
type Stored = { d: Draft; sentence: string }
const readStored = (key: string): Stored | null => {
  try {
    const v = sessionStorage.getItem(key)
    return v ? (JSON.parse(v) as Stored) : null
  } catch {
    return null
  }
}
const writeStored = (key: string, v: Stored | null) => {
  try {
    if (v) sessionStorage.setItem(key, JSON.stringify(v))
    else sessionStorage.removeItem(key)
  } catch {
    /* private window or storage off: the page still works, a refresh just starts fresh */
  }
}
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
const initials = (s: string) =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("")

// A started search that the server refused, in words the seeker can act on.
type StartProblem = {
  message: string
  running?: { threadId: string; runId: string }
}
function startProblem(e: unknown): StartProblem {
  if (!isAxiosError(e))
    return {
      message: e instanceof Error ? e.message : "The search could not start. Try again.",
    }
  const status = e.response?.status
  const body = e.response?.data as
    | {
        code?: string
        message?: unknown
        runId?: string
        threadId?: string | null
      }
    | undefined
  const said = typeof body?.message === "string" ? body.message : null
  if (!e.response)
    return {
      message: "Plato can't be reached. Check your connection, then try again.",
    }
  if (status === 409 && body?.code === "search_running")
    return {
      message: "You already have a search running. Open it, or start this one when it finishes (usually under a minute).",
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
  if (status === 400)
    return {
      message: said ?? "Some of the search details were not accepted. Check the job titles and countries, then try again.",
    }
  if (status === 404)
    return {
      message: said ?? "This search no longer exists. Start a new one.",
    }
  if (status && status >= 500)
    return {
      message: "The search could not start because of a problem on Plato's side. Try again in a moment.",
    }
  return { message: said ?? "The search could not start. Try again." }
}

// One question of the form: an icon, its name, a short hint, the control.
function Field({ title, hint, icon: Icon, children }: { title: string; hint?: ReactNode; icon: LucideIcon; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 border-t border-divider pt-5 first:border-t-0 first:pt-0">
      <legend className="float-left flex w-full items-center gap-2.5 text-[15px] font-semibold">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <Icon className="size-4" />
        </span>
        {title}
      </legend>
      <div className="clear-both pt-3">
        {hint && <p className="mb-2.5 text-xs text-text-tertiary">{hint}</p>}
        {children}
      </div>
    </fieldset>
  )
}

// One value from a few: a segmented control (a radio group; arrow keys move the choice).
function Segmented<T extends string | number | null>({ label, options, value, onChange, className }: { label: string; options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void; className?: string }) {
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
            "h-9 rounded-lg px-2 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
            i === at ? "bg-card text-primary shadow-sm ring-1 ring-border" : "text-text-secondary hover:bg-card/60 hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// The job titles: chips, a box to type one more (Enter, a comma or leaving the box adds it), and the profile's own
// titles one press away.
const TITLE_INPUT = "new-search-title"
function TitlesField({ titles, suggestions, onChange, error }: { titles: string[]; suggestions: string[]; onChange: (t: string[]) => void; error: string | null }) {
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
              "flex h-10 min-w-[200px] flex-1 items-center gap-2 rounded-full border bg-card px-3.5 transition-colors focus-within:border-primary focus-within:ring-3 focus-within:ring-ring/20 hover:border-primary-line",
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
                  add(text)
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

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-2 border-b border-divider py-3 last:border-0 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-start">
      <span className="pt-2 text-sm text-text-secondary">{label}</span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">{children}</div>
        {hint && <p className="text-xs text-text-tertiary">{hint}</p>}
      </div>
    </div>
  )
}

// What the CV row says: what Plato read from the picked CV, or what another CV would change.
function cvHint(cv: Draft["cv"], cvs: SearchCv[], cost: number) {
  if (!cv) return `Jobs are matched to the CV on your profile. Trying another career or another version of your CV? Use it for this search only${cost ? ` (reading it costs about ${formatTokens(cost)} tokens)` : ""}.`
  const c = cvs.find((x) => x.id === cv.id)
  const read = c && [c.roles.join(", "), c.years !== null ? `about ${c.years} year${c.years === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")
  return `${read ? `Plato read: ${read}. ` : ""}This search ranks jobs against this CV, and applications from it send this CV. Your profile and its CV stay as they are.`
}

// Words or names the seeker adds one by one (Enter adds; × removes).
function Tags({ values, onChange, placeholder }: { values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  return (
    <>
      {values.map((v) => (
        <FilterChip key={v} on onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`}>
          {v}
        </FilterChip>
      ))}
      {values.length < 10 && <AddPill placeholder={placeholder} onAdd={(t) => (onChange([...new Set([...values, t])]), true)} />}
    </>
  )
}

function AddPill({ placeholder, onAdd }: { placeholder: string; onAdd: (text: string) => boolean }) {
  const [v, setV] = useState("")
  const [bad, setBad] = useState(false)
  return (
    <label className={cn("flex h-9 items-center gap-1.5 rounded-full border border-dashed bg-card px-3 text-sm focus-within:border-primary", bad && "border-destructive")}>
      <Plus className="size-3.5 shrink-0 text-text-tertiary" />
      <input
        value={v}
        onChange={(e) => (setV(e.target.value), setBad(false))}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !v.trim()) return
          e.preventDefault()
          if (onAdd(v.trim())) setV("")
          else setBad(true)
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-28 bg-transparent outline-none placeholder:text-text-tertiary"
      />
    </label>
  )
}

// One reason jobs were left out: how many, in plain words, and their share of what was found.
function LeftOut({ count, label, of }: { count: number; label: string; of: number }) {
  return (
    <li className="flex flex-col gap-1.5">
      <p className="text-sm text-foreground">
        <span className="font-semibold tabular-nums">{count.toLocaleString("en-US")}</span> {label}
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-danger-soft transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(100, of * 100))}%` }} />
      </div>
    </li>
  )
}

export default function NewSearchPage() {
  const router = useRouter()
  const params = useSearchParams()
  const threadId = params.get("thread") ?? undefined // an empty search being set up, instead of a new one
  const runParam = params.get("run") // a search started here: a refresh picks its progress back up
  const [prefs, setPrefs] = useState<Preferences | null>(null)
  const [d, setD] = useState<Draft>(fromPrefs(null, null))
  const [recent, setRecent] = useState<ThreadSummary[]>([])
  const [from, setFrom] = useState<string | null>(null)
  const [sentence, setSentence] = useState("")
  const [filling, setFilling] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [filled, setFilled] = useState<null | "sentence" | "profile">(null)
  // The fit check on Start: a search the profile can't land, why, and Plato's closer one.
  const [misfit, setMisfit] = useState<SearchFit | null>(null)
  // After Start the preview card becomes the search's live progress; the results open when it is done.
  const [restored, setRestored] = useState(false) // the draft was put back (or there was none): saving may begin
  const [running, setRunning] = useState<{
    run: DiscoveryRun
    threadId: string
  } | null>(null)
  const runProgress = useRunProgress(running?.run ?? null)
  const approvedKey = useRef<string | null>(null) // a search Plato itself proposed: not checked again
  const justFixed = useRef(false)
  const [preview, setPreview] = useState<SearchPreview | null>(null)
  const [counting, setCounting] = useState<"idle" | "loading" | "error">("idle")
  const [recount, setRecount] = useState(0) // "Try again" on a failed count
  const [profileTitles, setProfileTitles] = useState<string[]>([]) // the jobs on the CV, newest first
  const [problem, setProblem] = useState<StartProblem | null>(null)
  const [tried, setTried] = useState(false) // Start was pressed: an empty title box now says so
  const madeThread = useRef<string | null>(null) // the thread made for this search: a retry reuses it
  const reduce = useReducedMotion()
  const [watch, setWatch] = useState(true)
  // A search never changes the saved preferences on its own (owner, 2026-11-26): only when the seeker asks.
  const [keep, setKeep] = useState(false)
  const [tokens, setTokens] = useState<{
    cost: number
    balance: number
    refillsOn: string
    awaitingEmail: boolean
  } | null>(null)
  const [starting, setStarting] = useState(false)
  const [checking, setChecking] = useState(false) // the fit check before the search itself
  const [cvs, setCvs] = useState<SearchCv[]>([]) // CVs read for earlier searches, to pick again
  const [cvBusy, setCvBusy] = useState(false)
  const [cvCost, setCvCost] = useState(0)
  // The live balance (refreshed after charges, on focus, every minute) wins over the one read on load.
  const live = useTokens()
  if (tokens && live && (live.balance !== tokens.balance || live.awaitingEmail !== tokens.awaitingEmail))
    setTokens({
      ...tokens,
      balance: live.balance,
      awaitingEmail: live.awaitingEmail,
      refillsOn: live.resetsAt,
    })
  const [error, setErrorText] = useState<string | null>(null)
  // One message at a time: a new note (or clearing it) replaces what the last Start said.
  const setError = (m: string | null) => (setProblem(null), setErrorText(m))
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }))

  useEffect(() => {
    Promise.all([getPreferences().catch(() => null), getProfile().catch(() => null), runParam ? getRun(runParam).catch(() => null) : null]).then(([p, prof, r]) => {
      setPrefs(p)
      setProfileTitles([...new Set((prof?.experiences ?? []).map((x) => x.title?.trim()).filter((t): t is string => !!t))].slice(0, 4))
      // What the seeker had: the started search's details, else the draft they were editing, else the profile.
      const stored = readStored(runParam ? RUN_KEY(runParam) : DRAFT_KEY(threadId))
      const q = r?.query
      const fresh = fromPrefs(p, codeOf(prof?.location?.country))
      const draft = stored?.d ? { ...fresh, ...stored.d } : fresh // an older saved draft lacks the advanced fields
      setD(
        q && !stored
          ? {
              ...draft,
              roles: (q.requestedTitles?.length ? q.requestedTitles : q.titles).slice(0, 8),
              cv: q.cvId ? { id: q.cvId, name: "The CV from that search" } : null,
              countries: q.countries ?? draft.countries,
              work: q.remoteTypes.filter((w) => WORK.some((x) => x.value === w)),
              employment: (q.jobTypes ?? draft.employment).filter((t) => EMPLOYMENT.some((e) => e.value === t)),
            }
          : draft,
      )
      const said = stored?.sentence || q?.sentence // this tab's copy, else the one saved with the search
      if (said) {
        lastParsed.current = said.trim() // already read: no AI call to put it back
        setSentence(said)
      }
      if (r?.thread_id) setRunning({ run: r, threadId: r.thread_id })
      setRestored(true)
    })
    listThreads()
      .then((ts) => setRecent(ts.filter((t) => t.discovery_runs[0]?.query?.titles?.length).slice(0, 2)))
      .catch(() => undefined)
    listSearchCvs()
      .then(setCvs)
      .catch(() => undefined)
    getTokenEstimates()
      .then((e) => (setCvCost(e.estimates.find((x) => x.action === "cv_analysis")?.about ?? 0), e))
      .then((e) =>
        setTokens({
          cost: e.estimates.find((x) => x.action === "deep_search")?.about ?? 0,
          balance: e.balance,
          refillsOn: e.refillsOn,
          awaitingEmail: !!e.awaitingEmail,
        }),
      )
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on load: after Start the address changes and nothing must reload
  }, [])

  // "Use another CV": read once (paid), then this search uses it; the profile's CV stays as it is.
  async function addCv(file: File) {
    setCvBusy(true)
    setError(null)
    try {
      const c = await uploadSearchCv(file)
      setCvs((xs) => [c, ...xs.filter((x) => x.id !== c.id)].slice(0, 5))
      set({ cv: { id: c.id, name: c.name } })
    } catch (e) {
      setError(e instanceof Error ? e.message : "Plato could not read that CV. Try a PDF or Word file.")
    } finally {
      setCvBusy(false)
    }
  }

  // "Start from": an earlier search's details, or the roles on the profile.
  function startFrom(t: ThreadSummary | "profile") {
    if (t === "profile") {
      setFrom("profile")
      return set({ roles: (prefs?.roles ?? []).slice(0, 3) })
    }
    const q = t.discovery_runs[0]!.query
    setFrom(t.id)
    set({
      roles: (q.requestedTitles?.length ? q.requestedTitles : q.titles).slice(0, MAX_TITLES),
      cv: q.cvId
        ? {
            id: q.cvId,
            name: cvs.find((c) => c.id === q.cvId)?.name ?? "The CV from that search",
          }
        : null,
      countries: q.countries?.length ? q.countries : d.countries,
      work: q.remoteTypes?.filter((w) => WORK.some((x) => x.value === w)) ?? d.work,
    })
  }

  useEffect(() => {
    if (restored && !running) writeStored(DRAFT_KEY(threadId), { d, sentence })
  }, [d, sentence, restored, running, threadId])

  // The sentence fills the details shortly after the seeker stops typing (and at once on Enter).
  const lastParsed = useRef("")
  // polish: the AI assistant in the box rewrites the sentence clearly as well (the fields are filled either way).
  async function fill(text = sentence, polish = false) {
    const t = text.trim()
    if (t.length < 8 || (!polish && t === lastParsed.current)) return
    lastParsed.current = t
    setFilling(true)
    setError(null)
    try {
      const p = await parseSearch(t, polish) // polish: the CV completes a short sentence
      setD((x) => ({
        ...x,
        ...(p.roles.length && { roles: p.roles }),
        ...(p.seniority && {
          level: p.seniority === "lead" ? "senior" : p.seniority,
        }),
        ...(p.jobTypes.length && {
          employment: p.jobTypes.filter((j) => EMPLOYMENT.some((e) => e.value === j)),
        }),
        ...(p.countries.length && { countries: p.countries }),
        ...(p.remoteTypes.length && { work: p.remoteTypes }),
        ...(p.visaSponsorshipRequired !== null && {
          visa: p.visaSponsorshipRequired,
        }),
        ...(p.salary && {
          pay: p.salary.amount,
          currency: p.salary.currency,
          period: p.salary.period,
        }),
      }))
      setFilled("sentence")
      if (polish && p.polished) {
        lastParsed.current = p.polished // the rewritten sentence is already read
        setSentence(p.polished)
      }
      setFrom(null)
    } catch {
      setError("Plato could not read that sentence. Pick the details below instead.")
    } finally {
      setFilling(false)
    }
  }
  useEffect(() => {
    const t = setTimeout(() => void fill(), 1500)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-armed on every keystroke; fill reads the latest sentence
  }, [sentence])

  // Live preview over Plato's own index: a database count, no AI, no tokens. Only the latest answer is shown.
  const key = JSON.stringify(d)
  useEffect(() => {
    if (!d.roles.length) return
    let stale = false
    const t = setTimeout(() => {
      setCounting("loading")
      previewSearch({
        titles: d.roles,
        countries: d.countries,
        remoteTypes: d.work,
        jobTypes: d.employment,
        visaSponsorshipRequired: d.visa,
        ...rulesOf(d),
      })
        .then((pv) => !stale && (setPreview(pv), setCounting("idle")))
        .catch(() => !stale && setCounting("error"))
    }, 350)
    return () => {
      stale = true
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key covers the fields the preview reads
  }, [key, recount])

  // Titles one press away: the roles saved on the profile, then the jobs on the CV.
  const roleSuggestions = useMemo(() => {
    const have = new Set(d.roles.map((r) => r.toLowerCase()))
    return [...new Set([...(prefs?.roles ?? []), ...profileTitles])].filter((r) => !have.has(r.toLowerCase())).slice(0, 4)
  }, [prefs, profileTitles, d.roles])
  // The countries the job index covers; a country already on the search (saved earlier, or read from the sentence) stays.
  const countryOptions = useMemo(
    () =>
      [...new Set([...COVERED_COUNTRIES, ...d.countries])].map((c) => ({
        value: c,
        label: nameOf(c),
      })),
    [d.countries],
  )
  // The name the sidebar will list (the server names a search by its first two roles).
  const savesAs = d.roles.length ? d.roles.slice(0, 2).join(", ") : null
  const money = (n: number) => `${d.currency === "USD" ? "$" : `${d.currency} `}${n.toLocaleString("en-US")}`
  const pv = d.roles.length ? preview : null
  const titleError = tried && !d.roles.length ? "Add at least one job title to search for." : null

  useEffect(() => {
    if (justFixed.current) {
      approvedKey.current = key
      justFixed.current = false
    }
  }, [key])

  // Start: first, does this search fit the profile? A search it can't land spends tokens on results the seeker can't
  // use, so they are told, with Plato's closer search one press away. The check failing never blocks the search.
  async function start() {
    if (starting || running) return // one search per press
    if (!d.roles.length) {
      setTried(true)
      document.getElementById(TITLE_INPUT)?.focus()
      return
    }
    // No tokens: say so before anything runs (the fit check, saved preferences, a new thread).
    if (tokens && tokens.balance <= 0)
      return reportOutOfTokens({
        code: tokens.awaitingEmail ? "email_unverified" : "insufficient_tokens",
        message: tokens.awaitingEmail ? "Confirm your email to get your free tokens" : "You have run out of Plato tokens for this month.",
        balance: tokens.balance,
        resetsAt: tokens.refillsOn,
        needed: tokens.cost || undefined,
      })
    if (approvedKey.current !== key) {
      setStarting(true)
      setChecking(true)
      setError(null)
      const fit = await checkSearch({
        cvId: d.cv?.id ?? null,
        sentence,
        roles: d.roles,
        level: d.level,
        employment: d.employment,
        countries: d.countries,
        remoteTypes: d.work,
        visaSponsorshipRequired: d.visa,
        salary: d.pay ? { amount: d.pay, currency: d.currency, period: d.period } : null,
        advanced: {
          residenceCountry: d.home,
          postedWithinDays: d.posted,
          includeKeywords: d.include,
          excludeKeywords: d.exclude,
          excludeCompanies: d.companies,
          salaryShownOnly: d.salaryShown,
          willingToRelocate: d.relocate,
        },
      })
        .catch(() => null)
        .finally(() => setChecking(false))
      if (fit && (!fit.fits || fit.questions?.length)) {
        setStarting(false)
        return setMisfit(fit)
      }
    }
    await run()
  }

  // "Fix it with Plato AI": the whole form and the description, from the profile; the seeker reviews, then starts.
  function applyFix(f: SearchFit) {
    const s = f.suggestion
    setMisfit(null)
    if (!s) return
    justFixed.current = true
    lastParsed.current = s.sentence.trim() // the sentence below is Plato's: no need to read it again
    setSentence(s.sentence)
    setD((x) => ({
      ...x,
      roles: s.roles,
      level: s.level,
      employment: s.employment.filter((e) => EMPLOYMENT.some((m) => m.value === e)),
      countries: s.countries,
      work: s.remoteTypes,
      visa: s.visaSponsorshipRequired,
      ...(s.salary && {
        pay: s.salary.amount,
        currency: s.salary.currency,
        period: s.salary.period,
      }),
    }))
    setFilled("profile")
    setFrom(null)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  // dd: the search to run (the review dialog passes the one its answers changed; state updates land a render later).
  async function run(dd: Draft = d) {
    setMisfit(null)
    setStarting(true)
    setError(null)
    try {
      if (prefs && keep) {
        const { source: _source, ...rest } = prefs
        void _source
        await savePreferences({
          ...rest,
          roles: dd.roles,
          salary_min: dd.pay,
          salary_currency: dd.currency,
          salary_period: dd.period,
          // The saved level is finer (Lead, Manager...): keep it unless the seeker picked a different band.
          seniority: dd.level && dd.level !== levelOf(rest.seniority) ? dd.level : rest.seniority,
          visa_sponsorship_required: dd.visa,
        })
      }
      const id = threadId ?? (madeThread.current ??= (await createThread()).id)
      const body: StartSearch = {
        threadId: id,
        ...(dd.cv?.id && { cvId: dd.cv.id }),
        titles: dd.roles,
        ...(sentence.trim() && { sentence: sentence.trim() }),
        ...(dd.countries.length && { countries: dd.countries }),
        // The form is the whole search: an empty work mode or employment means any, never the saved preference.
        exact: true,
        remoteTypes: dd.work,
        jobTypes: dd.employment,
        visaSponsorshipRequired: dd.visa,
        ...rulesOf(dd),
      }
      // Posted straight through the client (not the api helper) so the status code is there to explain a refusal.
      const started = (await apiClient.post<DiscoveryRun>("/job-seeker/discover", body)).data
      setRunning({ run: started, threadId: id })
      // "Alert me about new matches": a job alert per title. In the background: the search never waits for it.
      if (watch)
        for (const title of dd.roles.slice(0, 2))
          void createAlert({
            kind: "FIELD",
            title,
            location: dd.countries.length === 1 ? nameOf(dd.countries[0]!) : null,
            remote_only: dd.work.length === 1 && dd.work[0] === "remote",
          }).catch(() => undefined)
      // The address carries the search, so a refresh shows its progress again instead of an empty form.
      writeStored(RUN_KEY(started.id), { d: dd, sentence })
      writeStored(DRAFT_KEY(threadId), null)
      router.replace(`/jobs/search?thread=${id}&run=${started.id}`, {
        scroll: false,
      })
      window.scrollTo({ top: 0, behavior: "smooth" })
    } catch (e) {
      setErrorText(null)
      setProblem(startProblem(e))
      setStarting(false)
    }
  }

  // A search that stopped: back to the form with everything as it was, on the same thread.
  function again() {
    if (!running) return
    const id = running.threadId
    setRunning(null)
    setStarting(false)
    router.replace(`/jobs/search?thread=${id}`, { scroll: false })
  }

  return (
    <div className={PAGE}>
      <PageHeader
        crumbs={[{ label: "Jobs", href: JOBS_HOME }]}
        title={running && savesAs ? `${savesAs} search` : "New search"}
        description={running ? "Plato is reading its job index and scoring what fits against your CV. Usually under half a minute." : "Search the open jobs in Plato's job index. Results come newest first, each scored against your CV."}
      />

      <motion.div variants={staggerContainer} initial={reduce ? false : "hidden"} animate="show" className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Phones and tablets: the form, the count with Start, then the sentence shortcut. Desktop: the count stays beside both. */}
        <>
          <motion.section
            variants={fadeUpItem}
            aria-label="Search details"
            inert={!!running}
            className={cn("flex min-w-0 flex-col gap-5 rounded-2xl border bg-card p-5 shadow-card transition-opacity duration-300 sm:p-6", running && "opacity-60")}
          >
            <Field title="Job titles" icon={Briefcase} hint={`A job is kept when its title has your role word. Up to ${MAX_TITLES} titles.`}>
              <TitlesField titles={d.roles} suggestions={roleSuggestions} onChange={(roles) => (set({ roles }), setFrom(null))} error={titleError} />
            </Field>

            <Field title="Where" icon={MapPin} hint="The countries Plato's job index covers. Leave it empty to search all of them.">
              <OptionCombobox id="new-search-countries" options={countryOptions} value={d.countries} onChange={(countries) => set({ countries })} placeholder={d.countries.length ? "Add another country" : "Anywhere · type a country"} />
            </Field>

            <Field title="Work setup" icon={Building2} hint="Pick all you'd take. None picked: any setup.">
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
                        "inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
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

            <div className="grid grid-cols-1 gap-5 border-t border-divider pt-5 lg:grid-cols-2 [&>fieldset]:border-t-0 [&>fieldset]:pt-0">
              <Field title="Level" icon={BarChart3} hint="Jobs titled clearly above or below it are left out.">
                <Segmented label="Level" options={LEVELS} value={d.level} onChange={(level) => set({ level })} className="grid-cols-4" />
              </Field>
              <Field title="Posted within" icon={Clock} hint="Older postings are left out. Any time: every open job.">
                <Segmented label="Posted within" options={POSTED} value={d.posted} onChange={(posted) => set({ posted })} className="grid-cols-3" />
              </Field>
            </div>

            <Field title="Job type" icon={Tag} hint="None picked: any kind. Jobs that don't say are kept.">
              <div className="flex flex-wrap items-center gap-2">
                {EMPLOYMENT.map((e) => (
                  <FilterChip key={e.value} on={d.employment.includes(e.value)} onClick={() => set({ employment: toggle(d.employment, e.value) })}>
                    {e.label}
                  </FilterChip>
                ))}
              </div>
            </Field>

            <Field title="CV to match against" icon={FileText} hint={cvHint(d.cv ?? null, cvs, cvCost)}>
              <div className="flex flex-wrap items-center gap-2">
                <FilterChip on={!d.cv} onClick={() => set({ cv: null })}>
                  My profile CV
                </FilterChip>
                {[...cvs, ...(d.cv && !cvs.some((c) => c.id === d.cv!.id) ? [{ id: d.cv.id, name: d.cv.name }] : [])].map((c) => (
                  <FilterChip key={c.id} on={d.cv?.id === c.id} onClick={() => set({ cv: { id: c.id, name: c.name } })}>
                    <FileText className="size-3.5" />
                    <span className="max-w-44 truncate">{c.name}</span>
                  </FilterChip>
                ))}
                <label
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-dashed px-3 text-sm text-text-secondary transition-colors hover:border-primary hover:text-primary focus-within:ring-2 focus-within:ring-ring",
                    cvBusy && "pointer-events-none opacity-70",
                  )}
                >
                  {cvBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                  {cvBusy ? "Plato is reading it…" : "Use another CV"}
                  <input
                    type="file"
                    accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="sr-only"
                    disabled={cvBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ""
                      if (f) void addCv(f)
                    }}
                  />
                </label>
              </div>
            </Field>

            {/* More filters: folded by default; every rule is enforced by the search on each job. */}
            <div className="border-t border-divider">
              <button
                type="button"
                onClick={() => setAdvancedOpen((o) => !o)}
                aria-expanded={advancedOpen}
                aria-controls="new-search-more"
                className="group -mx-2 mt-1.5 flex w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-xl px-2 py-3 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/30"
              >
                <span className="flex items-center gap-2.5 text-[15px] font-semibold">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                    <SlidersHorizontal className="size-4" />
                  </span>
                  More filters
                  <span className="hidden text-xs font-normal text-text-tertiary sm:inline">pay, visa, keywords, companies</span>
                  {advancedCount(d) > 0 && <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary tabular-nums">{advancedCount(d)} on</span>}
                </span>
                <ChevronDown className={cn("size-4 text-text-tertiary transition-transform duration-200 group-hover:text-foreground", advancedOpen && "rotate-180")} />
              </button>
              <AnimatePresence initial={false}>
                {advancedOpen && (
                  <motion.div
                    id="new-search-more"
                    initial={reduce ? false : { height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={reduce ? undefined : { height: 0, opacity: 0 }}
                    transition={{ duration: 0.22, ease: "easeOut" }}
                    className="overflow-hidden"
                  >
                    <Row label="Live in & visa" hint="Remote jobs open only to other regions are left out. With sponsorship needed, jobs that say they won’t sponsor are left out.">
                      <Select
                        items={ALL_COUNTRIES.map((c) => ({
                          value: c.code,
                          label: c.name,
                        }))}
                        value={d.home ?? ""}
                        onValueChange={(v) =>
                          v &&
                          set({
                            home: v,
                            ...(d.countries.length &&
                              d.countries.every((c) => c === v) && {
                                visa: false,
                              }),
                          })
                        }
                      >
                        <SelectTrigger aria-label="Where you live" className="h-9 gap-1.5 rounded-full px-3 font-semibold">
                          <MapPin className="size-4 text-text-tertiary" />
                          <SelectValue placeholder="Where you live" />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          {ALL_COUNTRIES.map((c) => (
                            <SelectItem key={c.code} value={c.code}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FilterChip on={d.visa} onClick={() => set({ visa: true })}>
                        Need visa sponsorship
                      </FilterChip>
                      <FilterChip on={!d.visa} onClick={() => set({ visa: false })}>
                        Don&apos;t need it
                      </FilterChip>
                    </Row>
                    <Row label="Minimum pay" hint="Jobs that state lower pay are left out; jobs that don’t state pay are kept.">
                      <Input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        value={d.pay ?? ""}
                        onChange={(e) =>
                          set({
                            pay: e.target.value === "" ? null : Number(e.target.value),
                          })
                        }
                        placeholder="e.g. 3000"
                        aria-label="Minimum pay"
                        className="h-9 w-28 rounded-xl text-sm font-semibold tabular-nums"
                      />
                      <Select
                        items={[...new Set([d.currency, ...CURRENCIES])].map((c) => ({
                          value: c,
                          label: c,
                        }))}
                        value={d.currency}
                        onValueChange={(v) => v && set({ currency: v })}
                      >
                        <SelectTrigger aria-label="Currency" className="h-9 rounded-xl font-semibold">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[...new Set([d.currency, ...CURRENCIES])].map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {(["MONTHLY", "YEARLY"] as const).map((p) => (
                        <FilterChip key={p} on={d.period === p} onClick={() => set({ period: p })}>
                          {p === "MONTHLY" ? "per month" : "per year"}
                        </FilterChip>
                      ))}
                    </Row>
                    <Row label="Must include" hint="At least one of these words in the title or description, e.g. a skill or tool.">
                      <Tags values={d.include} onChange={(include) => set({ include })} placeholder="Add a keyword" />
                    </Row>
                    <Row label="Leave out" hint="Jobs whose title has any of these words, e.g. “PHP” or “Sales”.">
                      <Tags values={d.exclude} onChange={(exclude) => set({ exclude })} placeholder="Add a word" />
                    </Row>
                    <Row label="Skip companies" hint="No jobs from these companies.">
                      <Tags values={d.companies} onChange={(companies) => set({ companies })} placeholder="Add a company" />
                    </Row>
                    <Row label="Pay shown">
                      <FilterChip on={d.salaryShown} onClick={() => set({ salaryShown: !d.salaryShown })}>
                        Only jobs that show a salary
                      </FilterChip>
                    </Row>
                    <Row label="Relocation" hint="On: on-site jobs anywhere in the countries above, not only near you.">
                      <FilterChip on={d.relocate} onClick={() => set({ relocate: !d.relocate })}>
                        I can relocate
                      </FilterChip>
                    </Row>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <fieldset className="-mb-2 flex min-w-0 flex-col border-t border-divider pt-1.5">
              <legend className="sr-only">After the search</legend>
              <label className="-mx-2 flex cursor-pointer items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-muted/60">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                  <BellRing className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Alert me about new matches</span>
                  <span className="block text-xs text-text-tertiary">Follows these titles: new jobs that fit come to Home and your email digest.</span>
                </span>
                <Switch checked={watch} onCheckedChange={setWatch} aria-label="Alert me about new matches" />
              </label>
              {prefs && (
                <label className="-mx-2 flex cursor-pointer items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-muted/60">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                    <Save className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">Save as my search preferences</span>
                    <span className="block text-xs text-text-tertiary">Off: this search is just this search, and your profile stays as it is.</span>
                  </span>
                  <Switch checked={keep} onCheckedChange={setKeep} aria-label="Save as my search preferences" />
                </label>
              )}
            </fieldset>
          </motion.section>

          {/* The shortcut: one sentence fills the form above (one small AI read); every field stays editable. */}
          <motion.section
            variants={fadeUpItem}
            inert={!!running}
            className={cn("order-3 min-w-0 rounded-2xl border bg-card p-5 shadow-card transition-opacity duration-300 sm:p-6 xl:order-none xl:col-start-1 xl:row-start-2", running && "opacity-60")}
          >
            <h2 className="flex items-center gap-2.5 text-[15px] font-semibold">
              <span className="grid size-8 place-items-center rounded-lg bg-primary-soft text-primary">
                <Sparkles className="size-4" />
              </span>
              Or describe the job
              {filling && <Loader2 className="size-4 animate-spin text-primary motion-reduce:animate-none" aria-label="Filling in the details" />}
              {filled && !filling && (
                <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-1 text-xs font-medium text-primary">
                  <Check className="size-3" /> {filled === "profile" ? "Filled in from your profile" : "Form filled in"}
                </span>
              )}
            </h2>
            <p className="mt-1.5 mb-3 text-xs text-text-tertiary">Write it in a sentence and Plato fills in the form above. You can still change anything.</p>
            <div className="relative">
              <Textarea
                value={sentence}
                onChange={(e) => setSentence(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), void fill())}
                rows={2}
                maxLength={600}
                placeholder="Presales or solutions consulting in Saudi or the UAE. Hybrid or remote, full-time, at least $3,000 a month."
                aria-label="Describe the job"
                className="resize-none rounded-xl border-primary-line pb-11 text-[15px] focus-visible:border-primary"
              />
              {/* The AI assistant in the box: a clearer sentence, and every field it states filled in. */}
              <button
                type="button"
                onClick={() => void fill(sentence, true)}
                disabled={filling || sentence.trim().length < 8}
                className="absolute right-2.5 bottom-2.5 inline-flex h-8 items-center gap-1.5 rounded-full bg-primary-soft px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground disabled:pointer-events-none disabled:opacity-50"
              >
                {filling ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                Polish with AI
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-sm text-text-tertiary">Start from</span>
              {recent.map((t) => (
                <FilterChip key={t.id} on={from === t.id} onClick={() => startFrom(t)}>
                  {(t.title ?? "Search").replace(/ search$/i, "")}
                </FilterChip>
              ))}
              {(prefs?.roles.length ?? 0) > 0 && (
                <FilterChip on={from === "profile"} onClick={() => startFrom("profile")}>
                  Roles like my last job
                </FilterChip>
              )}
            </div>
          </motion.section>
        </>

        <motion.aside variants={fadeUpItem} className={cn("flex min-w-0 flex-col gap-5 xl:sticky xl:top-24 xl:col-start-2 xl:row-span-2 xl:row-start-1", running && "order-first xl:order-none")}>
          {running ? (
            <SearchProgressCard run={running.run} progress={runProgress} onDone={() => router.push(threadHref(running.threadId))} onRetry={again} />
          ) : (
            <section className="rounded-2xl border border-primary-line bg-card p-5 shadow-card" aria-label="Jobs that fit">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold tracking-[0.08em] text-text-tertiary uppercase">Open jobs that fit</p>
                {pv && counting !== "error" && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-1 text-xs font-medium text-primary">
                    <RefreshCw className={cn("size-3", counting === "loading" && "animate-spin motion-reduce:animate-none")} /> {counting === "loading" ? "Counting" : "Live"}
                  </span>
                )}
              </div>
              <div aria-live="polite">
                {!d.roles.length ? (
                  <div className="mt-4 flex items-start gap-3 rounded-xl bg-muted/60 p-3.5">
                    <Search className="mt-0.5 size-4 shrink-0 text-text-tertiary" />
                    <p className="text-sm text-text-secondary">Add a job title and Plato counts the open jobs that fit, as you edit.</p>
                  </div>
                ) : counting === "error" ? (
                  <div className="mt-4 flex flex-col items-start gap-2.5 rounded-xl border border-warning-line bg-warning-soft/60 p-3.5">
                    <p className="flex items-start gap-2 text-sm text-foreground">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-ink" />
                      Plato could not count the jobs right now. You can still start the search.
                    </p>
                    <Button size="sm" variant="outline" onClick={() => setRecount((n) => n + 1)} className="gap-1.5 rounded-full">
                      <RefreshCw className="size-3.5" />
                      Count again
                    </Button>
                  </div>
                ) : !pv ? (
                  <div className="mt-4 flex flex-col gap-3" role="status" aria-label="Counting the jobs that fit">
                    <Skeleton className="h-12 w-28 rounded-xl" />
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="mt-3 h-10 w-full rounded-xl" />
                    <Skeleton className="h-10 w-full rounded-xl" />
                  </div>
                ) : (
                  <div className={cn("transition-opacity duration-200", counting === "loading" && "opacity-60")}>
                    <p className="mt-3 flex items-baseline gap-2.5">
                      <span className="text-5xl font-semibold tracking-tight text-primary tabular-nums">
                        <CountUp value={pv.canTake} />
                      </span>
                      <span className="text-[15px] text-text-secondary">{pv.canTake === 1 ? "job fits" : "jobs fit"} everything you picked</span>
                    </p>
                    <p className="mt-1 text-sm text-text-tertiary">
                      out of {pv.found.toLocaleString("en-US")} open {pv.found === 1 ? "job" : "jobs"} with {d.roles.length === 1 ? "this title" : "these titles"}
                    </p>
                    {pv.canTake === 0 && (
                      <p className="mt-3 rounded-xl bg-muted/60 p-3 text-sm text-text-secondary">
                        {pv.found === 0
                          ? "No open job has this title right now. Try a shorter or more common title, like “Accountant” instead of “Senior Tax Accountant II”."
                          : "Nothing fits all of it. Add a country, pick more work setups, or loosen a filter."}
                      </p>
                    )}
                    {(() => {
                      const share = (n: number) => (pv.found ? n / pv.found : 0)
                      const rows = [
                        {
                          n: pv.relocate,
                          label: "are in other countries or a work setup you didn’t pick",
                        },
                        {
                          n: pv.payBelow,
                          label: `pay less than ${d.pay ? money(d.pay) : "your minimum"}`,
                        },
                        {
                          n: pv.noVisa,
                          label: "say they won’t sponsor a visa",
                        },
                        {
                          n: pv.other,
                          label: "don’t meet your level, date or other filters",
                        },
                      ].filter((r) => r.n > 0)
                      return rows.length ? (
                        <div className="mt-4 border-t border-divider pt-4">
                          <p className="mb-3 text-xs font-semibold tracking-[0.08em] text-text-tertiary uppercase">Left out by your choices</p>
                          <ul className="flex flex-col gap-3.5">
                            {rows.map((r) => (
                              <LeftOut key={r.label} count={r.n} label={r.label} of={share(r.n)} />
                            ))}
                          </ul>
                        </div>
                      ) : null
                    })()}
                    {pv.top.length > 0 && (
                      <div className="mt-4 border-t border-divider pt-4">
                        <p className="mb-2 text-xs font-semibold tracking-[0.08em] text-text-tertiary uppercase">Some of them</p>
                        <ul className="-mx-2 flex flex-col">
                          {pv.top.slice(0, 3).map((j) => (
                            <li key={j.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5 text-sm transition-colors hover:bg-muted/60">
                              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-xs font-semibold text-primary">{initials(j.company)}</span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium text-foreground">{j.title}</span>
                                <span className="block truncate text-xs text-text-tertiary">{[j.company, j.location].filter(Boolean).join(" · ")}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* The one action, with what went wrong (if anything) right above it. */}
              <div className="mt-5 flex flex-col gap-3 border-t border-divider pt-4">
                {(problem || error) && (
                  <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-foreground">
                    <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                    <span className="min-w-0">
                      {problem?.message ?? error}
                      {problem?.running && (
                        <Link href={`/jobs/search?thread=${problem.running.threadId}&run=${problem.running.runId}`} className="ml-1 font-semibold text-primary hover:underline">
                          Open the running search
                        </Link>
                      )}
                    </span>
                  </div>
                )}
                <Button onClick={() => void start()} disabled={starting} aria-busy={starting} className="h-12 w-full gap-2 rounded-xl text-[15px]">
                  {starting ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Search className="size-4" />}
                  {checking ? "Checking your search…" : starting ? "Starting…" : "Search jobs"}
                </Button>
                {tokens && tokens.cost > 0 && tokens.balance < tokens.cost ? (
                  <p role="status" className="flex items-start gap-1.5 text-xs text-warning-ink">
                    <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning" />
                    {tokens.balance <= 0
                      ? "You have no tokens left, so a new search can't start until your refill or a top-up."
                      : `Your ${formatTokens(tokens.balance)} tokens may not cover the AI ranking of the top jobs. Finding and matching jobs is free.`}
                  </p>
                ) : (
                  <p className="text-center text-xs text-text-tertiary">
                    {savesAs ? `Saves as “${savesAs}”` : "Reads Plato's job index"}
                    {tokens?.cost ? ` · about ${formatTokens(tokens.cost)} tokens` : ""}
                    {tokens ? ` · you have ${formatTokens(tokens.balance)}` : ""}
                  </p>
                )}
                <Button variant="ghost" onClick={() => router.push(threadId ? threadHref(threadId) : JOBS_HOME)} disabled={starting} className="h-9 rounded-xl text-text-secondary">
                  Cancel
                </Button>
              </div>
            </section>
          )}
        </motion.aside>
      </motion.div>
      <ReviewDialog
        fit={misfit}
        draft={d}
        tokens={tokens?.cost ?? null}
        onFix={applyFix}
        onProceed={(next) => {
          setD(next)
          void run(next)
        }}
        onClose={() => setMisfit(null)}
      />
    </div>
  )
}

// A review answer, in the form's own fields.
function patchDraft(x: Draft, p: ReviewPatch): Draft {
  return {
    ...x,
    ...(p.level && { level: p.level }),
    ...(p.remoteTypes && { work: p.remoteTypes }),
    ...(p.visaSponsorshipRequired !== undefined && {
      visa: p.visaSponsorshipRequired,
    }),
    ...(p.willingToRelocate !== undefined && { relocate: p.willingToRelocate }),
    ...(p.residenceCountry && { home: p.residenceCountry }),
    ...(p.clearSalary && { pay: null }),
  }
}

// "Before we search": Plato's questions about this search (rules), and the AI's warning when the role is from another
// field. Each answer changes the search; unanswered ones leave it as it is.
function ReviewDialog({ fit, draft, tokens, onFix, onProceed, onClose }: { fit: SearchFit | null; draft: Draft; tokens: number | null; onFix: (f: SearchFit) => void; onProceed: (d: Draft) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [picked, setPicked] = useState<Record<string, number>>({})
  const [home, setHome] = useState<string | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (fit && !el.open) {
      setPicked({})
      setHome(null)
      el.showModal()
    }
    if (!fit && el.open) el.close()
  }, [fit])
  const questions = fit?.questions ?? []
  const answered = Object.keys(picked).length + (home ? 1 : 0)
  const next = () => {
    let x = home ? { ...draft, home } : draft
    for (const q of questions) {
      const o = q.options[picked[q.id] ?? -1]
      if (o) x = patchDraft(x, o.patch)
    }
    return x
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="review-title"
      onCancel={(e) => (e.preventDefault(), onClose())}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(560px,calc(100vw-2rem))] rounded-2xl border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/40"
    >
      {fit && (
        <div className="flex flex-col gap-4 p-6">
          <div className="flex items-start gap-3">
            <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", fit.fits ? "bg-primary/10 text-primary" : "bg-warning-soft text-warning-ink")}>
              {fit.fits ? <Sparkles className="size-5" /> : <AlertTriangle className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="review-title" className="text-lg font-semibold">
                {fit.fits ? "Before we search" : "This search doesn\u2019t match your profile"}
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                {fit.fits
                  ? `A few quick answers so Plato keeps only jobs you can take. The search uses your tokens${tokens ? ` (about ${formatTokens(tokens)})` : ""}.`
                  : `Plato would search for jobs your profile is unlikely to land. If you go ahead, the search still uses your tokens${tokens ? ` (about ${formatTokens(tokens)})` : ""}.`}
              </p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full text-text-tertiary hover:bg-muted">
              <X className="size-4" />
            </button>
          </div>
          {!fit.fits && fit.reasons.length > 0 && (
            <div className="flex flex-col gap-3 rounded-xl border border-warning-line bg-warning-soft/60 px-4 py-3 text-sm">
              <ul className="flex flex-col gap-1.5">
                {fit.reasons.map((r) => (
                  <li key={r} className="flex gap-2">
                    <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-warning-ink" />
                    {r}
                  </li>
                ))}
              </ul>
              {fit.suggestion && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-warning-line pt-3">
                  <p className="text-text-secondary">
                    A closer fit: <span className="font-medium text-foreground">{fit.suggestion.roles.join(", ")}</span>
                  </p>
                  <Button size="sm" onClick={() => onFix(fit)} className="gap-1.5 rounded-full">
                    <Sparkles className="size-3.5" />
                    Fix it with Plato AI
                  </Button>
                </div>
              )}
            </div>
          )}
          {questions.length > 0 && (
            <ol className="flex flex-col gap-3">
              {questions.map((q, i) => (
                <li key={q.id} className="rounded-xl border bg-background/60 p-4">
                  <p className="flex gap-2 text-sm font-semibold">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] text-primary">{i + 1}</span>
                    {q.title}
                  </p>
                  <p className="mt-1 pl-7 text-xs text-text-secondary">{q.why}</p>
                  <div className="mt-3 flex flex-wrap gap-2 pl-7">
                    {q.id === "residence" ? (
                      <Select
                        items={ALL_COUNTRIES.map((c) => ({
                          value: c.code,
                          label: c.name,
                        }))}
                        value={home ?? ""}
                        onValueChange={(v) => v && setHome(v)}
                      >
                        <SelectTrigger aria-label="Where you live" className="h-9 gap-1.5 rounded-full px-3 font-semibold">
                          <MapPin className="size-4 text-text-tertiary" />
                          <SelectValue placeholder="Pick your country" />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          {ALL_COUNTRIES.map((c) => (
                            <SelectItem key={c.code} value={c.code}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      q.options.map((o, j) => (
                        <FilterChip key={o.label} on={picked[q.id] === j} onClick={() => setPicked((p) => (p[q.id] === j ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== q.id)) : { ...p, [q.id]: j }))}>
                          {o.label}
                          {j === 0 && q.options.length > 1 && <span className="ml-1 text-[10px] font-medium uppercase tracking-wide text-primary">Suggested</span>}
                        </FilterChip>
                      ))
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <div className="sticky bottom-0 -mx-6 -mb-6 mt-1 flex flex-col-reverse gap-2 border-t bg-card px-6 py-4 sm:static sm:m-0 sm:flex-row sm:justify-end sm:border-0 sm:p-0">
            <Button variant="outline" onClick={() => onProceed(draft)} className="rounded-full">
              {fit.fits ? "Search as it is" : "Search anyway"}
            </Button>
            {questions.length > 0 && (
              <Button disabled={!answered} onClick={() => onProceed(next())} className="rounded-full">
                Search with {answered === 1 ? "this answer" : "these answers"}
              </Button>
            )}
          </div>
        </div>
      )}
    </dialog>
  )
}
