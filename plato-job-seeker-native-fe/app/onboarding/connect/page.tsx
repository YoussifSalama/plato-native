"use client"

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { AxiosError } from "axios"
import { ArrowLeft, ArrowRight, Check, CircleCheck, Clock, Copy, Info, KeyRound, LoaderCircle, Lock, MessageCircleQuestion, Monitor, MousePointerClick, Plug, Puzzle, RefreshCw, ShieldCheck } from "lucide-react"
import { OnboardingHeader } from "@/app/onboarding/components/onboarding-header"
import { PlatoMark } from "@/components/plato-orb"
import { askExtension, EXTENSION_IDS } from "@/components/extension-auto-link"
import { listDevices, startPairing, type ExtensionDevice, type PairingCode } from "@/lib/extension/api"

// The Chrome Web Store listing. NEXT_PUBLIC_EXTENSION_STORE_URL wins; otherwise the listing of the store id the builds share.
const STORE_URL = process.env.NEXT_PUBLIC_EXTENSION_STORE_URL || `https://chromewebstore.google.com/detail/${EXTENSION_IDS[0]}`
// "Add to Chrome" was pressed on this tab: when the person comes back, the page looks for the extension again.
// Chrome only lets a page talk to an extension that was there when the page loaded, so the first return reloads once.
const ADDED = "plato:ob-connect-added"
const POLL_MS = 3000

