"use client"

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, Bell, Check, Coins, Download, Loader2, Puzzle, ShieldCheck, Trash2, UserRound, type LucideIcon } from "lucide-react"
import { cn } from "cn"
import { PAGE, PageHeader } from "@/components/page-header"
import { CARD, SectionHeader, StatusPill } from "@/components/plato-ui"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { changeEmail, changePassword, deleteAccount, exportUrl, getMe, logout, logoutEverywhere, removePhoto, reportUserChanged, updateMe, uploadPhoto, type AuthUser } from "@/lib/auth/api"
import { UserAvatar } from "@/components/user-avatar"
import { FormSelect } from "@/app/onboarding/steps/preferences"
import { formatTokens, getTokens, type TokenAccount } from "@/lib/credits/api"
import { getExtensionProgress, listDevices, type ExtensionDevice } from "@/lib/extension/api"
import { fullNameSchema, passwordSchema, phoneSchema } from "@/lib/auth/schema"

const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.")
const firstIssue = (r: { success: boolean; error?: { issues: { message: string }[] } }) => (r.success ? null : (r.error?.issues[0]?.message ?? "Check this field"))

// Owner's layout (2 Dec): Account on top, then Plan and tokens beside Plato Apply in Chrome, then the rest.
function Section({ icon, title, hint, children, className }: { icon: LucideIcon; title: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn(CARD, "flex flex-col gap-4 p-5 sm:p-6", className)}>
      <div className="flex flex-col gap-1">
        <SectionHeader title={title} icon={icon} accent="cobalt" />
        {hint && <p className="text-sm text-text-secondary">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Note({ tone, children }: { tone: "ok" | "error"; children: ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cn("flex items-start gap-1.5 text-sm", tone === "error" ? "text-destructive" : "text-success")}>
      {tone === "ok" && <Check className="mt-0.5 size-4 shrink-0" />}
      {children}
    </p>
  )
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })
// "3 months ago", "today": how long since a date, in the largest whole unit.
const ago = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5)
  if (days < 1) return "today"
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" })
  return days < 30 ? rtf.format(-days, "day") : days < 365 ? rtf.format(-Math.floor(days / 30), "month") : rtf.format(-Math.floor(days / 365), "year")
}
const PHOTO_MAX = 5 * 1024 * 1024

export default function SettingsPage() {
  const [user, setUser] = useState<AuthUser | null>(null)
  useEffect(() => {
    getMe().then(setUser).catch(() => undefined)
  }, [])

  return (
    <div className={PAGE}>
      <PageHeader section="Account" title="Settings" description="Your account, plan and Chrome connection." />
      <div className="flex flex-col gap-5">
        <Section icon={UserRound} title="Account">
          {user ? <AccountForm user={user} onSaved={(u) => (setUser(u), reportUserChanged(u))} /> : <FormSkeleton />}
        </Section>
        <div className="grid gap-5 lg:grid-cols-2">
          <Section icon={Coins} title="Plan and tokens">
            <PlanCard />
          </Section>
          <Section icon={Puzzle} title="Plato Apply in Chrome">
            <ChromeCard />
          </Section>
          <Section icon={Bell} title="Notifications" hint="Job alerts arrive together in one digest, on the rhythm you choose.">
            <div className="flex flex-col divide-y divide-divider">
              <LinkRow href="/following" title="Alert settings" body="On Following, press Alert settings: how often, and in Plato or by email." />
              <LinkRow href="/notifications" title="All notifications" body="Searches, applications and digests, newest first." />
            </div>
          </Section>
          <Section icon={ShieldCheck} title="Privacy" hint="Your data is yours: take a copy, or delete it all.">
            <PrivacyActions />
          </Section>
        </div>
      </div>
    </div>
  )
}

function LinkRow({ href, title, body }: { href: string; title: string; body: string }) {
  return (
    <Link href={href} className="group -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-muted/60">
      <span className="flex min-w-0 flex-col">
        <span className="font-medium text-foreground">{title}</span>
        <span className="text-sm text-text-secondary">{body}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-text-tertiary transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
    </Link>
  )
}

function FormSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-32" />
    </div>
  )
}

// A label and its action on one line, divided from the rows above (password, email, Chrome).
function Row({ title, body, children }: { title: string; body?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-4">
      <span className="flex min-w-0 flex-col">
        <span className="font-semibold text-foreground">{title}</span>
        {body && <span className="text-sm text-text-secondary">{body}</span>}
      </span>
      {children}
    </div>
  )
}

