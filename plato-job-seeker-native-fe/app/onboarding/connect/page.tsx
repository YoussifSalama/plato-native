"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Check, Clock, Copy, KeyRound, LoaderCircle, Puzzle, RefreshCw } from "lucide-react"
import { OnboardingHeader } from "@/app/onboarding/components/onboarding-header"
import { ExtensionAutoLink } from "@/components/extension-auto-link"
import { startPairing, type PairingCode } from "@/lib/extension/api"

// The Chrome Web Store page, once the extension is published. Until then: the Extension page's install help.
const STORE_URL = process.env.NEXT_PUBLIC_EXTENSION_STORE_URL

// Step 3 of 3, design board 1c "Connect Plato Apply": add the extension, then paste a one-time code in it
// (board 1d). The code works once, for 10 minutes; "New code" makes another.
export default function ConnectPage() {
  const [pairing, setPairing] = useState<PairingCode | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A code past its 10 minutes is gone: back to "Get my code".
  useEffect(() => {
    if (!pairing) return
    const ms = new Date(pairing.expires_at).getTime() - Date.now()
    const t = setTimeout(() => setPairing(null), Math.max(0, ms))
    return () => clearTimeout(t)
  }, [pairing])

  async function getCode() {
    setBusy(true)
    setError(null)
    setCopied(false)
    try {
      setPairing(await startPairing())
    } catch {
      setError("Could not make a code. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }
  async function copy() {
    if (!pairing) return
    try {
      await navigator.clipboard.writeText(pairing.code)
      setCopied(true)
    } catch {
      /* clipboard blocked: the code is on screen */
    }
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "#F3F7FB" }}>
      {/* Logged in here with Plato Apply installed: it links itself, no code needed. */}
      <ExtensionAutoLink />
      <OnboardingHeader step={3} padding="24px 40px" />

      <main style={{ flex: 1, width: "100%", maxWidth: 680, margin: "0 auto", padding: "24px 24px 64px", display: "flex", flexDirection: "column", gap: 28 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h1 style={{ margin: 0, fontSize: 36, lineHeight: 1.15, fontWeight: 800, letterSpacing: "-.02em" }}>Connect Plato Apply</h1>
          <p style={{ margin: 0, fontSize: 16.5, lineHeight: 1.6, color: "#4A5B73" }}>Plato applies to jobs through its free Chrome extension. Connect it once and you&apos;re done.</p>
        </div>

        <section style={{ background: "#fff", border: "1px solid #E1E8F0", borderRadius: 22, padding: "8px 24px" }}>
          <div style={{ display: "flex", gap: 16, alignItems: "center", padding: "20px 0", flexWrap: "wrap" }}>
            <span className="num">1</span>
            <div style={{ flex: 1, minWidth: 220, display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontSize: 16, fontWeight: 700 }}>Add Plato Apply to Chrome</span>
              <span style={{ fontSize: 14, color: "#4A5B73" }}>Free. Takes about 10 seconds.</span>
            </div>
            {STORE_URL ? (
              <a className="btn btn-s" href={STORE_URL} target="_blank" rel="noreferrer" style={{ height: 42, fontSize: 14 }}>
                <Puzzle size={16} />
                Add to Chrome
              </a>
            ) : (
              <Link className="btn btn-s" href="/extension" style={{ height: 42, fontSize: 14 }}>
                <Puzzle size={16} />
                Add to Chrome
              </Link>
            )}
          </div>
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", padding: "20px 0", borderTop: "1px solid #EEF2F7", flexWrap: "wrap" }}>
            <span className="num">2</span>
            <div style={{ flex: 1, minWidth: 220, display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ fontSize: 16, fontWeight: 700 }}>Open it and paste your code</span>
                <span style={{ fontSize: 14, color: "#4A5B73" }}>Click the Plato icon in Chrome&apos;s toolbar and paste the code there.</span>
              </div>
              {!pairing ? (
                <button type="button" className="btn btn-p" onClick={() => void getCode()} disabled={busy} style={{ alignSelf: "flex-start" }}>
                  {busy ? <LoaderCircle size={18} className="ob-spin" /> : <KeyRound size={18} />}
                  Get my code
                </button>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", padding: "16px 18px", borderRadius: 14, background: "#F7FAFD", border: "1px solid #E1E8F0" }}>
                    <span style={{ font: "700 32px/1 var(--ob-mono)", letterSpacing: ".14em", userSelect: "all" }}>{pairing.code}</span>
                    <button type="button" className="btn btn-p" onClick={() => void copy()} style={{ height: 42, minWidth: 136 }}>
                      {copied ? <Check size={16} /> : <Copy size={16} />}
                      {copied ? "Copied" : "Copy code"}
                    </button>
                    <button type="button" className="lnk" onClick={() => void getCode()} disabled={busy} style={{ marginLeft: "auto" }}>
                      {busy ? <LoaderCircle size={15} className="ob-spin" /> : <RefreshCw size={15} />}
                      New code
                    </button>
                  </div>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13.5, color: "#4A5B73" }}>
                    <Clock size={14} />
                    Works once, for 10 minutes.
                  </span>
                </>
              )}
              {error && (
                <span role="alert" style={{ fontSize: 13.5, color: "#B42318" }}>
                  {error}
                </span>
              )}
            </div>
          </div>
        </section>

        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <Link className="btn btn-p" href="/" style={{ height: 52, padding: "0 28px", fontSize: 16 }}>
            Continue
            <ArrowRight size={18} className="go" />
          </Link>
          <Link className="btn btn-s" href="/onboarding/profile" style={{ height: 52 }}>
            <ArrowLeft size={18} className="back" />
            Back
          </Link>
          <Link className="lnk" href="/" style={{ fontSize: 15, marginLeft: "auto" }}>
            Skip for now
          </Link>
        </div>
      </main>
    </div>
  )
}
