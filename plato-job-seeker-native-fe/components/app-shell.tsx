"use client"

import { Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Briefcase, Building2, Coins, Home, LogOut, Search, Send, Settings, User, type LucideIcon } from "lucide-react"
import { cn } from "cn"
import { AxiosError } from "axios"
import { toLogin } from "@/lib/api-client"
import { getMe, logout, USER_CHANGED_EVENT, type AuthUser } from "@/lib/auth/api"
import { UserAvatar } from "@/components/user-avatar"
import { getDiscoveryStats } from "@/lib/jobs/api"
import { getExtensionProgress } from "@/lib/extension/api"
import { getProfileAnswers } from "@/lib/preferences/api"
import { STRENGTH_CHANGED_EVENT, missingHref, requiredMissing, strengthSteps } from "@/lib/profile-strength"
import { readEmailStatus } from "@/lib/email/api"
import { listDocuments } from "@/lib/documents/api"
import { NotificationsProvider, useNotifications } from "@/components/notifications-provider"
import { useTokens } from "@/components/plato-tokens"
import { formatTokens } from "@/lib/credits/api"
import { BRAND_PANEL } from "@/lib/brand"
import { MissingAnswersBanner } from "@/components/missing-answers-banner"
import { VerifyEmailBanner } from "@/components/verify-email-banner"
import { BoardMark } from "@/components/board-ui"
import { PlatoStatusPill } from "@/components/extension-progress"
import { ExtensionAutoLink } from "@/components/extension-auto-link"
import { ExtensionConnectHost } from "@/components/extension-apply-modal"
import { NotificationBell } from "@/app/(app)/jobs/components/notification-bell"

type NavItem = { href: string; label: string; icon: LucideIcon }
// The boards' side bar (2a, 2b): Home, Jobs, Applications, Following, Profile, and Plans (owner, 15 Dec: plans,
// top-ups and usage; the token balance in the top bar opens it too). Settings and Log out sit in the avatar menu.
const NAV: NavItem[] = [
  { href: "/", label: "Home", icon: Home },
  { href: "/jobs", label: "Jobs", icon: Briefcase },
  { href: "/applications", label: "Applications", icon: Send },
  { href: "/following", label: "Following", icon: Building2 },
  { href: "/profile", label: "Profile", icon: User },
  { href: "/plans", label: "Plans", icon: Coins },
]
const ACCOUNT: NavItem[] = [
  { href: "/profile", label: "Profile", icon: User },
  { href: "/plans", label: "Plans and tokens", icon: Coins },
  { href: "/profile/settings", label: "Settings", icon: Settings },
]
// The boards' line icon for each side bar item (24-unit paths, stroke 1.8).
const NAV_ICON: Record<string, ReactNode> = {
  "/": <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  "/jobs": (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18" />
    </>
  ),
  "/applications": (
    <>
      <path d="M22 2 11 13" />
      <path d="M22 2 15 22l-4-9-9-4z" />
    </>
  ),
  "/following": (
    <>
      <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
      <path d="M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4" />
    </>
  ),
  "/profile": <path d="M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10" />,
}

// The phone bar: four tabs around the raised New search; Following and the account pages are in the avatar menu.
const TABS: NavItem[] = [NAV[0]!, NAV[1]!, { ...NAV[2]!, label: "Applied" }, NAV[3]!]

const isActive = (href: string, path: string) => (href === "/" ? path === "/" : path.startsWith(href) || (href === "/following" && path.startsWith("/insights")) || (href === "/profile" && path.startsWith("/settings")))

// The command bar opens the native Plato chat on this page. Pages with their own
// assistant (a search thread) do not take "plato:ask", so the palette opens instead.
export function openPlato(text = "") {
  const taken = !window.dispatchEvent(new CustomEvent("plato:ask", { cancelable: true, detail: { text } }))
  if (!taken) window.dispatchEvent(new CustomEvent("plato:palette", { detail: { text } }))
}