function AccountForm({ user, onSaved }: { user: AuthUser; onSaved: (u: AuthUser) => void }) {
  const [name, setName] = useState(user.full_name)
  const [phone, setPhone] = useState(user.phone)
  const [errors, setErrors] = useState<{ name?: string | null; phone?: string | null }>({})
  const [state, setState] = useState<{ busy?: boolean; ok?: string; error?: string }>({})
  const [emailOpen, setEmailOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [out, setOut] = useState<{ busy?: boolean; error?: string }>({})
  const photoInput = useRef<HTMLInputElement>(null)
  const [photoState, setPhotoState] = useState<{ busy?: boolean; error?: string }>({})
  const photo = async (file: File) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return setPhotoState({ error: "Choose a JPG or PNG image." })
    if (file.size > PHOTO_MAX) return setPhotoState({ error: "That image is over 5 MB. Choose a smaller one." })
    setPhotoState({ busy: true })
    try {
      onSaved({ ...user, ...(await uploadPhoto(file)) })
      setPhotoState({})
    } catch (err) {
      setPhotoState({ error: msg(err) })
    }
  }
  const dropPhoto = async () => {
    setPhotoState({ busy: true })
    try {
      onSaved({ ...user, ...(await removePhoto()) })
      setPhotoState({})
    } catch (err) {
      setPhotoState({ error: msg(err) })
    }
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const n = fullNameSchema.safeParse(name)
    const p = phoneSchema.safeParse(phone)
    setErrors({ name: firstIssue(n), phone: firstIssue(p) })
    if (!n.success || !p.success) return
    setState({ busy: true })
    try {
      const saved = await updateMe({ full_name: n.data, phone: p.data })
      onSaved({ ...user, ...saved })
      setName(saved.full_name)
      setPhone(saved.phone)
      setState({ ok: "Saved. New applications use these details." })
    } catch (err) {
      setState({ error: msg(err) })
    }
  }
  // Same as the menu's Log out: a full page load, so nothing of this account stays in memory.
  const signOut = () => {
    setOut({ busy: true })
    logout()
      .then(() => window.location.assign("/login"))
      .catch(() => setOut({ error: "Couldn't sign out. Check your connection and try again." }))
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <UserAvatar user={user} className="size-12 text-lg" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold text-foreground">Profile photo</span>
          <span className="text-sm text-text-secondary">JPG or PNG, up to 5 MB</span>
        </span>
        <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => (e.target.files?.[0] && void photo(e.target.files[0]), (e.target.value = ""))} />
        {user.has_photo && (
          <Button variant="ghost" size="sm" disabled={photoState.busy} onClick={() => void dropPhoto()}>
            Remove
          </Button>
        )}
        <Button variant="outline" disabled={photoState.busy} onClick={() => photoInput.current?.click()}>
          {photoState.busy && <Loader2 className="size-4 animate-spin" />}
          {user.has_photo ? "Change photo" : "Upload photo"}
        </Button>
        {photoState.error && <p role="alert" className="w-full text-sm text-destructive">{photoState.error}</p>}
      </div>
      <form id="s-account" onSubmit={save} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field data-invalid={!!errors.name}>
          <FieldLabel htmlFor="s-name">Full name</FieldLabel>
          <Input id="s-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          <FieldError errors={[errors.name ? { message: errors.name } : undefined]} />
        </Field>
        <Field>
          <FieldLabel htmlFor="s-email-now">Email</FieldLabel>
          <Input id="s-email-now" value={user.email} readOnly className="bg-muted/40" />
          <span className="flex items-center gap-2 text-xs text-text-tertiary">
            {user.email_verified === false && "Not confirmed yet ·"}
            {!emailOpen && (
              <button type="button" onClick={() => setEmailOpen(true)} className="font-semibold text-primary hover:underline">
                Change email
              </button>
            )}
          </span>
        </Field>
        <Field data-invalid={!!errors.phone}>
          <FieldLabel htmlFor="s-phone">Phone</FieldLabel>
          <Input id="s-phone" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+20 100 123 4567" />
          <FieldError errors={[errors.phone ? { message: errors.phone } : undefined]} />
        </Field>
        <Field>
          <FieldLabel htmlFor="s-language">Language</FieldLabel>
          {/* ponytail: English only until the app is translated; the choice is saved with the account */}
          <FormSelect id="s-language" label="Language" value={user.language ?? "en"} onChange={() => undefined} options={[{ value: "en", label: "English" }]} />
        </Field>
      </form>
      {emailOpen && <EmailForm onClose={() => setEmailOpen(false)} />}
      <Row title="Password" body={user.password_changed_at ? `Last changed ${ago(user.password_changed_at)}` : user.created_at ? `Set ${ago(user.created_at)}, when you joined` : undefined}>
        {!passwordOpen && (
          <Button variant="outline" size="sm" onClick={() => setPasswordOpen(true)}>
            Change password
          </Button>
        )}
      </Row>
      {passwordOpen && <SecurityForm onClose={() => setPasswordOpen(false)} onChanged={() => onSaved({ ...user, password_changed_at: new Date().toISOString() })} />}
      <div className="flex flex-wrap items-center gap-3 border-t border-divider pt-4">
        <Button type="submit" form="s-account" disabled={state.busy || (name === user.full_name && phone === user.phone)}>
          {state.busy && <Loader2 className="size-4 animate-spin" />}
          Save changes
        </Button>
        {state.ok && <Note tone="ok">{state.ok}</Note>}
        {state.error && <Note tone="error">{state.error}</Note>}
        {out.error && <Note tone="error">{out.error}</Note>}
        <Button variant="secondary" onClick={signOut} disabled={out.busy} className="ml-auto">
          {out.busy && <Loader2 className="size-4 animate-spin" />}
          Sign out
        </Button>
      </div>
    </div>
  )
}

