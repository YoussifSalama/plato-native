"use client"

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Briefcase, Check, CircleAlert, Clock, FileText, Loader2, Lock, MapPin, Plus, RefreshCw, Search, SearchX, ShieldCheck, Upload, WifiOff, X, type LucideIcon } from "lucide-react"
import { cn } from "cn"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Boat, OliveTree, Plane, Sea, SiteLogo, Temple } from "@/components/site/scene"
import { pill } from "@/components/site/ui"
import { CompanyAvatar } from "@/components/company-avatar"
import { useLeaveGuard } from "@/lib/use-leave-guard"
import { COVERED_COUNTRIES } from "@/lib/countries"
import { takeCv } from "@/lib/jobs/pending-cv"
import { onApp, PRIVACY, TERMS } from "@/lib/site"
import { getGuest, getGuestSearch, OFFLINE, retryable, pickGuestJobs, startGuestSearch, uploadGuestCv, type GuestJob, type GuestPreviewJob, type GuestSearch, type GuestSearchInput, type GuestView } from "@/lib/jobs/guest"

// The public first search (owner request 2026-11-26): CV first, then one "is this right?" screen, then the search
// (about a minute, server-side), then the two best jobs open and a free-signup gate for the rest. The visitor is
// known by a device cookie, so a refresh or a return resumes where they were, and signup moves everything over.
// Screens follow the research spec (reports/Guest CV search first run UX.md): honest counts, locked tiles drawn
// from nothing (the server sends only their number), no gate when there is nothing to lock.

const REGION = new Intl.DisplayNames(["en"], { type: "region" })
const countryName = (c: string) => (c === "AE" ? "UAE" : (REGION.of(c) ?? c))
// Only the countries the job index covers (the list is shared with the signed-in New search).
const COUNTRY_OPTIONS = COVERED_COUNTRIES.map((c) => ({ value: c, label: countryName(c) }))
const WORK = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
] as const
const LEVELS = [
  { value: null, label: "Any" },
  { value: "entry", label: "Entry" },
  { value: "mid", label: "Mid" },
  { value: "senior", label: "Senior" },
] as const
const ALL_WORK = WORK.map((w) => w.value)
const MAX_MB = 10
const ACCEPT = ".pdf,application/pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const ACCOUNT_NEEDED = /create a free account/i
const jobsWord = (n: number) => `${n.toLocaleString("en-US")} job${n === 1 ? "" : "s"}`
// The index size, rounded down: 41,237 -> "41,000+". Small counts stay exact.
const roughly = (n: number) => (n >= 1000 ? `${(Math.floor(n / 1000) * 1000).toLocaleString("en-US")}+` : n >= 100 ? `${Math.floor(n / 100) * 100}+` : `${n}`)
const INDETERMINATE = "h-full w-1/3 animate-[indeterminate_1.5s_ease-in-out_infinite] rounded-full bg-[linear-gradient(90deg,var(--primary),var(--azure))] motion-reduce:w-full motion-reduce:animate-none"

// ---------- Shell ----------

type Step = 0 | 1 | 2
const STEPS = ["Upload", "Check", "Jobs"]

function Shell({ step, children }: { step: Step | null; children: ReactNode }) {
  return (
    <div className="theme-site relative flex min-h-dvh w-full flex-col overflow-clip bg-[#edf8ff] text-foreground">
      <style>{"@keyframes indeterminate { from { transform: translateX(-100%) } to { transform: translateX(300%) } }"}</style>
      <header className="absolute inset-x-0 top-[30px] z-20">
        <div className="mx-auto flex min-h-[68px] w-[calc(100%-60px)] max-w-[1080px] items-center justify-between gap-3 rounded-full bg-white/94 py-2 pr-2.5 pl-[26px] shadow-[0_14px_34px_-18px_#0a3c7880] max-sm:w-[calc(100%-44px)] max-sm:pl-5">
          <Link href="/" aria-label="Plato home" className="shrink-0">
            <SiteLogo />
          </Link>
          {step !== null && (
            <ol aria-label="Progress" className="hidden items-center gap-2.5 text-[15px] font-semibold md:flex">
              {STEPS.map((s, i) => (
                <li key={s} aria-current={i === step ? "step" : undefined} className={cn("flex items-center gap-2", i > step && "text-text-tertiary")}>
                  <span className={cn("grid size-7 place-items-center rounded-full text-sm", i <= step ? "bg-primary text-white" : "bg-primary-soft text-foreground")}>{i < step ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}</span>
                  {s}
                  {i < STEPS.length - 1 && <span aria-hidden className="mx-1 h-0.5 w-6 rounded-full bg-border" />}
                </li>
              ))}
            </ol>
          )}
          <nav className="flex shrink-0 items-center gap-5 text-base font-semibold whitespace-nowrap max-sm:gap-3">
            <Link href={onApp("/login")} className="transition-colors hover:text-primary">
              Log in
            </Link>
            <Link href={onApp("/signup")} className={pill({ size: "small", className: "max-sm:px-4" })}>
              Sign up
            </Link>
          </nav>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="mx-auto flex w-full max-w-[1080px] flex-wrap justify-between gap-3 px-6 py-8 text-sm text-text-tertiary">
        <span>Plato finds jobs, tailors your resume and applies for you.</span>
        <span className="flex gap-5">
          <a href={PRIVACY} className="hover:text-primary">
            Privacy
          </a>
          <a href={TERMS} className="hover:text-primary">
            Terms
          </a>
        </span>
      </footer>
    </div>
  )
}

// Each screen's title takes focus when the screen changes (not on first load), so keyboard and screen-reader users
// land on the new step.
function Title({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h1 data-step-title tabIndex={-1} className={cn("outline-none", className)}>
      {children}
    </h1>
  )
}

// A message with what to do next; the "create a free account" limits get the button for it.
// The first sentence is the title (what happened), the rest the detail (what to do); the retry sits inside the banner.
function Problem({ message, className, onRetry }: { message: string; className?: string; onRetry?: () => void }) {
  if (ACCOUNT_NEEDED.test(message)) return <LimitNotice message={message} className={className} />
  const cut = message.search(/[.!?](\s|$)/)
  const title = cut > 0 ? message.slice(0, cut + 1) : message
  const detail = cut > 0 ? message.slice(cut + 1).trim() : ""
  const Icon = message === OFFLINE ? WifiOff : CircleAlert
  return (
    <div role="alert" className={cn("flex items-start gap-3 rounded-2xl border border-destructive/20 bg-danger-soft/70 p-4 text-left", className)}>
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-card text-destructive shadow-card">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {detail && <p className="mt-0.5 text-sm text-text-secondary">{detail}</p>}
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry} className="mt-3 gap-1.5 rounded-full bg-card">
            <RefreshCw className="size-3.5" />
            Try again
          </Button>
        )}
      </div>
    </div>
  )
}