function AppShell({ children }: { children: ReactNode }) {
  return (
    <NotificationsProvider>
      <ExtensionAutoLink />
      <Suspense>
        <ExtensionConnectHost />
      </Suspense>
      <Frame>{children}</Frame>
    </NotificationsProvider>
  )
}

// "Profile strength" (design board 4c): a CV, all 25 form answers, a connected email (where it can
// be), Plato Apply in Chrome. The same rule as the Profile page's strip (lib/profile-strength.ts); the next
// missing step is the hint.
export function useProfileStrength() {
  const [s, setS] = useState<{ done: number; total: number; linked: boolean; next: { label: string; short: string; href: string } | null; missing: { left: number; href: string } | null } | null>(null)
  useEffect(() => {
    const read = () =>
      Promise.allSettled([listDocuments(), getProfileAnswers(), getExtensionProgress(), readEmailStatus()]).then(([d, a, e, m]) => {
        const linked = e.status === "fulfilled" && e.value.linked
        const steps = strengthSteps({ hasCv: d.status === "fulfilled" && d.value.some((x) => x.type === "CV_RESUME"), answers: a.status === "fulfilled" ? a.value : null, email: m.status === "fulfilled" ? m.value : null, chromeLinked: linked })
        const open = steps.find((x) => !x.ok)
        // Only when the answers really loaded: a failed read must not say everything is missing.
        const left = a.status === "fulfilled" ? requiredMissing(a.value).length : 0
        setS({ done: steps.filter((x) => x.ok).length, total: steps.length, linked, next: open ? { label: open.label, short: open.cta, href: open.href } : null, missing: a.status === "fulfilled" && left > 0 ? { left, href: missingHref(a.value) } : null })
      })
    void read()
    // Profile changed a step: read it again, so every page shows the same value (D1).
    window.addEventListener(STRENGTH_CHANGED_EVENT, read)
    return () => window.removeEventListener(STRENGTH_CHANGED_EVENT, read)
  }, [])
  return s
}