function PlanCard() {
  const [acc, setAcc] = useState<TokenAccount | null | undefined>(undefined)
  useEffect(() => {
    getTokens(1).then(setAcc).catch(() => setAcc(null))
  }, [])
  if (acc === undefined) return <FormSkeleton />
  if (!acc) return <p className="text-sm text-text-secondary">Couldn&apos;t load your plan. Refresh to try again.</p>
  const bought = Math.min(acc.topup, acc.balance)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold text-foreground">{acc.plan[0].toUpperCase() + acc.plan.slice(1)} plan</span>
          <span className="text-sm text-text-secondary">
            {formatTokens(acc.monthly)} tokens a month · refills {day(acc.resetsAt)}
          </span>
        </span>
        <Link href="/tokens#plans" className={buttonVariants({ size: "sm" })}>
          See plans
        </Link>
      </div>
      <Row title={`${formatTokens(acc.balance)} tokens left`} body={`${formatTokens(acc.balance - bought)} this month${bought > 0 ? ` + ${formatTokens(bought)} bought` : ""}`}>
        <Link href="/tokens" className="text-sm font-semibold text-primary hover:underline">
          View usage
        </Link>
      </Row>
    </div>
  )
}

function ChromeCard() {
  const [device, setDevice] = useState<ExtensionDevice | null | undefined>(undefined)
  const [online, setOnline] = useState(false)
  useEffect(() => {
    listDevices()
      .then((d) => setDevice(d[0] ?? null))
      .catch(() => setDevice(null))
    getExtensionProgress()
      .then((p) => setOnline(p.online))
      .catch(() => undefined)
  }, [])
  if (device === undefined) return <FormSkeleton />
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-semibold text-foreground">{device ? device.label : "No browser linked yet"}</span>
          <span className="text-sm text-text-secondary">{device ? `Connected on ${day(device.created_at)}` : "Link Chrome and Plato applies for you there."}</span>
        </span>
        {device && <StatusPill tone={online ? "success" : "neutral"}>{online ? "Connected" : "Not open now"}</StatusPill>}
      </div>
      <Row title={device ? "New computer or browser?" : "Link this browser"}>
        <Link href="/extension" className={buttonVariants({ variant: "outline", size: "sm" })}>
          Get a new code
        </Link>
      </Row>
    </div>
  )
}

