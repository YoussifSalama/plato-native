"use client"

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { emailError, PROVIDER_NAME, readEmailStatus, startEmailConnect, useEmailStatus, type EmailProvider } from "@/lib/email/api"

// Design board 4c: the "Connect your email" row in Settings and its dialog.

const LETTER: Record<EmailProvider, { text: string; color: string }> = { gmail: { text: "G", color: "#EA4335" }, outlook: { text: "O", color: "#0A64C9" } }

// Outlook is hidden for now (owner, 1 Jan 2027); a mailbox already connected keeps its row. Add it back here.
const SHOWN: EmailProvider[] = ["gmail"]

export function EmailRow({ onConnect, onDisconnect, loading, failed }: { onConnect: () => void; onDisconnect: () => void; loading: ReactNode; failed: ReactNode }) {
  const { status, failed: bad } = useEmailStatus()
  if (!status) return bad ? failed : loading
  const c = status.connection
  const on = c?.status === "active"
  const name = c && PROVIDER_NAME[c.provider]
  return (
    <div className={`erow${on ? " on" : ""}`}>
      <span aria-hidden="true" className="eic">
        <svg className="ico" style={{ width: 18, height: 18 }} viewBox="0 0 24 24">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m3 7 9 6 9-6" />
        </svg>
      </span>
      <div className="rt" style={{ flex: "1 1 200px", minWidth: 0 }}>
        <span className="rtl">{!c ? "Connect your email" : on ? `${name} connected` : `Reconnect your ${name}`}</span>
        {c && <span style={{ overflowWrap: "anywhere" }}>{c.address}</span>}
        <span>{!c ? "So Plato can read employer replies and sign-in codes, and never stop to wait for you." : on ? "Plato reads replies from employers and sign-in codes from job sites." : "Plato can't read this mailbox any more. Connect it again to keep getting replies and sign-in codes."}</span>
      </div>
      {c && (
        <button type="button" className="lk" style={{ color: "#33445C" }} onClick={onDisconnect}>
          Disconnect
        </button>
      )}
      {!on && (
        <button type="button" className="btn btn-p" style={{ height: 40 }} onClick={onConnect}>
          {c ? "Reconnect" : "Connect email"}
        </button>
      )}
    </div>
  )
}

export function EmailDialog({ onClose, closeX }: { onClose: () => void; closeX: ReactNode }) {
  const { status, failed } = useEmailStatus()
  const [busy, setBusy] = useState<EmailProvider | null>(null)
  const [error, setError] = useState("")
  const box = useRef<HTMLDivElement>(null)
  // Focus moves into the dialog and goes back to the button that opened it.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.focus()
    return () => before?.focus?.()
  }, [])
  // Back from Google's page: the browser may show this page as it was left, still "busy".
  useEffect(() => {
    const back = (e: PageTransitionEvent) => e.persisted && setBusy(null)
    window.addEventListener("pageshow", back)
    return () => window.removeEventListener("pageshow", back)
  }, [])
  const trap = (e: KeyboardEvent) => {
    if (e.key !== "Tab") return
    const all = box.current?.querySelectorAll<HTMLElement>("button:not(:disabled)")
    if (!all?.length) return
    const first = all[0]
    const last = all[all.length - 1]
    const at = document.activeElement
    if (e.shiftKey ? at === first || at === box.current : at === last) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
    }
  }
  const go = async (p: EmailProvider) => {
    if (busy) return
    setBusy(p)
    setError("")
    try {
      window.location.assign(await startEmailConnect(p)) // stays busy until the provider's page opens
    } catch (e) {
      setError(emailError(e, `Couldn't open ${PROVIDER_NAME[p]}. Try again.`))
      setBusy(null)
    }
  }
  return (
    <div className="ov" onClick={onClose}>
      <div ref={box} tabIndex={-1} className="md" style={{ width: 460, outline: "none" }} role="dialog" aria-modal="true" aria-label="Connect your email" onClick={(e) => e.stopPropagation()} onKeyDown={trap}>
        <div className="mh">
          <h3>Connect your email</h3>
          {closeX}
        </div>
        <span style={{ fontSize: 14.5, lineHeight: 1.5, color: "#33445C", marginTop: -4 }}>Plato reads replies from employers and the sign-in codes job sites send, so it can keep applying without waiting for you.</span>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "12px 14px", borderRadius: 12, background: "#F7FAFE", border: "1px solid #DCE8F7", fontSize: 13.5, color: "#0A3F86" }}>
          <span>✓ Only emails from employers and job sites</span>
          <span>✓ Plato never sends an email without asking you</span>
          <span>✓ Disconnect any time</span>
        </div>
        {SHOWN.map((p) => {
          const off = !!status && !status.available.includes(p)
          return (
            <div key={p} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <button type="button" className="btn btn-s" style={{ height: 46, justifyContent: "center" }} disabled={!status || off || !!busy} aria-busy={busy === p} aria-describedby={off ? `em-${p}` : undefined} onClick={() => void go(p)}>
                {busy === p ? (
                  <span className="spin" aria-hidden="true" />
                ) : (
                  <span aria-hidden="true" style={{ fontWeight: 800, color: LETTER[p].color }}>
                    {LETTER[p].text}
                  </span>
                )}
                {busy === p ? `Opening ${PROVIDER_NAME[p]}…` : `Continue with ${PROVIDER_NAME[p]}`}
              </button>
              {off && (
                <span id={`em-${p}`} style={{ fontSize: 13, color: "#4A5B73", textAlign: "center" }}>
                  Not available yet
                </span>
              )}
            </div>
          )
        })}
        {error && (
          <span className="ferr" role="alert" style={{ fontSize: 13 }}>
            {error}
          </span>
        )}
        {!status && failed && (
          <span className="ferr" role="alert" style={{ fontSize: 13 }}>
            This didn&apos;t load.{" "}
            <button type="button" className="lk" onClick={() => void readEmailStatus(true).catch(() => undefined)}>
              Try again
            </button>
          </span>
        )}
      </div>
    </div>
  )
}