function Frame({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { needsYou } = useNotifications()
  const [user, setUser] = useState<AuthUser | null>(null)
  const setup = useProfileStrength()
  const tokens = useTokens()
  // "18 new" beside Jobs, as in the boards' side bar: matches found this week.
  const [fresh, setFresh] = useState(0)
  useEffect(() => {
    getDiscoveryStats()
      .then((st) => setFresh(st.newThisWeek ?? 0))
      .catch(() => setFresh(0))
  }, [])

  useEffect(() => {
    // Only a dead session goes to login; a network blip or a 500 leaves you on the page.
    getMe()
      .then(setUser)
      .catch((e) => e instanceof AxiosError && e.response?.status === 401 && toLogin())
    const changed = (e: Event) => setUser((e as CustomEvent<AuthUser>).detail)
    window.addEventListener(USER_CHANGED_EVENT, changed)
    return () => window.removeEventListener(USER_CHANGED_EVENT, changed)
  }, [])

  const strength = setup ? Math.round((setup.done / setup.total) * 100) : null

  return (
    <div className="theme-app grid min-h-dvh grid-cols-1 bg-[#F3F7FB] text-foreground lg:grid-cols-[236px_1fr]">
      {/* Side bar: board 2a/2b, 236px on #F7FAFD. */}
      <aside data-tour="sidebar" className="pb hidden lg:sticky lg:top-0 lg:z-40 lg:flex lg:h-dvh" style={{ padding: "20px 14px", flexDirection: "column", gap: 28, borderRight: "1px solid #E1E8F0", background: "#F7FAFD" }}>
        <Link href="/" data-ai="nav.logo" title="Plato Job Seeker" style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 8px" }}>
          <BoardMark size={34} radius={10} />
          <span style={{ fontWeight: 800, letterSpacing: ".16em", color: "#0A57B8", fontSize: 15 }}>PLATO</span>
        </Link>
        <nav data-tour="sidebar-nav" aria-label="Main" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {NAV.map((it) => {
            const active = isActive(it.href, pathname)
            return (
              <Link key={it.href} href={it.href} data-ai={`nav.${it.label.toLowerCase()}`} data-tour={`nav-${it.label.toLowerCase()}`} aria-current={active ? "page" : undefined} className={`nav${active ? " on" : ""}`}>
                {NAV_ICON[it.href] ? (
                  <svg className="ico" aria-hidden="true" viewBox="0 0 24 24">
                    {NAV_ICON[it.href]}
                  </svg>
                ) : (
                  <it.icon className="ico" strokeWidth={1.8} aria-hidden="true" />
                )}
                {it.label}
                {/* On Jobs itself the board shows the count beside All jobs instead. */}
                {it.href === "/jobs" && !active && fresh > 0 && <span style={{ marginLeft: "auto", fontSize: 12, fontWeight: 700, color: "#0A57B8", background: "#E8F1FC", padding: "3px 8px", borderRadius: 999 }}>{fresh} new</span>}
                {/* Amber = waiting on you. */}
                {it.href === "/applications" && needsYou > 0 && <span style={{ marginLeft: "auto", fontSize: 12, fontWeight: 800, color: "#2B1A00", background: "#F5B841", padding: "3px 8px", borderRadius: 999 }}>{needsYou}</span>}
              </Link>
            )
          })}
        </nav>
        {/* Board 4c (Profile) shows the strength in the page itself, not here. */}
        {setup && !pathname.startsWith("/profile") && (
          <Link href={setup.next?.href ?? "/profile"} data-tour="status-card" style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 10, padding: 14, borderRadius: 14, background: "#fff", border: "1px solid #E1E8F0", color: "#0B1B33" }}>
            <span style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, fontWeight: 700 }}>
              Profile strength<span style={{ color: "#0A57B8" }}>{strength}%</span>
            </span>
            <span aria-hidden="true" style={{ height: 6, borderRadius: 3, background: "#E1E8F0", overflow: "hidden" }}>
              <span style={{ display: "block", width: `${strength}%`, height: "100%", background: "#0A57B8", borderRadius: 3 }} />
            </span>
            {/* Home's board shows the next thing to add under the bar; the Jobs board does not. */}
            {pathname === "/" && setup.next && <span style={{ fontSize: 13, color: "#4A5B73", lineHeight: 1.4 }}>{setup.next.label}</span>}
          </Link>
        )}
      </aside>

      <div className="flex min-w-0 flex-col pb-24 lg:pb-0">
        {/* Top bar: board 2a/2b. What Plato is doing, the token balance (opens Plans and tokens), notifications, you. */}
        <header className="pb pb-pad sticky top-0 z-30" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, padding: "14px 32px", borderBottom: "1px solid #E1E8F0", background: "#F3F7FB" }}>
          <Link href="/" className="lg:hidden" aria-label="Plato home">
            <BoardMark size={34} radius={10} />
          </Link>
          <div aria-hidden="true" style={{ flex: 1 }} />
          <PlatoStatusPill board />
          {tokens && (
            <Link href="/plans" title="Plans and tokens" aria-label={`${formatTokens(tokens.balance)} tokens. Plans and tokens`} aria-current={pathname.startsWith("/plans") ? "page" : undefined} className="pill" style={{ gap: 8 }}>
              <svg className="ico" style={{ width: 18, height: 18, color: "#0A57B8" }} aria-hidden="true" viewBox="0 0 24 24">
                <circle cx="9" cy="9" r="6" />
                <path d="M15.5 9.5a6 6 0 1 1-6 6" />
              </svg>
              {formatTokens(tokens.balance)}
            </Link>
          )}
          <NotificationBell board />
          <AccountMenu user={user} />
        </header>
        {user && user.email_verified === false && <VerifyEmailBanner email={user.email} />}
        {/* Still in onboarding: Home sends them back there, and the questions are asked there. Profile's own pages mark each one. */}
        {setup?.missing && user?.onboarding_completed && !pathname.startsWith("/profile") && <MissingAnswersBanner {...setup.missing} />}
        {children}
      </div>

      {/* Phones and tablets: a floating bar on the brand glow, with New search raised in the middle. */}
      <nav aria-label="Main" className={cn(BRAND_PANEL, "fixed inset-x-3 bottom-3 z-40 flex h-16 items-center justify-around rounded-[22px] px-1 shadow-[0_18px_40px_-18px_rgb(14_27_44/0.3)] lg:hidden")}>
        {TABS.map((it, i) => {
          const active = isActive(it.href, pathname)
          const tab = (
            <Link key={it.href} href={it.href} data-ai={`nav.${it.label.toLowerCase()}`} aria-current={active ? "page" : undefined} className={cn("relative flex min-w-0 flex-1 flex-col items-center gap-0.5 py-1 text-[10.5px] font-semibold", active ? "text-primary" : "text-text-tertiary")}>
              <it.icon className="size-5" strokeWidth={active ? 2.3 : 1.8} />
              <span className="truncate">{it.label}</span>
              {active && <span aria-hidden className="absolute -bottom-1 h-[3px] w-4 rounded-full bg-primary" />}
              {it.href === "/applications" && needsYou > 0 && <span className="absolute top-0 right-[calc(50%-18px)] grid size-4 place-items-center rounded-full bg-amber-400 text-[9px] font-extrabold text-[#3a2400]">{needsYou > 9 ? "9+" : needsYou}</span>}
            </Link>
          )
          return i === 2 ? (
            <span key="new" className="contents">
              <Link href="/jobs/new" aria-label="New search" className="-mt-7 grid size-14 shrink-0 place-items-center rounded-2xl border-4 border-background bg-primary text-primary-foreground shadow-brand">
                <Search className="size-5" strokeWidth={2.4} />
              </Link>
              {tab}
            </span>
          ) : (
            tab
          )
        })}
      </nav>
    </div>
  )
}

