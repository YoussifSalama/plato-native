"use client"

import { liveSource } from "@/lib/live-source"
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle } from "lucide-react"
import { cn } from "cn"
import { applicationsChanged, listGroup } from "@/lib/applications/api"
import { applicationEventsUrl } from "@/lib/jobs/api"
import { reportTokensChanged } from "@/lib/credits/api"
import { getReadIds, listNotifications, notificationEventsUrl, saveReadIds, type NotificationTone, type SeekerNotification } from "@/lib/notifications/api"
import { spring } from "@/lib/motion-system"

const SEEN_KEY = "plato.seenNotifications"
const TOAST_MS = 7000

// What this browser remembered before read-state moved to the account: handed over once.
function readSeen(): string[] | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    return raw ? (JSON.parse(raw) as string[]) : null
  } catch {
    return null
  }
}

type Ctx = {
  items: SeekerNotification[]
  loading: boolean
  unread: number
  // Applications currently waiting on the seeker.
  needsYou: number
  isUnread: (id: string) => boolean
  markRead: (ids: string[]) => void
  markAllRead: () => void
}
const NotificationsContext = createContext<Ctx | null>(null)

export function useNotifications() {
  const ctx = useContext(NotificationsContext)
  if (!ctx) throw new Error("useNotifications must be used inside <NotificationsProvider>")
  return ctx
}

const TONE: Record<NotificationTone, { icon: typeof Info; chip: string }> = {
  success: { icon: CheckCircle2, chip: "bg-success-soft text-success" },
  warning: { icon: AlertTriangle, chip: "bg-warning-soft text-warning" },
  error: { icon: XCircle, chip: "bg-destructive/10 text-destructive" },
  info: { icon: Info, chip: "bg-info-soft text-info" },
}

export function NotificationIcon({ n, className }: { n: Pick<SeekerNotification, "tone" | "status">; className?: string }) {
  const Icon = n.status === "RUNNING" ? Loader2 : TONE[n.tone].icon
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", TONE[n.tone].chip, className)}>
      <Icon className={cn("size-4", n.status === "RUNNING" && "animate-spin")} />
    </span>
  )
}