// Where this browser stands: a desktop Chromium browser can install Plato Apply; phones and other browsers cannot.
type Support = "ok" | "mobile" | "browser"
function browserSupport(): Support {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } }
  const ua = nav.userAgent
  const ipad = /Macintosh/.test(ua) && nav.maxTouchPoints > 1
  if (nav.userAgentData?.mobile || ipad || /Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return "mobile"
  return /Chrome\/|Chromium\//.test(ua) ? "ok" : "browser"
}
const hasRuntime = () => !!(window as unknown as { chrome?: { runtime?: { sendMessage?: unknown } } }).chrome?.runtime?.sendMessage
const reason = (e: unknown) => (e instanceof AxiosError && e.response?.status === 429 ? "Too many tries in a minute. Wait a moment and try again." : "Something went wrong. Try again in a moment.")
const noSubscribe = () => () => undefined
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`

// Step 3 of 3, "Connect Plato Apply". The page finds the extension in this browser by itself (its
// externally_connectable bridge: "installed? linked?") and watches the account's linked browsers on the server,
// so each step ticks the moment it is done: 1 Add to Chrome, 2 one-click Connect (the page makes a one-time
// code with this session and hands it to the extension), then "Connected" with the browser's name.
// A one-time code to paste stays as the fallback. Skipping is allowed: onboarding never waits on the extension.
export default function ConnectPage() {
  // Read once in the browser (null while rendering on the server).
  const support = useSyncExternalStore(noSubscribe, browserSupport, () => null)
  const addedBefore = useSyncExternalStore(noSubscribe, () => !!sessionStorage.getItem(ADDED), () => false)
  const [ext, setExt] = useState<{ installed: boolean; linked: boolean } | null>(null)
  const [devices, setDevices] = useState<ExtensionDevice[] | null>(null)
  const [addedNow, setAddedNow] = useState(false)
  const added = addedNow || addedBefore
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The fallback: a code to paste in the extension, with its countdown.
  const [useCode, setUseCode] = useState(false)
  const [pairing, setPairing] = useState<PairingCode | null>(null)
  const [left, setLeft] = useState(0)
  const [expired, setExpired] = useState(false)
  const [codeBusy, setCodeBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const checkExt = useCallback(async () => {
    const r = await askExtension({ type: "plato:status" })
    setExt({ installed: !!r?.installed, linked: !!r?.linked })
  }, [])
  const loadDevices = useCallback(() => listDevices().then(setDevices, () => undefined), [])

  const installed = !!ext?.installed
  const hasDevice = !!devices?.length
  // Linked here, but the account has no browser: the extension is signed in to another Plato account (or an old link).
  const otherAccount = installed && !!ext?.linked && devices !== null && !hasDevice
  // Connected = this account has a linked browser, unless this very browser has Plato Apply waiting to be linked.
  const connected = hasDevice && !(installed && !ext?.linked)
  const device = devices?.length ? [...devices].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] : null

  // First look: the browser, the extension, the account's linked browsers.
  useEffect(() => {
    if (support === null) return
    void loadDevices()
    if (support === "ok") void askExtension({ type: "plato:status" }).then((r) => setExt({ installed: !!r?.installed, linked: !!r?.linked }))
  }, [support, loadDevices])

  // Until connected: look again every few seconds while the tab is in front, so the steps tick by themselves
  // (the extension installed in another tab, a code pasted in the extension).
  useEffect(() => {
    if (support !== "ok" || connected) return
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return
      void checkExt()
      void loadDevices()
    }, POLL_MS)
    return () => clearInterval(t)
  }, [support, connected, checkExt, loadDevices])

  // Back from the Web Store tab: look now. If the page has no line to extensions yet, reload once to get one.
  useEffect(() => {
    if (support !== "ok" || installed) return
    const back = () => {
      if (document.visibilityState !== "visible") return
      if (!hasRuntime() && sessionStorage.getItem(ADDED) === "1") {
        sessionStorage.setItem(ADDED, "2")
        window.location.reload()
        return
      }
      void checkExt()
    }
    document.addEventListener("visibilitychange", back)
    window.addEventListener("focus", back)
    return () => {
      document.removeEventListener("visibilitychange", back)
      window.removeEventListener("focus", back)
    }
  }, [support, installed, checkExt])

  // Done: forget the "Add to Chrome" press (the code box and errors show only while not connected).
  useEffect(() => {
    if (connected) sessionStorage.removeItem(ADDED)
  }, [connected])

  const newCode = useCallback(async () => {
    setCodeBusy(true)
    setError(null)
    setCopied(false)
    try {
      const p = await startPairing()
      setLeft(Math.max(0, Math.round((new Date(p.expires_at).getTime() - Date.now()) / 1000)))
      setExpired(false)
      setPairing(p)
    } catch (e) {
      setError(reason(e))
    } finally {
      setCodeBusy(false)
    }
  }, [])

  // Countdown. At zero the code is gone: a fresh one comes by itself while the tab is in front.
  useEffect(() => {
    if (!pairing || connected) return
    const t = setInterval(() => {
      const s = Math.max(0, Math.round((new Date(pairing.expires_at).getTime() - Date.now()) / 1000))
      setLeft(s)
      if (s > 0) return
      setPairing(null)
      setExpired(true)
      setCopied(false)
      if (document.visibilityState === "visible") void newCode()
    }, 1000)
    return () => clearInterval(t)
  }, [pairing, connected, newCode])

  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  function addToChrome() {
    sessionStorage.setItem(ADDED, "1")
    setAddedNow(true)
  }
  function checkAgain() {
    if (!hasRuntime()) window.location.reload()
    else void checkExt()
  }

  // One click: a one-time code made with this session goes straight to the extension, which links itself.
  async function connect() {
    setConnecting(true)
    setError(null)
    setUseCode(false)
    setPairing(null)
    try {
      const p = await startPairing()
      const r = await askExtension({ type: "plato:pair", code: p.code })
      if (!r) setError("Plato Apply did not answer. Reload this page and try again, or use a code instead.")
      else if (!r.linked) setError("Plato Apply could not link this browser. Try again, or use a code instead.")
      else {
        setExt({ installed: true, linked: true })
        await loadDevices()
      }
    } catch (e) {
      setError(reason(e))
    } finally {
      setConnecting(false)
    }
  }

  async function copy() {
    if (!pairing) return
    try {
      await navigator.clipboard.writeText(pairing.code)
      setCopied(true)
    } catch {
      /* clipboard blocked: the code is on screen to type */
    }
  }

  const ready = support !== null && (support !== "ok" || ext !== null) && devices !== null
  const canInstall = support === "ok"

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "#F3F7FB" }}>
      <OnboardingHeader step={3} padding="16px 40px" />

      <main className="ob-pad" style={{ flex: 1, width: "100%", maxWidth: 1240, margin: "0 auto", padding: "12px 40px 48px", display: "flex", flexDirection: "column", gap: 24 }}>
        {/* Title on the left, Back and the way forward on the right: the same bar as the profile step. */}
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 24, flexWrap: "wrap" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: 640 }}>
            <h1 style={{ margin: 0, fontSize: 30, lineHeight: 1.15, fontWeight: 800, letterSpacing: "-.02em" }}>Connect Plato Apply</h1>
            <p style={{ margin: 0, fontSize: 15.5, lineHeight: 1.55, color: "#4A5B73" }}>Plato applies to jobs through its free Chrome extension. Connect it once and it applies for you from then on.</p>
          </div>
          <div className="ob-acts" style={{ display: "flex", gap: 10, flex: "none", alignItems: "center" }}>
            <Link className="btn btn-s" href="/onboarding/profile" style={{ height: 46 }}>
              <ArrowLeft size={18} className="back" />
              Back
            </Link>
            {connected || (support !== null && !canInstall) ? (
              <Link className="btn btn-p" href="/" style={{ height: 46, padding: "0 26px", fontSize: 15.5 }}>
                {connected ? "Finish" : "Continue"}
                <ArrowRight size={18} className="go" />
              </Link>
            ) : (
              <Link className="btn btn-s" href="/" style={{ height: 46 }}>
                Skip for now
              </Link>
            )}
          </div>
        </div>

        <div className="ob-split" style={{ display: "grid", gridTemplateColumns: "minmax(0,1.15fr) minmax(0,1fr)", gap: 24, alignItems: "stretch" }}>
          <section aria-labelledby="cx-h" className="cx-card cx-steps" aria-busy={!ready}>
            <h2 id="cx-h" className="sr">Connect in two steps</h2>
            {!ready ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "28px 0", color: "#4A5B73", fontSize: 14.5 }}>
                <LoaderCircle size={18} className="ob-spin" />
                Looking for Plato Apply in this browser…
              </div>
            ) : !canInstall ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "24px 0" }}>
                <span className="si">
                  <Monitor size={20} />
                </span>
                <h3 style={{ margin: 0, fontSize: 20, lineHeight: 1.25, fontWeight: 800 }}>{support === "mobile" ? "Open Plato on a computer with Chrome to connect" : "Open Plato in Google Chrome to connect"}</h3>
                <p style={{ margin: 0, fontSize: 15, lineHeight: 1.55, color: "#4A5B73" }}>
                  {support === "mobile"
                    ? "Plato Apply is a Chrome extension, so it runs on a computer, not on a phone or tablet."
                    : "Plato Apply is a Chrome extension. It works in Google Chrome and Chrome-based browsers like Edge and Brave."}{" "}
                  Finish now, then sign in to Plato there and connect it from the <Link href="/extension">Extension page</Link>.
                </p>
                {hasDevice && device && (
                  <p style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: 8, fontSize: 14, color: "#0F5E3A", fontWeight: 600 }}>
                    <CircleCheck size={16} />
                    Already connected on {device.label}.
                  </p>
                )}
              </div>
            ) : (
              <>
                <Step
                  n={1}
                  done={installed || connected}
                  title="Add Plato Apply to Chrome"
                  sub={installed ? "Installed in this browser." : connected ? `Installed${device ? ` on ${device.label}` : ""}.` : added ? "Added it? Come back to this tab and Plato spots it by itself." : "Free, from the Chrome Web Store. Takes about 10 seconds."}
                  action={
                    installed || connected ? (
                      <span className="tag-ok">
                        <Check size={15} />
                        Installed
                      </span>
                    ) : (
                      <div className="cact-row">
                        {added && (
                          <button type="button" className="btn btn-s" onClick={checkAgain} style={{ height: 44 }}>
                            <RefreshCw size={16} />
                            Check again
                          </button>
                        )}
                        <a className={`btn ${added ? "btn-s" : "btn-p"}`} href={STORE_URL} target="_blank" rel="noreferrer" onClick={addToChrome} style={{ height: 44 }}>
                          <Puzzle size={17} />
                          Add to Chrome
                        </a>
                      </div>
                    )
                  }
                />
                <Step
                  n={2}
                  done={connected}
                  idle={!installed && !connected}
                  title="Connect it to your account"
                  sub={
                    connected
                      ? `Connected${device ? ` on ${device.label}` : ""}.`
                      : installed
                        ? "One click. Your Plato login never leaves this page."
                        : "Available once Plato Apply is added."
                  }
                  action={
                    connected ? (
                      <span className="tag-ok">
                        <Check size={15} />
                        Connected
                      </span>
                    ) : !installed && useCode ? null : (
                      <button type="button" className="btn btn-p" onClick={() => void connect()} disabled={!installed || connecting || otherAccount} style={{ height: 44, minWidth: 132 }}>
                        {connecting ? <LoaderCircle size={17} className="ob-spin" /> : <Plug size={17} />}
                        {connecting ? "Connecting…" : "Connect"}
                      </button>
                    )
                  }
                >
                  {!connected && otherAccount && (
                    <p className="cx-note">
                      <Info size={16} />
                      <span>
                        Plato Apply in this browser is still linked to another Plato account, or to a link that was removed. Open it from Chrome&apos;s toolbar: a removed link clears itself; for another account choose <strong>Unlink this browser</strong>. This page then offers Connect again.
                      </span>
                    </p>
                  )}
                  {!connected && error && (
                    <p role="alert" className="ferr">
                      {error}
                    </p>
                  )}
                  {!connected && !otherAccount && (
                    <>
                      {!useCode ? (
                        <button type="button" className="lnk" onClick={() => {
                            // The code is made as soon as the person asks for it.
                            setUseCode(true)
                            void newCode()
                          }} style={{ alignSelf: "flex-start" }}>
                          <KeyRound size={15} />
                          {installed ? "Use a code instead" : "Already installed? Use a code instead"}
                        </button>
                      ) : (
                        <div className="cx-code" aria-live="polite">
                          <span style={{ fontSize: 13.5, color: "#33445C", lineHeight: 1.45 }}>Open Plato Apply from Chrome&apos;s toolbar and paste this code. It works once.</span>
                          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                            <span className="cx-code-v">{pairing ? pairing.code : codeBusy ? "····-····" : "—"}</span>
                            <button type="button" className="btn btn-s" onClick={() => void copy()} disabled={!pairing} style={{ height: 40, minWidth: 112 }}>
                              {copied ? <Check size={16} /> : <Copy size={16} />}
                              {copied ? "Copied" : "Copy"}
                            </button>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "#4A5B73", fontVariantNumeric: "tabular-nums" }}>
                              <Clock size={14} />
                              {pairing ? `Expires in ${mmss(left)}` : codeBusy ? "Making a code…" : expired ? "That code expired." : "No code yet."}
                            </span>
                            <button type="button" className="lnk" onClick={() => void newCode()} disabled={codeBusy}>
                              {codeBusy ? <LoaderCircle size={15} className="ob-spin" /> : <RefreshCw size={15} />}
                              New code
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </Step>

                {connected ? (
                  <div className="cx-done" role="status">
                    <span className="si">
                      <CircleCheck size={20} />
                    </span>
                    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                      <span style={{ fontSize: 16, fontWeight: 800, color: "#0B1B33" }}>You&apos;re all set</span>
                      <span style={{ fontSize: 14, lineHeight: 1.5, color: "#33445C" }}>
                        Plato Apply is connected{device ? ` on ${device.label}` : ""}. Press Apply on any job and Plato fills the application in Chrome, and asks you only when it needs you.
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="cx-foot">
                    <Info size={15} />
                    <span>
                      Not now? You can skip, but Plato can&apos;t apply for you until Plato Apply is connected. Connect any time from the <Link href="/extension">Extension page</Link>.
                    </span>
                  </p>
                )}
              </>
            )}
          </section>

          <aside aria-labelledby="why-h" className="cx-card cx-why">
            <div className="tb" aria-hidden="true">
              <div className="tb-bar">
                <span className="tb-dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="tb-url">
                  <Lock size={11} />
                  careers.company.com/apply
                </span>
                <span className="tb-ico">
                  <Puzzle size={15} />
                </span>
                <span className="tb-ico on">
                  <PlatoMark size={20} />
                </span>
              </div>
              <div className="tb-page">
                {["Full name", "Email", "Notice period"].map((f) => (
                  <span key={f} className="tb-f">
                    <span>{f}</span>
                    <Check size={13} />
                  </span>
                ))}
                <span className="tb-cap">Plato Apply sits in Chrome&apos;s toolbar and fills the form on the company&apos;s own site.</span>
              </div>
            </div>
            <h2 id="why-h" style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
              What it does for you
            </h2>
            <ul className="why">
              <Why icon={<MousePointerClick size={18} />} title="Applies for you, in your browser" text="It fills each application from your profile and documents, on the job's own site." />
              <Why icon={<MessageCircleQuestion size={18} />} title="Asks only when it needs you" text="A question your profile can't answer, a CAPTCHA or a login: it stops and asks." />
              <Why icon={<ShieldCheck size={18} />} title="Only on the jobs you choose" text="It works only in tabs Plato opens for an application, never in your other tabs." />
            </ul>
          </aside>
        </div>
      </main>
    </div>
  )
}

function Step({ n, done, idle, title, sub, action, children }: { n: number; done: boolean; idle?: boolean; title: string; sub: string; action: ReactNode; children?: ReactNode }) {
  return (
    <div className={`cstep${done ? " done" : ""}${idle ? " idle" : ""}`}>
      <span className={`num${done ? " fin-n" : ""}`} aria-hidden="true">
        {done ? <Check size={16} /> : n}
      </span>
      <div className="cbody">
        <span className="ctitle">
          {title}
          <span className="sr">{done ? " (done)" : ""}</span>
        </span>
        <span className="csub">{sub}</span>
        {children}
      </div>
      <div className="cact">{action}</div>
    </div>
  )
}

function Why({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <li>
      <span className="si">{icon}</span>
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: "#0B1B33" }}>{title}</span>
        <span style={{ fontSize: 13.5, lineHeight: 1.45, color: "#4A5B73" }}>{text}</span>
      </span>
    </li>
  )
}