// A new email takes effect only from the link sent to it, so a typo can't lock you out.
function EmailForm({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [state, setState] = useState<{ busy?: boolean; ok?: string; error?: string }>({})

  const send = async (e: FormEvent) => {
    e.preventDefault()
    setState({ busy: true })
    try {
      const r = await changeEmail(email.trim(), password)
      setPassword("")
      setState(r.sent ? { ok: `We sent a link to ${email.trim()}. Your email changes when you open it.` } : { error: "We couldn't send the link right now. Try again in a little while." })
    } catch (err) {
      setState({ error: msg(err) })
    }
  }

  return (
    <form onSubmit={send} className="grid gap-3 rounded-xl bg-muted/40 p-4 sm:grid-cols-2">
      <Field>
        <FieldLabel htmlFor="s-email">New email</FieldLabel>
        <Input id="s-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor="s-email-pw">Your password</FieldLabel>
        <Input id="s-email-pw" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={state.busy || !email.trim() || !password}>
          {state.busy && <Loader2 className="size-4 animate-spin" />}
          Send the link
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        {state.ok && <Note tone="ok">{state.ok}</Note>}
        {state.error && <Note tone="error">{state.error}</Note>}
      </div>
    </form>
  )
}

function SecurityForm({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [again, setAgain] = useState("")
  const [state, setState] = useState<{ busy?: boolean; ok?: string; error?: string }>({})
  const [confirmAll, setConfirmAll] = useState(false)
  const [allBusy, setAllBusy] = useState(false)
  const [allError, setAllError] = useState<string | null>(null)
  const nextIssue = next ? firstIssue(passwordSchema.safeParse(next)) : null
  const mismatch = again.length > 0 && again !== next

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (nextIssue || mismatch) return
    setState({ busy: true })
    try {
      await changePassword(current, next)
      setCurrent("")
      setNext("")
      setAgain("")
      onChanged()
      setState({ ok: "Password changed. Your other devices and linked browsers are signed out." })
    } catch (err) {
      setState({ error: msg(err) })
    }
  }

  const everywhere = async () => {
    setAllBusy(true)
    setAllError(null)
    try {
      await logoutEverywhere()
      window.location.assign("/login")
    } catch (err) {
      setAllError(msg(err))
      setAllBusy(false)
      setConfirmAll(false)
    }
  }

  return (
    <div className="flex flex-col gap-5 rounded-xl bg-muted/40 p-4">
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="s-current">Current password</FieldLabel>
          <Input id="s-current" type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field data-invalid={!!nextIssue}>
          <FieldLabel htmlFor="s-next">New password</FieldLabel>
          <Input id="s-next" type="password" required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-invalid={!!nextIssue} />
          <FieldError errors={[nextIssue ? { message: nextIssue } : undefined]} />
        </Field>
        <Field data-invalid={mismatch}>
          <FieldLabel htmlFor="s-again">Type it again</FieldLabel>
          <Input id="s-again" type="password" required autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} aria-invalid={mismatch} />
          <FieldError errors={[mismatch ? { message: "The two passwords are different." } : undefined]} />
        </Field>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
          <Button type="submit" size="sm" disabled={state.busy || !current || !next || !!nextIssue || again !== next}>
            {state.busy && <Loader2 className="size-4 animate-spin" />}
            Change password
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          {state.ok && <Note tone="ok">{state.ok}</Note>}
          {state.error && <Note tone="error">{state.error}</Note>}
        </div>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-4">
        <span className="flex min-w-0 flex-col">
          <span className="font-medium text-foreground">Sign out everywhere</span>
          <span className="text-sm text-text-secondary">Every device, this one too, and every linked browser extension.</span>
        </span>
        <Button variant="outline" size="sm" onClick={() => setConfirmAll(true)}>
          Sign out everywhere
        </Button>
        {allError && <Note tone="error">{allError}</Note>}
      </div>
      <ConfirmDialog open={confirmAll} title="Sign out everywhere?" confirmLabel={allBusy ? "Signing out…" : "Sign out everywhere"} busy={allBusy} onConfirm={() => void everywhere()} onCancel={() => setConfirmAll(false)}>
        You&apos;ll be signed out on every device, including this one, and each linked browser extension will need linking again.
      </ConfirmDialog>
    </div>
  )
}

function PrivacyActions() {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const remove = async () => {
    if (!password) return setError("Enter your password to delete the account.")
    setBusy(true)
    setError(null)
    try {
      await deleteAccount(password)
      window.location.assign("/login")
    } catch (err) {
      setError(msg(err))
      setBusy(false)
    }
  }
  const cancel = () => {
    setOpen(false)
    setPassword("")
    setError(null)
  }

  // The dialog sits outside the divided list, or the last row would get a bottom rule.
  return (
    <>
      <div className="flex flex-col divide-y divide-divider">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <span className="flex min-w-0 flex-col">
            <span className="font-medium text-foreground">Download my data</span>
            <span className="text-sm text-text-secondary">Profile, preferences, documents, searches, applications, chats and credits, as one JSON file.</span>
          </span>
          <a href={exportUrl()} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download className="size-4" />
            Download
          </a>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
          <span className="flex min-w-0 flex-col">
            <span className="font-medium text-foreground">Delete account</span>
            <span className="text-sm text-text-secondary">Your account, profile, files and application history, for good.</span>
          </span>
          <Button variant="destructive" size="sm" onClick={() => setOpen(true)}>
            <Trash2 className="size-4" />
            Delete account
          </Button>
        </div>
      </div>
      <ConfirmDialog open={open} danger busy={busy} title="Delete your account?" confirmLabel={busy ? "Deleting…" : "Delete my account"} onConfirm={() => void remove()} onCancel={cancel}>
        <div className="flex flex-col gap-3">
          <p>This deletes your account, profile, CVs and other files, searches, applications, chats and credits. It can&apos;t be undone. Applications already sent to employers stay with them.</p>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="s-delete-pw" className="text-foreground">
              Your password
            </FieldLabel>
            <Input id="s-delete-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void remove()} autoFocus />
          </Field>
          {error && <Note tone="error">{error}</Note>}
        </div>
      </ConfirmDialog>
    </>
  )
}