// A guest limit (CV uploads, searches) is not an error: it is where the free account starts. Calm, in brand.
function LimitNotice({ message, className }: { message: string; className?: string }) {
  const title = /cv/i.test(message) ? "You've used your free resume upload" : "You've used your free searches"
  return (
    <div role="status" className={cn("flex flex-col items-center gap-3 rounded-[22px] bg-primary-tint px-5 py-8 text-center", className)}>
      <span className="grid size-12 place-items-center rounded-2xl bg-card text-primary shadow-card">
        <Lock className="size-5" />
      </span>
      <b className="text-[26px] leading-[1.2] font-bold tracking-[-.03em]">{title}</b>
      <p className="max-w-sm text-sm text-text-secondary">
        {message} Free. No card. Your resume and search come with you.
      </p>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
        <Link href={onApp("/signup")} className={pill()}>
          Create free account
        </Link>
        <Link href={onApp("/login")} className={buttonVariants({ variant: "ghost", className: "h-11" })}>
          Log in
        </Link>
      </div>
    </div>
  )
}

// ---------- The top of every step: the landing's coast on the upload, its calm pale blue after ----------

function Hero({ title, sub, children, scene }: { title: ReactNode; sub?: ReactNode; children?: ReactNode; scene?: boolean }) {
  return (
    <section className={cn("relative isolate text-center", scene ? "m-3.5 mb-0 overflow-hidden rounded-[40px] bg-day px-6 pt-[150px] pb-[330px] max-sm:pb-[200px]" : "px-4 pt-[150px] pb-10")}>
      {scene && (
        <div aria-hidden className="absolute inset-0 -z-10">
          <Sea className="bottom-0" />
          <Boat className="bottom-[78px] left-[20%] max-md:left-[10%]" />
          <OliveTree className="bottom-[-10px] left-[1.5%] w-[clamp(170px,18vw,260px)] max-lg:hidden" />
          <Temple className="right-0 bottom-0 w-[clamp(200px,20vw,290px)] max-lg:hidden" />
          <Plane className="top-[22%] left-[14%] w-[92px] max-md:hidden" />
          <Plane move="late" className="top-[17%] right-[24%] w-[58px] max-md:hidden" />
        </div>
      )}
      <Title className={cn("mx-auto", scene ? "max-w-[820px] text-[clamp(38px,5.6vw,76px)] leading-none font-bold tracking-[-.055em] text-balance" : "max-w-[820px] type-site-step")}>{title}</Title>
      {sub && <p className={cn("mx-auto mt-4 max-w-[560px] text-lg leading-normal text-balance", scene ? "font-medium" : "text-text-secondary")}>{sub}</p>}
      {children}
    </section>
  )
}

// ---------- 1. Upload ----------

// Also in the first HTML (the skeleton below): what a search engine reads, and no flash of grey for a visitor.
function UploadHero() {
  return <Hero scene title="See your jobs before you sign up" sub="Upload your resume. Plato reads it, goes through every open job and shows you the best matches in about a minute." />
}

// Also part of the page as the server sends it, so search engines read it.
function HowItWorks() {
  return (
    <ol aria-label="How it works" className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-3">
      {(
        [
          ["Upload your resume", "PDF or Word. Plato reads your roles, skills and experience."],
          ["Check what Plato read", "Your roles, where and level, filled in for you."],
          ["See your best matches", "Two are free. Sign up free to see every job and apply."],
        ] as const
      ).map(([t, d], i) => (
        <li key={t} className="rounded-[22px] bg-white p-5">
          <span className="block text-[40px] leading-none font-bold tracking-[-.05em] text-primary">{i + 1}</span>
          <b className="mt-3 block text-lg leading-tight tracking-[-.02em]">{t}</b>
          <span className="mt-1.5 block text-[15px] leading-normal text-text-secondary">{d}</span>
        </li>
      ))}
    </ol>
  )
}

// What is wrong with a file before it is sent, in the "The selected file must..." style.
function checkFile(f: File): string | null {
  const name = f.name.toLowerCase()
  if (name.endsWith(".doc")) return "The selected file must be a PDF or Word (.docx) file. If it's an older .doc, save it as .docx or PDF."
  if (!name.endsWith(".pdf") && !name.endsWith(".docx")) return "The selected file must be a PDF or Word (.docx) file."
  if (f.size > MAX_MB * 1024 * 1024) return `The selected file must be smaller than ${MAX_MB} MB.`
  if (f.size === 0) return "We couldn't open this file. Try exporting it again as PDF."
  return null
}
const sizeLabel = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