// The avatar opens a small menu: Profile, Settings, Log out. A menu, not a bare log-out icon
// beside it, so a tap on a phone can't sign you out by mistake.
function AccountMenu({ user }: { user: AuthUser | null }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", close)
    document.addEventListener("keydown", close)
    return () => {
      document.removeEventListener("pointerdown", close)
      document.removeEventListener("keydown", close)
    }
  }, [open])
  // A full page load after logout, so nothing of this account stays in memory. If the server
  // didn't clear the session, say so and stay: navigating away would look signed out when it isn't.
  const signOut = () => {
    setBusy(true)
    setError(null)
    logout()
      .then(() => window.location.assign("/login"))
      .catch(() => {
        setError("Couldn't log out. Check your connection and try again.")
        setBusy(false)
      })
  }
  const item = "flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted"
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Your account" title={user ? user.full_name : "Your account"} className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#0B1B33] text-base font-bold text-white">
        {user ? <UserAvatar user={user} className="size-full bg-[#0B1B33] text-base font-bold" /> : <User className="size-4" />}
      </button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-50 mt-2 flex w-60 flex-col gap-0.5 rounded-xl border bg-card p-1.5 shadow-float animate-in fade-in-0 zoom-in-95 duration-150">
          {user && (
            <div className="border-b border-divider px-3 pt-1.5 pb-2.5">
              <p className="truncate text-sm font-semibold text-foreground">{user.full_name}</p>
              <p className="truncate text-xs text-text-secondary">{user.email}</p>
            </div>
          )}
          {ACCOUNT.map((it) => (
            <Link key={it.href} role="menuitem" href={it.href} onClick={() => setOpen(false)} className={cn(item, "phone" in it && "lg:hidden")}>
              <it.icon className="size-4 text-text-tertiary" />
              {it.label}
            </Link>
          ))}
          <button role="menuitem" type="button" onClick={signOut} disabled={busy} className={cn(item, "disabled:opacity-60")}>
            <LogOut className="size-4 text-text-tertiary" />
            {busy ? "Logging out…" : "Log out"}
          </button>
          {error && (
            <p role="alert" className="px-3 pt-1 pb-1.5 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export { AppShell }