// One stream for the whole signed-in app: feeds the bell, the sidebar
// badges, the notifications page and the toasts.
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const reduced = !!useReducedMotion()
  const pathname = usePathname()
  const [items, setItems] = useState<SeekerNotification[]>([])
  const [loading, setLoading] = useState(true)
  const [seen, setSeen] = useState<Set<string>>(new Set())
  const [toasts, setToasts] = useState<SeekerNotification[]>([])
  // "Needs you" is counted from the applications themselves, with the same rule as the
  // Applications page and Home, so every badge shows one number (SPEC §7, D2).
  const [needsYou, setNeedsYou] = useState(0)
  const refreshNeeds = useCallback(() => {
    listGroup("needs", 0, 1)
      .then((p) => setNeedsYou(p.total))
      .catch(() => undefined)
  }, [])
  useEffect(() => {
    refreshNeeds()
    window.addEventListener("plato:applications-changed", refreshNeeds)
    return () => window.removeEventListener("plato:applications-changed", refreshNeeds)
  }, [refreshNeeds])

  // Real-time sync: one live stream per tab, on every page. Anything that moves an application or the extension's
  // queue (the panel's Skip / Remove, the server worker, another tab) makes every page on screen read again at once,
  // through the same "applications changed" signal the pages already listen to. A burst of steps reads once.
  useEffect(() => {
    let t = 0
    const soon = () => {
      window.clearTimeout(t)
      t = window.setTimeout(applicationsChanged, 300)
    }
    // a keep-alive from the server is not a change
    const onEvent = (msg: MessageEvent) => !String(msg.data).includes('"step":"heartbeat"') && soon()
    const stop = liveSource(applicationEventsUrl(), onEvent, soon)
    return () => {
      window.clearTimeout(t)
      stop()
    }
  }, [])

  useEffect(() => {
    const sync = async () => {
      const [feed, read] = await Promise.all([listNotifications(), getReadIds()])
      // The account's first visit: what this browser had read, or everything so far (history is not news).
      const ids = read ?? readSeen() ?? feed.map((n) => n.id)
      if (!read) void saveReadIds(ids).catch(() => undefined)
      setItems(feed)
      setSeen((prev) => new Set([...prev, ...ids]))
    }
    sync()
      .catch(() => undefined)
      .finally(() => setLoading(false))

    // Open only while this tab is visible (see lib/live-source); back on the tab, refetch what was missed.
    const onMessage = (msg: MessageEvent) => {
      const n = JSON.parse(msg.data as string) as SeekerNotification
      // Same thing, new state: replace the older entry for that run/application.
      const subject = n.id.split(":").slice(0, 2).join(":")
      setItems((prev) => [n, ...prev.filter((p) => !p.id.startsWith(`${subject}:`))])
      setToasts((prev) => [n, ...prev.filter((p) => p.id !== n.id)].slice(0, 3))
      // A finished search, new jobs from a follow, a reply: pages on screen read again (money: the token count too).
      applicationsChanged()
      if (n.kind === "account") reportTokensChanged()
      setTimeout(() => setToasts((prev) => prev.filter((p) => p.id !== n.id)), TOAST_MS)
    }
    return liveSource(notificationEventsUrl(), onMessage, () => void sync().catch(() => undefined))
  }, [])

  const markRead = useCallback((ids: string[]) => {
    setSeen((prev) => new Set([...prev, ...ids]))
    if (ids.length) void saveReadIds(ids).catch(() => undefined)
  }, [])

  const value = useMemo<Ctx>(() => {
    const countable = items.filter((n) => n.status !== "RUNNING")
    return {
      items,
      loading,
      unread: countable.filter((n) => !seen.has(n.id)).length,
      needsYou,
      isUnread: (id) => !seen.has(id) && !id.endsWith(":RUNNING"),
      markRead,
      markAllRead: () => markRead(countable.map((n) => n.id)),
    }
  }, [items, loading, seen, markRead, needsYou])

  return (
    <NotificationsContext.Provider value={value}>
      {children}
      {/* Top-right: the Plato dock owns bottom-right. */}
      <div aria-live="polite" className="pointer-events-none fixed top-4 right-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
        <AnimatePresence initial={false}>
          {toasts
            // Don't announce what the seeker is already looking at.
            .filter((t) => !(t.kind === "application" && pathname.startsWith("/applications")))
            .map((t) => (
              <motion.div
                key={t.id}
                layout={!reduced}
                initial={{ opacity: 0, x: reduced ? 0 : 24, scale: 0.98 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: reduced ? 0 : 24, transition: { duration: 0.18 } }}
                transition={reduced ? { duration: 0.15 } : spring.enter}
                className="pointer-events-auto flex items-start gap-3 rounded-lg border bg-card p-3.5 shadow-[0_18px_44px_-20px_rgba(0,91,167,0.4),0_2px_6px_-2px_rgba(14,27,44,0.08)]"
              >
                <NotificationIcon n={t} />
                <Link
                  href={t.href}
                  onClick={() => {
                    markRead([t.id])
                    setToasts((prev) => prev.filter((p) => p.id !== t.id))
                  }}
                  className="min-w-0 flex-1"
                >
                  <span className="block text-sm font-semibold text-foreground">{t.title}</span>
                  <span className="line-clamp-2 block text-[13px] text-text-secondary">{t.body}</span>
                </Link>
                <button type="button" aria-label="Dismiss" onClick={() => setToasts((prev) => prev.filter((p) => p.id !== t.id))} className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground">
                  <X className="size-3.5" />
                </button>
              </motion.div>
            ))}
        </AnimatePresence>
      </div>
    </NotificationsContext.Provider>
  )
}