function UploadScreen({ onUploaded, onBack, announce }: { onUploaded: (g: GuestView) => void; onBack?: () => void; announce: (m: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [sent, setSent] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  // Refresh, close or a link while the file is on its way: ask first (the upload would stop).
  useLeaveGuard(busy, "Your resume is still uploading. If you leave now, the upload stops. Leave anyway?")

  async function send(f: File | undefined) {
    if (!f || busy) return
    const bad = checkFile(f)
    setFile(f)
    setError(bad)
    if (bad) return
    setBusy(true)
    setSent(0)
    announce("File accepted. Uploading your resume.")
    try {
      const g = await uploadGuestCv(f, (p) => {
        setSent(p)
        if (p >= 1) announce("Reading your resume.")
      })
      announce("Your resume is read. Check what Plato found.")
      onUploaded(g)
    } catch (e) {
      setError(e instanceof Error ? e.message : OFFLINE)
      setBusy(false)
    }
  }

  // Picked on the landing already: it goes up as soon as this screen is here.
  const sendRef = useRef(send)
  useEffect(() => {
    const file = takeCv()
    if (file) void sendRef.current(file)
  }, [])

  return (
    <div>
      <UploadHero />

      <div className="relative z-10 mx-auto -mt-[250px] max-sm:-mt-[120px] max-w-[720px] px-4 pb-10">
        <div
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={(e) => e.currentTarget === e.target && setOver(false)}
          onDrop={(e) => (e.preventDefault(), setOver(false), void send(e.dataTransfer.files?.[0]))}
          className={cn("rounded-[28px] bg-white p-5 shadow-(--site-float) transition-shadow sm:p-8", over && "shadow-[0_0_0_4px_color-mix(in_oklch,var(--primary)_15%,transparent)]")}
        >
          {error && ACCOUNT_NEEDED.test(error) ? (
            <LimitNotice message={error} />
          ) : file && busy ? (
            <div className="flex flex-col items-center px-2 py-10 text-center">
              <Dots />
              <b className="mt-7 block text-[26px] leading-[1.2] font-bold tracking-[-.03em]">{sent < 1 ? "Uploading your resume" : "Reading your resume"}</b>
              <span className="mt-2 block max-w-full truncate text-base text-text-secondary">
                {file.name} · {sizeLabel(file.size)}
              </span>
              <span className="mt-6 block h-2 w-full max-w-[360px] overflow-hidden rounded-full bg-muted">{sent < 1 ? <span className="block h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${Math.max(4, sent * 100)}%` }} /> : <span className={cn("block", INDETERMINATE)} />}</span>
              <span className="mt-3 text-[15px] text-text-tertiary">{sent < 1 ? `${Math.round(sent * 100)}%` : "This takes about 20 seconds."}</span>
            </div>
          ) : (
            // The whole area opens the picker on click (the button stays the keyboard way in).
            <div onClick={(e) => e.target === e.currentTarget && input.current?.click()} className={cn("group/drop flex cursor-pointer flex-col items-center gap-4 rounded-[22px] border-2 border-dashed px-4 py-9 text-center transition-[background-color,border-color] duration-200", over ? "border-primary bg-primary-tint" : "border-input hover:border-primary-line hover:bg-primary-tint/40")}>
              <span className="pointer-events-none relative grid size-14 place-items-center rounded-2xl bg-primary-soft text-primary transition-transform duration-300 group-hover/drop:-translate-y-0.5">
                <span aria-hidden className="absolute inset-0 rounded-2xl ring-4 ring-primary/10 motion-safe:animate-ping [animation-duration:2.4s]" />
                <FileText className="size-6" />
              </span>
              <span className="pointer-events-none">
                <b className="block text-xl tracking-[-.02em]">{over ? "Drop it to upload" : "Add your resume to start"}</b>
                <span className="mt-1 hidden text-sm text-text-tertiary [@media(hover:hover)]:block">Drag it here, or choose the file</span>
              </span>
              <Button onClick={() => input.current?.click()} className="h-14 w-full gap-2.5 rounded-full text-[17px] sm:w-auto sm:px-9">
                <Upload className="size-[18px]" />
                Upload your resume
              </Button>
              <span className="pointer-events-none flex items-center gap-1.5 text-[11px] font-semibold text-text-tertiary">
                <span className="rounded-md bg-muted px-1.5 py-0.5">PDF</span>
                <span className="rounded-md bg-muted px-1.5 py-0.5">DOCX</span>
                <span>up to {MAX_MB} MB</span>
              </span>
            </div>
          )}
          <input ref={input} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => (void send(e.target.files?.[0]), (e.target.value = ""))} />

          {error && !ACCOUNT_NEEDED.test(error) && (
            <Problem message={error} className="mt-4" onRetry={file && !busy && retryable(error) ? () => void send(file) : undefined} />
          )}

          <p className="mt-4 text-center text-sm text-text-secondary [&_a]:underline">
            By uploading, you agree to our <a href={TERMS}>Terms</a> and <a href={PRIVACY}>Privacy policy</a>.
          </p>
          <p className="mt-1.5 text-center text-sm text-text-tertiary">Scanned images can&apos;t be read: use the Word file or a PDF exported from it.</p>
          <ul className="mt-5 grid grid-cols-1 gap-2.5 border-t border-divider pt-5 sm:grid-cols-3">
            {(
              [
                [ShieldCheck, "Only used to find your jobs"],
                [Lock, "Never sent to employers"],
                [Clock, "Results in about a minute"],
              ] as const
            ).map(([Icon, t]) => (
              <li key={t} className="flex items-center gap-2 text-sm font-medium text-text-secondary sm:flex-col sm:text-center">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
                  <Icon className="size-3.5" />
                </span>
                {t}
              </li>
            ))}
          </ul>
        </div>
        <HowItWorks />

        <p className="mt-6 text-center text-sm text-text-secondary">
          {onBack ? (
            <button type="button" onClick={onBack} className="font-semibold text-primary hover:underline">
              Back to your search
            </button>
          ) : (
            <>
              Already have an account?{" "}
              <Link href={onApp("/login")} className="font-semibold text-primary hover:underline">
                Log in
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  )
}

// ---------- 2. Check what Plato read ----------

// Unsaved edits on the Check step, per tab (sessionStorage): survive a refresh, never outlive the tab.
type Edits = { cv: string; roles: string[]; countries: string[]; work: string[]; level: GuestSearchInput["level"] }
const EDITS_KEY = "plato:guest-search-edits"
function readEdits(cv: string | undefined): Omit<Edits, "cv"> | null {
  try {
    const e = JSON.parse(sessionStorage.getItem(EDITS_KEY) ?? "null") as Edits | null
    return e && e.cv === cv ? e : null
  } catch {
    return null
  }
}
function writeEdits(cv: string | undefined, e: Omit<Edits, "cv"> | null) {
  try {
    if (!e || !cv) sessionStorage.removeItem(EDITS_KEY)
    else sessionStorage.setItem(EDITS_KEY, JSON.stringify({ cv, ...e }))
  } catch {}
}

function Chip({ children, onRemove, label }: { children: ReactNode; onRemove?: () => void; label?: string }) {
  return (
    <span className="inline-flex min-h-12 items-center gap-1 rounded-full bg-primary pr-1 pl-5 text-base font-semibold text-white">
      {children}
      {onRemove ? (
        <button type="button" onClick={onRemove} aria-label={label} className="grid size-10 place-items-center rounded-full transition-colors outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white">
          <X className="size-4" strokeWidth={2.6} />
        </button>
      ) : (
        <span className="w-2.5" />
      )}
    </span>
  )
}

function Field({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="float-left flex w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-xl leading-[1.3] font-semibold tracking-[-.02em]">
        {title}
        {hint && <small className="text-[15px] font-medium tracking-normal text-text-tertiary">{hint}</small>}
      </legend>
      <div className="clear-both pt-3.5">{children}</div>
    </fieldset>
  )
}

// A choice: outlined, then filled blue.
const option = (on: boolean) =>
  cn("min-h-12 cursor-pointer rounded-full border-[1.5px] px-5 text-base font-semibold transition-colors outline-none focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-primary disabled:cursor-not-allowed", on ? "border-primary bg-primary text-white" : "border-input bg-white hover:border-primary")

function ConfirmScreen({ guest, last, onStarted, onNewCv, announce }: { guest: GuestView; last?: GuestSearchInput | null; onStarted: (s: GuestSearch, input: GuestSearchInput) => void; onNewCv: () => void; announce: (m: string) => void }) {
  const fromCv = new Set(guest.draft?.roles ?? [])
  // Searching again starts from the last search; the first search from what Plato read in the CV.
  const draft = last ?? guest.draft
  // Edits not searched yet survive a refresh in this tab (for this CV only).
  const [saved] = useState(() => readEdits(guest.cv?.name))
  const [roles, setRoles] = useState<string[]>(saved?.roles ?? draft?.roles ?? [])
  const [countries, setCountries] = useState<string[]>(saved?.countries ?? draft?.countries ?? [])
  const [work, setWork] = useState<string[]>(saved?.work ?? (draft?.remoteTypes.length ? draft.remoteTypes : [...ALL_WORK]))
  const [level, setLevel] = useState<GuestSearchInput["level"]>(saved ? saved.level : (draft?.level ?? null))
  useEffect(() => writeEdits(guest.cv?.name, { roles, countries, work, level }), [guest.cv?.name, roles, countries, work, level])
  const [text, setText] = useState("")
  const [typing, setTyping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const typed = text.trim()
  const allRoles = typed.length >= 2 && !roles.includes(typed) && roles.length < 2 ? [...roles, typed] : roles
  const p = guest.profile
  const latest = p?.title ? [p.title, p.company].filter(Boolean).join(" at ") : null
  useLeaveGuard(busy, "Your search is starting. Leave anyway?")

  function addRole() {
    if (typed.length < 2 || roles.length >= 2 || roles.includes(typed)) return
    setRoles([...roles, typed])
    setText("")
  }
  async function submit() {
    if (!allRoles.length) return
    const input: GuestSearchInput = { roles: allRoles, countries, remoteTypes: work.length === ALL_WORK.length ? [] : (work as GuestSearchInput["remoteTypes"]), level }
    setBusy(true)
    setError(null)
    try {
      const s = await startGuestSearch(input)
      writeEdits(guest.cv?.name, null)
      announce("Searching Plato's job index for your jobs.")
      onStarted(s, input)
    } catch (e) {
      setError(e instanceof Error ? e.message : "The search could not start. Try again.")
      setBusy(false)
    }
  }

  const levelLabel = LEVELS.find((l) => l.value === level)?.label
  const summary = [allRoles.join(" + ") || null, countries.length ? countries.map(countryName).join(", ") : "Egypt, Saudi Arabia, UAE", work.length === ALL_WORK.length ? "Any work setup" : WORK.filter((w) => work.includes(w.value)).map((w) => w.label).join(", "), level ? `${levelLabel} level` : "Any level"].filter(Boolean)

  return (
    <div className="pb-40 lg:pb-14">
      <Hero title="What are you looking for?" sub="We started this from your resume. Change anything you like." />
      <div className="mx-auto grid max-w-[1080px] grid-cols-1 items-start gap-5 px-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* The search: four short questions, each already answered. */}
        <section aria-label="Your search" className="flex flex-col gap-9 rounded-[28px] bg-white p-6 shadow-(--site-float) sm:p-10">
          <Field title="What job?" hint="Up to 2">
            <div className="flex flex-wrap items-center gap-2">
              {roles.map((r) => (
                <Chip key={r} onRemove={() => setRoles(roles.filter((x) => x !== r))} label={`Remove role ${r}`}>
                  {r}
                  {fromCv.has(r) && <span className="ml-2 text-[13px] font-medium text-white/85 max-sm:hidden">From your resume</span>}
                </Chip>
              ))}
              {roles.length < 2 && (
                <label className="flex h-12 min-w-[200px] flex-1 items-center gap-2 rounded-full border-[1.5px] border-input bg-white px-5 transition-colors focus-within:border-primary hover:border-primary">
                  <Plus className="size-4 text-text-tertiary" />
                  <input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onFocus={() => setTyping(true)}
                    onBlur={() => (setTyping(false), addRole())}
                    onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addRole())}
                    maxLength={80}
                    placeholder={roles.length ? "Add another role" : "e.g. Accountant"}
                    aria-label="Add a role"
                    className="min-w-0 flex-1 bg-transparent text-base font-medium outline-none placeholder:text-text-tertiary"
                  />
                </label>
              )}
            </div>
            {!roles.length && !typed && <p className="mt-2 text-xs text-text-secondary">We couldn&apos;t spot a job title in your resume. Add the role you want.</p>}
          </Field>

          <Field title="Where?" hint="Leave empty for all three">
            <div className="flex flex-wrap gap-2">
              {COUNTRY_OPTIONS.map((c) => {
                const on = countries.includes(c.value)
                return (
                  <button key={c.value} type="button" aria-pressed={on} onClick={() => setCountries(on ? countries.filter((x) => x !== c.value) : [...countries, c.value])} className={option(on)}>
                    {c.label}
                  </button>
                )
              })}
            </div>
          </Field>

          <Field title="Work setup" hint="Pick any you’d take">
            <div className="flex flex-wrap gap-2">
              {WORK.map((w) => {
                const on = work.includes(w.value)
                return (
                  <button
                    key={w.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setWork(on ? work.filter((x) => x !== w.value) : [...work, w.value])}
                    disabled={on && work.length === 1}
                    className={option(on)}
                  >
                    {w.label}
                  </button>
                )
              })}
            </div>
          </Field>

          <Field title="Level">
            <div role="radiogroup" aria-label="Level" className="flex flex-wrap gap-2">
              {LEVELS.map((l) => (
                <button key={l.label} type="button" role="radio" aria-checked={level === l.value} onClick={() => setLevel(l.value)} className={option(level === l.value)}>
                  {l.label}
                </button>
              ))}
            </div>
          </Field>
        </section>

        {/* What Plato read, the search in one line, and the one action. Sticky beside the form on desktop. */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-6">
          <section aria-label="Your resume" className="rounded-[28px] bg-white p-6 shadow-(--site-float)">
            <p className="text-lg font-semibold tracking-[-.02em]">From your resume</p>
            <div className="mt-3 flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                <FileText className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-sm">{guest.cv?.name ?? "Your resume"}</b>
                {latest && <span className="block truncate text-xs text-text-secondary">{latest}</span>}
                {p?.location && <span className="block truncate text-xs text-text-tertiary">{p.location}</span>}
              </span>
            </div>
            {p && p.skills.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {p.skills.map((sk) => (
                  <span key={sk} className="rounded-full bg-primary-soft px-3 py-1 text-[13px] font-medium">
                    {sk}
                  </span>
                ))}
              </div>
            )}
            <button type="button" onClick={onNewCv} className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline">
              <RefreshCw className="size-3.5" />
              Use a different resume
            </button>
          </section>

          <section aria-label="Search summary" className="rounded-[28px] bg-white p-6 shadow-(--site-float)">
            <p className="text-lg font-semibold tracking-[-.02em]">Plato will search</p>
            <ul className="mt-3 flex flex-col gap-2 text-base font-medium">
              {summary.map((x) => (
                <li key={x} className="flex items-start gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span className="min-w-0">{x}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-text-tertiary">Open jobs in Plato&apos;s job index, ranked against your resume.</p>
            {error && <Problem message={error} className="mt-4" />}
            {/* The one action: here on desktop, a sticky bar on phones (hidden while typing). */}
            <div className={cn("fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur lg:static lg:mt-5 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none", typing && "max-lg:hidden")}>
              <Button onClick={() => void submit()} disabled={busy || !allRoles.length} className="h-14 w-full gap-2.5 rounded-full text-[17px]">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
                Find my jobs
              </Button>
              {!allRoles.length && <p className="mt-1.5 text-center text-xs text-text-secondary">Add the role you want to search.</p>}
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}

// ---------- 3. Searching ----------

type StepState = "done" | "active" | "pending"

function StepRow({ state, children, detail }: { state: StepState; children: ReactNode; detail?: ReactNode }) {
  return (
    <li className={cn("flex items-center gap-3 text-base transition-colors duration-500", state === "pending" ? "text-text-tertiary" : "text-foreground")}>
      <span className={cn("relative grid size-7 shrink-0 place-items-center rounded-full transition-colors duration-500", state === "done" ? "bg-primary text-primary-foreground" : state === "active" ? "bg-primary-soft text-primary" : "bg-muted")}>
        {state === "done" ? (
          <Check className="size-3.5" strokeWidth={3} />
        ) : state === "active" ? (
          <>
            {/* A smooth arc on a faint track, not Loader2's dashes (they read as a "C" at this size). */}
            <span className="absolute inset-0 animate-ping rounded-full bg-primary/15 [animation-duration:1.6s]" aria-hidden />
            <span className="size-4 animate-spin rounded-full border-2 border-primary/20 border-t-primary [animation-duration:0.8s]" aria-hidden />
          </>
        ) : null}
      </span>
      <span className="min-w-0 flex-1">{children}</span>
      {detail && <span className="shrink-0 text-xs font-medium text-text-secondary tabular-nums">{detail}</span>}
    </li>
  )
}

// Every row is a real server event (GuestSearch.progress): the job titles were planned before the search started,
// then the index read (found), the filter (kept of found), the ranking. Nothing ticks on a timer.
function SearchingScreen({ search }: { search: GuestSearch }) {
  const [secs, setSecs] = useState(0)
  // The search runs on the server, so leaving loses nothing, but ask first: most people want to see the result.
  useLeaveGuard(true, "Your search is still running. It keeps going if you leave, and you can come back to it on this device. Leave anyway?")
  useEffect(() => {
    const t = setInterval(() => setSecs((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [])
  const pg = search.progress
  const phase = pg?.phase ?? "searching"
  const found = pg?.found ?? 0
  const order = ["searching", "filtering", "ranking"]
  const at = (p: string): StepState => (order.indexOf(phase) > order.indexOf(p) ? "done" : phase === p ? "active" : "pending")
  const pct = phase === "searching" ? 30 : phase === "filtering" ? 70 : 90
  const where = search.countries.length ? `in ${search.countries.map(countryName).join(" and ")}` : "in Egypt, Saudi Arabia and UAE"

  return (
    <div className="pb-12">
      <Hero title="Finding your jobs" sub={secs < 90 ? "Looking through every open job. Usually under a minute." : "Taking a bit longer than usual. Still searching."}>
        <Dots className="mt-8" />
      </Hero>
      <div className="mx-auto max-w-[720px] px-4">
      <section className="rounded-[28px] bg-white p-6 shadow-(--site-float) sm:p-10">
        <div className="flex items-end justify-between gap-3">
          <p aria-live="polite" className="text-sm text-text-secondary">
            {found > 0 ? (
              <>
                <b className="text-[40px] leading-none font-semibold tracking-[-.045em] text-foreground tabular-nums">{found.toLocaleString("en-US")}</b> &nbsp;jobs found so far
              </>
            ) : (
              "Starting the search…"
            )}
          </p>
          <span className="text-xs text-text-tertiary tabular-nums" aria-hidden>
            {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
          </span>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Search progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
          <div className="h-full rounded-full bg-[linear-gradient(90deg,var(--primary),var(--azure))] transition-[width] duration-700 ease-out" style={{ width: `${pct}%` }} />
        </div>

        <ul className="mt-6 flex flex-col gap-3.5">
          <StepRow state="done">Planning the job titles your resume fits</StepRow>
          <StepRow state={at("searching")} detail={pg?.found !== undefined ? jobsWord(pg.found) : undefined}>
            Searching Plato&apos;s job index: <b className="font-medium">{search.roles.join(" + ")}</b> {where}
          </StepRow>
          <StepRow state={at("filtering")} detail={pg?.kept !== undefined && pg.found !== undefined ? `kept ${pg.kept} of ${pg.found}` : undefined}>
            Leaving out off-target jobs
          </StepRow>
          <StepRow state={at("ranking")}>Putting the best matches first</StepRow>
        </ul>
      </section>

      <p className="mt-6 text-center text-sm text-text-secondary">
        <Link href={onApp("/signup")} className="font-semibold text-primary hover:underline">
          Create your free account while you wait.
        </Link>{" "}
        Your results will be there.
      </p>
      </div>
    </div>
  )
}

// Three dots hopping: Plato is on it.
function Dots({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("flex justify-center gap-3", className)}>
      {["", "[animation-delay:.14s]", "[animation-delay:.28s]"].map((delay) => (
        <i key={delay} className={cn("size-4 animate-hop rounded-full bg-primary motion-reduce:animate-none", delay)} />
      ))}
    </span>
  )
}

// ---------- 4. Results ----------

const WORK_LABEL: Record<GuestJob["remote_type"], string | null> = { REMOTE: "Remote", HYBRID: "Hybrid", ONSITE: "On-site", UNKNOWN: null }
// The index writes employment as a code ("FULL_TIME"); "OTHER" says nothing, so it is not shown.
const JOB_TYPE_LABEL: Record<string, string | null> = { FULL_TIME: "Full-time", PART_TIME: "Part-time", CONTRACTOR: "Contract", INTERN: "Internship", TEMPORARY: "Temporary", VOLUNTEER: "Volunteer", PER_DIEM: "Per diem", OTHER: null }
const jobType = (t: string | null | undefined) => (t ? (t in JOB_TYPE_LABEL ? JOB_TYPE_LABEL[t] : t) : null)
// "Cairo, Cairo, Egypt" -> "Cairo, Egypt"
const place = (loc: string | null) => (loc ? [...new Set(loc.split(",").map((x) => x.trim()).filter(Boolean))].join(", ") : null)

function salary(j: GuestJob) {
  if (!j.salary_min && !j.salary_max) return null
  const f = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
  const range = j.salary_min && j.salary_max ? `${f(j.salary_min)}–${f(j.salary_max)}` : f((j.salary_min ?? j.salary_max)!)
  return `${j.salary_currency ?? ""} ${range}`.trim()
}

function Facts({ job }: { job: Pick<GuestJob, "location" | "remote_type" | "posted_at"> & Partial<Pick<GuestJob, "job_type">> }) {
  return (
    <span className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-text-secondary">
      {place(job.location) && (
        <span className="flex items-center gap-1">
          <MapPin className="size-3.5" />
          {place(job.location)}
        </span>
      )}
      {WORK_LABEL[job.remote_type] && <span className="rounded-full bg-primary-soft px-2.5 py-0.5 font-medium text-foreground">{WORK_LABEL[job.remote_type]}</span>}
      {jobType(job.job_type) && (
        <span className="flex items-center gap-1">
          <Briefcase className="size-3.5" />
          {jobType(job.job_type)}
        </span>
      )}
    </span>
  )
}

// An open job: the whole card picks it (a real checkbox underneath, for keyboards and screen readers).
function JobCard({ job, picked, onPick }: { job: GuestJob; picked: boolean; onPick: () => void }) {
  const pay = salary(job)
  return (
    <label className={cn("group relative flex cursor-pointer gap-4 rounded-[22px] border-2 bg-white p-5 shadow-(--site-lift) transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-primary/20 sm:p-6", picked ? "border-primary bg-primary-tint" : "border-transparent hover:border-primary-line")}>
      <input type="checkbox" checked={picked} onChange={onPick} aria-label={`Pick ${job.title} at ${job.company}`} className="sr-only" />
      <CompanyAvatar name={job.company} logo={job.company_logo} domain={job.company_domain} size={48} className="rounded-xl" />
      <span className="min-w-0 flex-1">
        <span className="block text-lg leading-[1.35] font-semibold tracking-[-.01em] text-foreground">{job.title}</span>
        <span className="mt-0.5 block text-base text-text-secondary">{job.company}</span>
        <Facts job={job} />
        {pay && <span className="mt-2 inline-block rounded-lg bg-primary-tint px-2 py-0.5 text-xs font-semibold text-primary">{pay}</span>}
      </span>
      <span className={cn("flex h-10 shrink-0 items-center gap-1.5 self-start rounded-full border-[1.5px] px-4 text-sm font-semibold transition-colors", picked ? "border-primary bg-primary text-primary-foreground" : "border-input text-foreground group-hover:border-primary group-hover:text-primary")}>
        <span className={cn("grid size-4 place-items-center rounded-full border", picked ? "border-white bg-white text-primary" : "border-current")}>{picked && <Check className="size-3" strokeWidth={3} />}</span>
        {picked ? "Picked" : "Pick"}
      </span>
    </label>
  )
}

// A locked job: real title and company to read, nothing to pick or open. Each one further down is more blurred.
function PreviewCard({ job, index }: { job: GuestPreviewJob; index: number }) {
  return (
    <div className="flex gap-4 rounded-[22px] bg-white p-5 select-none" style={{ filter: index ? `blur(${Math.min(index * 0.9, 6)}px)` : undefined, opacity: Math.max(1 - index * 0.08, 0.35) }}>
      <CompanyAvatar name={job.company} logo={job.company_logo} domain={job.company_domain} size={44} className="rounded-xl" />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-foreground">{job.title}</span>
        <span className="mt-0.5 block text-base text-text-secondary">{job.company}</span>
        <Facts job={job} />
      </span>
      <Lock className="size-4 shrink-0 text-text-tertiary" />
    </div>
  )
}

function ResultsScreen({ search, picked: initial, onEdit, onNewCv }: { search: GuestSearch; picked: string[]; onEdit: () => void; onNewCv: () => void }) {
  const router = useRouter()
  const gate = useRef<HTMLElement>(null)
  const [picked, setPicked] = useState(initial)
  const [going, setGoing] = useState(false)
  const [gateSeen, setGateSeen] = useState(false)
  const locked = search.locked
  const preview = (search.preview ?? []).slice(0, 8)
  const where = search.countries.length ? `in ${search.countries.map(countryName).join(" and ")}` : "in Egypt, Saudi Arabia and UAE"

  // The sticky "See all" bar hides while the gate is on screen.
  useEffect(() => {
    if (!gate.current) return
    const io = new IntersectionObserver(([e]) => setGateSeen(e.isIntersecting), { threshold: 0.2 })
    io.observe(gate.current)
    return () => io.disconnect()
  }, [locked])

  // Picks are kept on this device's guest, so signup or login carries them over.
  async function go(to: "/signup" | "/login") {
    setGoing(true)
    await pickGuestJobs(picked).catch(() => undefined)
    router.push(onApp(to))
  }
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  // Each pick is kept on this device's guest right away, so a refresh (or coming back) shows it picked.
  const firstPicks = useRef(true)
  useEffect(() => {
    if (firstPicks.current) return void (firstPicks.current = false)
    void pickGuestJobs(picked).catch(() => undefined)
  }, [picked])

  return (
    <div className="pb-32 sm:pb-12">
      <Hero
        title={
          <>
            We found <span className="text-primary tabular-nums">{jobsWord(search.total)}</span> for you
          </>
        }
        sub={`${search.roles.join(" and ")} ${where}. ${search.open.length > 1 ? "Here are your two best matches." : "Here is your best match."}`}
      >
        <Companies search={search} />
      </Hero>
      <div className="mx-auto max-w-[760px] px-4">
      <div className="flex items-center justify-between gap-3 px-2">
        <h2 className="text-xl font-semibold tracking-[-.02em]">Your best matches</h2>
        <span className="text-[15px] text-text-tertiary">{picked.length ? `${picked.length} picked` : "Pick the ones you like"}</span>
      </div>
      <div className="mt-3 flex flex-col gap-3">
        {search.open.map((j) => (
          <JobCard key={j.id} job={j} picked={picked.includes(j.id)} onPick={() => toggle(j.id)} />
        ))}
      </div>

      {locked > 0 ? (
        <>
          <div className="mt-8 flex items-center gap-1.5 px-1 text-sm font-semibold">
            <Lock className="size-3.5 text-text-tertiary" />
            {jobsWord(locked)} more, best match first
          </div>
          {/* Read-only and fading: real jobs to see, not to pick. Screen readers get the count above instead. */}
          <div aria-hidden className="relative mt-3">
            <div className="flex flex-col gap-3 [mask-image:linear-gradient(to_bottom,black_45%,transparent)]">
              {preview.length ? preview.map((j, i) => <PreviewCard key={i} job={j} index={i} />) : Array.from({ length: Math.min(locked, 3) }, (_, i) => <PreviewCard key={i} index={i + 2} job={{ title: "Job title", company: "Company", location: null, remote_type: "UNKNOWN", posted_at: null }} />)}
            </div>
          </div>

          {/* The gate rises over the end of the fade: inline, never a modal; the open jobs stay usable either way. */}
          <section ref={gate} aria-labelledby="gate-title" tabIndex={-1} className="relative z-10 -mt-40 rounded-[28px] bg-white px-6 py-9 text-center shadow-[0_24px_60px_-24px_#0a467880] outline-none focus-visible:ring-4 focus-visible:ring-primary/20 sm:px-10">
            <h2 id="gate-title" className="text-[28px] leading-[1.2] font-bold tracking-[-.035em] text-balance">
              See all {jobsWord(search.total)}{search.index_total ? ` from ${roughly(search.index_total)} open jobs` : ""} and apply
            </h2>
            <p className="mx-auto mt-3 max-w-[520px] text-base text-balance text-text-secondary">
              Create your free account to open the other {locked.toLocaleString("en-US")}. Your resume, search and {picked.length ? `${picked.length} picked job${picked.length === 1 ? "" : "s"}` : "picked jobs"} move to your account, so there&apos;s nothing to upload again.
            </p>
            <p className="mt-3 text-[15px] text-text-tertiary">
              No card needed. Plato applies from your own Chrome browser, with its extension.
            </p>
            <div className="mt-6 flex flex-col items-center gap-2">
              <Button onClick={() => void go("/signup")} disabled={going} className="h-14 gap-2 rounded-full px-8 text-[17px] max-sm:w-full">
                {going && <Loader2 className="size-4 animate-spin" />}
                Create free account
              </Button>
              <Button variant="ghost" onClick={() => void go("/login")} disabled={going}>
                Already have an account? Log in
              </Button>
            </div>
          </section>
        </>
      ) : (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[22px] bg-white px-6 py-5">
          <p className="text-sm text-text-secondary">Create a free account to save {search.total === 1 ? "it" : "these"} and apply.</p>
          <Button onClick={() => void go("/signup")} disabled={going} className="rounded-full">
            Create free account
          </Button>
        </div>
      )}

      <p className="mt-8 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
        <button type="button" onClick={onEdit} className="font-semibold text-primary hover:underline">
          Search again with different settings
        </button>
        <button type="button" onClick={onNewCv} className="font-semibold text-primary hover:underline">
          Use a different resume
        </button>
      </p>

      {locked > 0 && !gateSeen && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
          <Button onClick={() => (gate.current?.scrollIntoView({ behavior: "smooth", block: "center" }), gate.current?.focus({ preventScroll: true }))} className="h-14 w-full rounded-full text-[17px]">
            See all {jobsWord(search.total)}
          </Button>
        </div>
      )}
      </div>
    </div>
  )
}

// The employers behind the results: real logos, then how many more.
function Companies({ search }: { search: GuestSearch }) {
  const seen = new Set<string>()
  const firms = [...search.open, ...(search.preview ?? [])].filter((j) => !seen.has(j.company) && !!seen.add(j.company))
  const shown = firms.slice(0, 6)
  if (!shown.length) return null
  return (
    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
      <span className="flex -space-x-2.5">
        {shown.map((j) => (
          <span key={j.company} title={j.company} className="rounded-xl ring-3 ring-[#edf8ff]">
            <CompanyAvatar name={j.company} logo={j.company_logo} domain={j.company_domain} size={36} className="rounded-xl" />
          </span>
        ))}
      </span>
      <span className="text-[15px] text-text-secondary">
        {shown
          .slice(0, 2)
          .map((j) => j.company)
          .join(", ")}
        {firms.length > 2 ? ` and ${firms.length - 2} more companies` : ""}
      </span>
    </div>
  )
}

// ---------- States ----------

function StateCard({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="pb-16">
      <Hero title={title}>
        <span className="mx-auto mt-6 grid size-[68px] place-items-center rounded-full bg-sky text-white">
          <Icon className="size-8" />
        </span>
      </Hero>
      <div className="mx-auto max-w-[620px] px-4">
        <div className="rounded-[28px] bg-white p-6 text-center shadow-(--site-float) sm:p-10">{children}</div>
      </div>
    </div>
  )
}

const LEVEL_NEXT: Record<string, GuestSearchInput["level"]> = { entry: "mid", mid: "senior", senior: "mid" }

function ZeroResults({ search, base, rerun, onEdit, error }: { search: GuestSearch; base: GuestSearchInput; rerun: (p: Partial<GuestSearchInput>) => void; onEdit: () => void; error: string | null }) {
  const where = search.countries.length ? `in ${search.countries.map(countryName).join(" and ")}` : "in Egypt, Saudi Arabia and UAE"
  const widen: { label: string; patch: Partial<GuestSearchInput> }[] = [
    ...(search.countries.length ? [{ label: "Search all three countries", patch: { countries: [] } }] : []),
    ...(base.remoteTypes.length ? [{ label: "Any work setup", patch: { remoteTypes: [] } }] : []),
    ...(base.level ? [{ label: `Try ${LEVEL_NEXT[base.level]} level`, patch: { level: LEVEL_NEXT[base.level] } }] : []),
  ]
  return (
    <StateCard icon={SearchX} title="No matching jobs yet">
      <p className="text-lg text-balance text-text-secondary">
        No open jobs in Plato&apos;s job index matched {search.roles.join(" or ")} {where}. Widen the search and try again:
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {widen.map((w) => (
          <Button key={w.label} variant="outline" onClick={() => rerun(w.patch)} className="rounded-full">
            {w.label}
          </Button>
        ))}
        <Button variant="outline" onClick={onEdit} className="gap-1.5 rounded-full">
          <Plus className="size-3.5" />
          Add another role
        </Button>
      </div>
      {error && <Problem message={error} className="mt-5" />}
    </StateCard>
  )
}

// ---------- Loading ----------

// While the device's guest loads: the shape of the step in the address, not a spinner, so nothing jumps when it lands.
const HeroBar = ({ className }: { className: string }) => <span className={cn("mx-auto block animate-pulse rounded-full bg-primary/12", className)} />
const CARD_SHADOW = "rounded-[28px] bg-white p-6 shadow-(--site-float) sm:p-10"

function StepSkeleton({ slug }: { slug: Slug }) {
  const upload = slug === "upload"
  return (
    <div role="status" aria-label="Loading" className={upload ? "pb-10" : "pb-12"}>
      <span className="sr-only">Loading…</span>
      {upload ? <UploadHero /> : (
      <section aria-hidden className="px-4 pt-[150px] pb-10">
        <HeroBar className="h-8 w-[min(560px,85%)] sm:h-10" />
        <HeroBar className="mt-5 h-4 w-[min(480px,80%)]" />
        {slug === "searching" && <Dots className="mt-8" />}
        {slug === "jobs" && (
          <span className="mt-6 flex justify-center gap-2">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="size-9 animate-pulse rounded-xl bg-primary/12" />
            ))}
          </span>
        )}
      </section>
      )}

      {upload && (
        <div className="relative z-10 mx-auto -mt-[250px] max-sm:-mt-[120px] max-w-[720px] px-4">
          <div aria-hidden className="rounded-[28px] bg-white p-5 shadow-(--site-float) sm:p-8">
            <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-10">
              <Skeleton className="size-14 rounded-2xl" />
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-4 w-56" />
              <Skeleton className="mt-2 h-11 w-48 rounded-full" />
              <Skeleton className="h-4 w-32" />
            </div>
            <div className="mt-6 grid grid-cols-3 gap-3 border-t pt-5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex flex-col items-center gap-2">
                  <Skeleton className="size-6 rounded-full" />
                  <Skeleton className="h-3 w-24 max-w-full" />
                </div>
              ))}
            </div>
          </div>
          <HowItWorks />
        </div>
      )}

      {slug === "check" && (
        <div aria-hidden className="mx-auto grid max-w-[1080px] grid-cols-1 items-start gap-5 px-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className={cn(CARD_SHADOW, "flex flex-col gap-7")}>
            {[3, 4, 3, 3].map((chips, i) => (
              <div key={i} className="flex flex-col gap-3">
                <span className="flex items-center gap-2.5">
                  <Skeleton className="size-8 rounded-lg" />
                  <Skeleton className="h-4 w-40" />
                </span>
                <Skeleton className="h-3 w-56 max-w-full" />
                <span className="flex flex-wrap gap-2">
                  {Array.from({ length: chips }, (_, j) => (
                    <Skeleton key={j} className="h-9 w-24 rounded-full" />
                  ))}
                </span>
              </div>
            ))}
          </div>
          <div className={cn(CARD_SHADOW, "flex flex-col gap-3")}>
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-4 w-3/5" />
            <Skeleton className="mt-3 h-11 w-full rounded-full" />
          </div>
        </div>
      )}

      {slug === "searching" && (
        <div aria-hidden className="mx-auto max-w-[720px] px-4">
          <div className={CARD_SHADOW}>
            <Skeleton className="h-7 w-40" />
            <Skeleton className="mt-4 h-2 w-full rounded-full" />
            <div className="mt-6 flex flex-col gap-4">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className="flex items-center gap-3">
                  <Skeleton className="size-6 shrink-0 rounded-full" />
                  <Skeleton className={cn("h-4", ["w-56", "w-64", "w-48", "w-52"][i])} />
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {slug === "jobs" && (
        <div aria-hidden className="mx-auto max-w-[760px] px-4">
          <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 shadow-card">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
          <div className="mt-3 flex flex-col gap-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-start gap-4 rounded-2xl border bg-card p-5 shadow-card">
                <Skeleton className="size-11 shrink-0 rounded-xl" />
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-3/5" />
                  <Skeleton className="h-3 w-2/5" />
                  <span className="mt-1 flex gap-2">
                    <Skeleton className="h-6 w-20 rounded-full" />
                    <Skeleton className="h-6 w-16 rounded-full" />
                    <Skeleton className="h-6 w-24 rounded-full" />
                  </span>
                </span>
                <Skeleton className="size-5 shrink-0 rounded" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const SLUGS: Slug[] = ["upload", "check", "searching", "jobs"]
// What a search was run with, as the form sends it (older searches without the settings: any work setup, any level).
const settingsOf = (s: GuestSearch): GuestSearchInput => ({ roles: s.roles, countries: s.countries, remoteTypes: s.remoteTypes ?? [], level: s.level ?? null })
const slugStep = (s: Slug): Step => (s === "upload" ? 0 : s === "check" ? 1 : 2)

// ---------- The page ----------

// The step is in the address (/search?step=upload|check|searching|jobs): shareable within the device, Back works
// between steps, and a refresh lands on it. What each step shows comes from the server (the device's guest), so a
// step that isn't possible yet (jobs before a search) is corrected to the one that is.
type Slug = "upload" | "check" | "searching" | "jobs"

function SearchPageContent() {
  const router = useRouter()
  const params = useSearchParams()
  const asked = params.get("step") as Slug | null
  const go = useCallback((to: Slug, how: "push" | "replace" = "push") => router[how](`/search?step=${to}`, { scroll: false }), [router])
  const [guest, setGuest] = useState<GuestView | null | undefined>(undefined) // undefined: still loading
  const [search, setSearch] = useState<GuestSearch | null>(null)
  const [base, setBase] = useState<GuestSearchInput | null>(null) // the settings of the latest search
  const newCv = asked === "upload" && !!guest?.cv
  const editing = asked === "check" && !!search
  const [fails, setFails] = useState(0)
  const [retryError, setRetryError] = useState<string | null>(null)
  const [message, setMessage] = useState("")

  // This device's guest, if any: a refresh (or coming back later) lands where the visitor was.
  useEffect(() => {
    getGuest()
      .then((g) => {
        setGuest(g)
        setSearch(g?.search ?? null)
        // The latest search's own settings (a refresh retries or widens that search), else the CV's suggestion.
        const last = g?.search ? settingsOf(g.search) : (g?.draft ?? null)
        if (last) setBase(last)
      })
      .catch(() => setGuest(null))
  }, [])

  // A running search: poll until it is done, and say so when it is.
  const runningId = search?.status === "RUNNING" ? search.id : null
  useEffect(() => {
    if (!runningId) return
    const t = setInterval(() => {
      getGuestSearch(runningId)
        .then((s) => {
          if (s.status === "RUNNING") return
          setSearch(s)
          if (s.status === "FAILED") setFails((n) => n + 1)
          else {
            setMessage("Your jobs are ready.")
            if (document.hidden) document.title = "Your jobs are ready · Plato Job Seeker"
          }
        })
        .catch(() => undefined)
    }, 2500)
    return () => clearInterval(t)
  }, [runningId])
  useEffect(() => {
    const back = () => {
      if (!document.hidden && document.title.startsWith("Your jobs are ready")) document.title = "Plato Job Seeker"
    }
    document.addEventListener("visibilitychange", back)
    return () => document.removeEventListener("visibilitychange", back)
  }, [])

  const started = (s: GuestSearch, input: GuestSearchInput) => {
    setSearch(s)
    setBase(input)
    setRetryError(null)
    go("searching")
  }
  async function rerun(patch: Partial<GuestSearchInput> = {}) {
    if (!search) return
    const input = { ...(base ?? settingsOf(search)), roles: search.roles, countries: search.countries, ...patch }
    setRetryError(null)
    try {
      started(await startGuestSearch(input), input)
      setMessage("Searching Plato's job index for your jobs.")
    } catch (e) {
      setRetryError(e instanceof Error ? e.message : "The search could not start. Try again.")
    }
  }
  const onUploaded = (g: GuestView) => {
    setGuest(g)
    setSearch(null)
    if (g.draft) setBase(g.draft)
    go("check")
  }
  const resultsStep: Slug = search?.status === "RUNNING" ? "searching" : "jobs"

  let step: Step | null = null
  let body: ReactNode
  if (guest === undefined) {
    const loading: Slug = asked && SLUGS.includes(asked) ? asked : "upload"
    step = slugStep(loading)
    body = <StepSkeleton slug={loading} />
  } else if (!guest?.cv || newCv) {
    step = 0
    body = <UploadScreen onUploaded={onUploaded} onBack={guest?.cv ? () => go(search ? resultsStep : "check") : undefined} announce={setMessage} />
  } else if (!search || editing) {
    step = 1
    body = <ConfirmScreen key={guest.cv.name} guest={guest} last={editing && search ? (base ?? settingsOf(search)) : null} onStarted={started} onNewCv={() => go("upload")} announce={setMessage} />
  } else if (search.status === "RUNNING") {
    step = 2
    body = <SearchingScreen search={search} />
  } else if (search.status === "FAILED") {
    step = 2
    body = (
      <StateCard icon={WifiOff} title="Something went wrong while searching">
        <p className="text-lg text-text-secondary">Your resume and settings are saved.{fails > 1 ? " Come back later; we'll keep your search on this device." : ""}</p>
        <Button onClick={() => void rerun()} className="mt-6 gap-1.5 rounded-full">
          <RefreshCw className="size-3.5" />
          Try again
        </Button>
        {retryError && <Problem message={retryError} className="mt-5" />}
      </StateCard>
    )
  } else if (!search.total) {
    step = 2
    body = <ZeroResults search={search} base={base ?? settingsOf(search)} rerun={(p) => void rerun(p)} onEdit={() => go("check")} error={retryError} />
  } else {
    step = 2
    body = <ResultsScreen search={search} picked={guest.picked ?? []} onEdit={() => go("check")} onNewCv={() => go("upload")} />
  }

  // Keep the address on the step actually shown (a step not possible yet is corrected, without a history entry).
  const shown: Slug | null = guest === undefined ? null : step === 0 ? "upload" : step === 1 ? "check" : resultsStep
  useEffect(() => {
    if (shown && asked !== shown) go(shown, "replace")
  }, [shown, asked, go])

  // Focus the new screen's title on every screen change after the first.
  const screen = `${step}-${search?.status ?? ""}-${editing}-${newCv}`
  const first = useRef(true)
  useEffect(() => {
    if (guest === undefined) return
    if (first.current) {
      first.current = false
      return
    }
    document.querySelector<HTMLElement>("[data-step-title]")?.focus()
  }, [screen, guest])

  return (
    <Shell step={step}>
      {/* One polite live region for milestones (file accepted, CV read, searching, results ready). */}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {message}
      </p>
      {body}
    </Shell>
  )
}

export default function PublicSearchPage() {
  return (
    <Suspense
      fallback={
        <Shell step={0}>
          <StepSkeleton slug="upload" />
        </Shell>
      }
    >
      <SearchPageContent />
    </Suspense>
  )
}
