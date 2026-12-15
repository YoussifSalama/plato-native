"use client"

import { Suspense, useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { AxiosError } from "axios"
import { UserAvatar } from "@/components/user-avatar"
import { changePassword, getMe, logout, removePhoto, reportUserChanged, requestAccountDelete, updateMe, uploadPhoto, type AuthUser } from "@/lib/auth/api"
import { analyzeProfile, getProfile, listDocuments, replaceDocument, uploadDocument } from "@/lib/documents/api"
import type { JobSeekerDocument, JobSeekerProfile } from "@/lib/documents/schema"
import { listDevices, removeAllDevices, type ExtensionDevice } from "@/lib/extension/api"
import { formatTokens, getTokenPrices, getTokens, reportTokensChanged, startCheckout, type TokenAccount, type TokenMove, type TokenPrices } from "@/lib/credits/api"
import { getAbout, getProfileAnswers, saveAbout, saveEmailMe, saveProfileAnswers, type About } from "@/lib/preferences/api"
import type { ProfileAnswersState } from "@/lib/preferences/schema"
import { ANSWER_GROUPS, ANSWER_TOTAL, answeredCount, missingOf, requiredMissing, strengthOf, strengthSteps, type Step } from "@/lib/profile-strength"
import { GRAD_YEARS, birthRange } from "@/app/onboarding/profile/questions"
import { DateSelect, isFullDate } from "@/components/date-select"

// Design board 4c "Profile: your profile and settings": a side bar of five sections (About you, Your CV,
// Form answers, Plan and tokens, Settings) and Sign out, with Profile strength at the top. Every text,
// size and colour is the board's; the board's own CSS is .pb-prof in board.css.

const SECTIONS = ["about", "cv", "answers", "plan", "settings"] as const
type Sec = (typeof SECTIONS)[number]
// Links from before the redesign (?tab=resumes, ?tab=documents ...) open the section that holds them now.
const OLD_TABS: Record<string, Sec> = { resumes: "cv", documents: "cv", experience: "about", looking: "about" }
type Modal = "" | "preview" | "pw" | "email" | "top" | "confirm"
type Confirm = "signout" | "disconnect" | "delete"

const P = {
  user: "M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10",
  cv: ["M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "M14 3v6h6M9 13h6M9 17h4"],
  answers: ["M9 11l3 3 8-8", "M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"],
  settings: "M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1",
  signout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  upload: "M12 15V3M7 8l5-5 5 5M5 21h14",
  file: ["M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "M14 3v6h6"],
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z",
  check: "M20 6 9 17l-5-5",
  x: "M18 6 6 18M6 6l12 12",
  mail: "m3 7 9 6 9-6",
  chrome: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M21.2 8H12M3.9 6.1 8.5 14M10.9 21.9 15.5 14",
  coin: "M15.5 9.5a6 6 0 1 1-6 6",
}
function Svg({ d, style, children }: { d?: string | readonly string[]; style?: CSSProperties; children?: ReactNode }) {
  return (
    <svg className="ico" style={style} aria-hidden="true" viewBox="0 0 24 24">
      {children}
      {(d === undefined ? [] : typeof d === "string" ? [d] : d).map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  )
}
const CoinIco = () => (
  <Svg d={P.coin}>
    <circle cx="9" cy="9" r="6" />
  </Svg>
)

// Questions Form answers can answer in a line ("Answer"); the rest open the full form at their group.
// The box gets the answer's input type; the server checks the same rules as the full form. Only
// optional questions offer "I don't have one" (required ones can't be skipped).
const INLINE: Partial<Record<string, { ph: string; skip: boolean; type?: "url" | "date" | "number" }>> = {
  site: { ph: "Portfolio link, e.g. https://behance.net/raef", skip: true, type: "url" },
  linkedin: { ph: "LinkedIn link, e.g. https://linkedin.com/in/you", skip: true, type: "url" },
  cur: { ph: "Current salary, e.g. 30000 EGP a month", skip: true },
  grad: { ph: "Graduation year, e.g. 2024", skip: false, type: "number" },
  pay: { ph: "Expected salary, e.g. 4500 USD a month", skip: false },
  dob: { ph: "Date of birth", skip: false, type: "date" },
}
const editAnswers = (focus?: string | null) => `/onboarding/profile?return=${encodeURIComponent("/profile?tab=answers")}${focus ? `&focus=${focus}` : ""}`

const msg = (e: unknown, fallback = "Something went wrong. Try again.") => (e instanceof Error && e.message ? e.message : fallback)
const mon = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })
const year = (iso: string | null) => (iso ? String(new Date(iso).getFullYear()) : "")
const PHOTO_MAX = 5 * 1024 * 1024
const signed = (n: number) => {
  const a = Math.abs(n)
  const t = a < 10 && !Number.isInteger(a) ? a.toFixed(1) : formatTokens(a)
  return (n >= 0 ? "+" : "−") + t
}
const when = (iso: string) => {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? `Today, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : mon(iso)
}
const plural = (n: number, one: string, many = `${one}s`) => `${formatTokens(n)} ${n === 1 ? one : many}`

type Draft = { name: string; headline: string; phone: string; city: string; linkedin: string; website: string; contactEmail: string; whatsapp: string }

function ProfileContent() {
  const router = useRouter()
  const params = useSearchParams()
  const raw = params.get("tab") ?? "about"
  const sec: Sec = (SECTIONS as readonly string[]).includes(raw) ? (raw as Sec) : (OLD_TABS[raw] ?? "about")
  const go = (k: Sec, extra = "") => router.replace(k === "about" && !extra ? "/profile" : `/profile?tab=${k}${extra}`, { scroll: false })

  const [user, setUser] = useState<AuthUser | null>(null)
  const [about, setAbout] = useState<About | null>(null)
  const [d, setD] = useState<Draft>({ name: "", headline: "", phone: "", city: "", linkedin: "", website: "", contactEmail: "", whatsapp: "" })
  const [ans, setAns] = useState<ProfileAnswersState | null>(null)
  const [docs, setDocs] = useState<JobSeekerDocument[] | null>(null)
  const [profile, setProfile] = useState<JobSeekerProfile | null>(null)
  const [devices, setDevices] = useState<ExtensionDevice[] | null>(null)
  const [acc, setAcc] = useState<TokenAccount | null>(null)
  const [prices, setPrices] = useState<TokenPrices | null>(null)
  const [emailMe, setEmailMe] = useState(true)

  const [modal, setModal] = useState<Modal>("")
  const [confirm, setConfirm] = useState<Confirm>("signout")
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState("")
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const say = useCallback((m: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast(m)
    toastTimer.current = setTimeout(() => setToast(""), 2400)
  }, [])

  const [answering, setAnswering] = useState<number | null>(null)
  const [ansDraft, setAnsDraft] = useState("")
  const [pw1, setPw1] = useState("")
  const [pw2, setPw2] = useState("")
  const [pwErr, setPwErr] = useState("")
  const [pack, setPack] = useState(1)
  const photoInput = useRef<HTMLInputElement>(null)
  const cvInput = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  const fillDraft = (u: AuthUser, a: About) => setD({ name: u.full_name, phone: u.phone, headline: a.headline, city: a.city, linkedin: a.linkedin, website: a.website, contactEmail: a.contact_email, whatsapp: a.whatsapp })
  useEffect(() => {
    Promise.all([getMe(), getAbout()])
      .then(([u, a]) => {
        setUser(u)
        setAbout(a)
        setEmailMe(a.email_me)
        fillDraft(u, a)
      })
      .catch(() => undefined)
    getProfileAnswers().then(setAns).catch(() => undefined)
    listDocuments().then(setDocs).catch(() => setDocs([]))
    getProfile().then(setProfile).catch(() => undefined)
    listDevices().then(setDevices).catch(() => setDevices([]))
    getTokens(3).then(setAcc).catch(() => undefined)
    getTokenPrices().then(setPrices).catch(() => undefined)
  }, [])

  const cv = docs?.find((x) => x.type === "CV_RESUME") ?? null
  // A new CV is read in the background: check until it is ready, then Plato reads it into the profile.
  const reading = !!cv && cv.status !== "READY" && cv.status !== "FAILED"
  const readFor = useRef<string | null>(null)
  useEffect(() => {
    if (!reading) return
    const t = setInterval(() => listDocuments().then(setDocs).catch(() => undefined), 2500)
    return () => clearInterval(t)
  }, [reading])
  useEffect(() => {
    if (!cv || cv.status !== "READY" || readFor.current !== "new") return
    readFor.current = cv.id
    analyzeProfile()
      .then((r) => setProfile(r.profile))
      .catch(() => undefined)
  }, [cv])

  // Opened from the strength strip or the shell's hint: ?answer=1 opens the first question to answer, ?connect=email the email dialog.
  const firstAnswerable = ans ? ANSWER_GROUPS.findIndex((g) => missingOf(ans, g).length > 0) : -1
  const wantAnswer = params.get("answer") === "1"
  // Each new ?connect=email (the strip's or the shell's "Connect your email") opens the dialog once.
  const connect = params.get("connect")
  const [seenConnect, setSeenConnect] = useState<string | null>(null)
  if (connect !== seenConnect) {
    setSeenConnect(connect)
    if (connect === "email") setModal("email")
  }
  useEffect(() => {
    if (wantAnswer && firstAnswerable >= 0) startAnswer(firstAnswerable)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the answers arrive
  }, [wantAnswer, firstAnswerable >= 0])

  const closeModal = () => setModal("")
  useEffect(() => {
    if (!modal) return
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setModal("")
    document.addEventListener("keydown", esc)
    return () => document.removeEventListener("keydown", esc)
  }, [modal])

  // ---- strength
  const chromeOn = !!devices?.length
  const steps = strengthSteps({ hasCv: !!cv, answers: ans, emailConnected: false, chromeLinked: chromeOn })
  const strength = strengthOf(steps)
  const strengthColor = strength === 100 ? "#19A463" : "#0A57B8"
  const runStep = (s: Step) => {
    if (s.id === "cv") return go("cv")
    if (s.id === "answers") {
      go("answers")
      if (firstAnswerable >= 0) startAnswer(firstAnswerable)
      return
    }
    go("settings")
    if (s.id === "email") setModal("email")
  }

  // ---- about you
  const saveAll = async () => {
    if (!user || busy) return
    setBusy(true)
    try {
      let u = user
      if (d.name !== user.full_name || d.phone !== user.phone) {
        u = { ...user, ...(await updateMe({ full_name: d.name, phone: d.phone })) }
        setUser(u)
        reportUserChanged(u)
      }
      const a = await saveAbout({ headline: d.headline, city: d.city, linkedin: d.linkedin, website: d.website, contact_email: d.contactEmail, whatsapp: d.whatsapp })
      setAbout(a)
      fillDraft(u, a)
      say("Your details are saved")
    } catch (e) {
      say(msg(e))
    } finally {
      setBusy(false)
    }
  }
  const pickPhoto = async (file: File) => {
    if (!user) return
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return say("Choose a JPG or PNG image.")
    if (file.size > PHOTO_MAX) return say("That image is over 5 MB. Choose a smaller one.")
    try {
      const u = { ...user, ...(await uploadPhoto(file)) }
      setUser(u)
      reportUserChanged(u)
      setAns((s) => (s ? { ...s, answers: { ...s.answers, photo: true } } : s))
      say("Photo added")
    } catch (e) {
      say(msg(e))
    }
  }
  const dropPhoto = async () => {
    if (!user) return
    try {
      const u = { ...user, ...(await removePhoto()) }
      setUser(u)
      reportUserChanged(u)
      setAns((s) => (s ? { ...s, answers: { ...s.answers, photo: false } } : s))
      say("Photo removed")
    } catch (e) {
      say(msg(e))
    }
  }

  // ---- your CV
  const pickCv = async (file: File) => {
    setModal("")
    try {
      // No replacements left: a new CV starts a new batch, which Plato reads from scratch.
      const doc = cv && cv.remaining_replacements !== 0 ? await replaceDocument(cv.id, file) : await uploadDocument(file, "CV_RESUME")
      readFor.current = "new"
      setDocs((prev) => [...(prev ?? []).filter((x) => x.id !== doc.id && x.type !== "CV_RESUME"), doc])
      say("New CV uploaded. Plato is reading it.")
    } catch (e) {
      say(msg(e, "Upload failed"))
    }
  }
  const onDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault()
    setOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f) void pickCv(f)
  }
  const pages = cv?.page_count ? ` · ${cv.page_count} page${cv.page_count === 1 ? "" : "s"}` : ""
  const cvUpdated = !cv ? "" : reading ? `Uploaded just now${pages}` : `Uploaded ${cv.updated_at ? mon(cv.updated_at) : cv.created_at ? mon(cv.created_at) : ""}${pages}`
  const exps = (profile?.experiences ?? []).map((x) => ({ id: x.id, title: x.title, company: x.company, years: [year(x.start_date), x.end_date ? year(x.end_date) : "now"].filter(Boolean).join(" – ") }))
  const edu = profile?.educations?.[0]

  // ---- form answers
  const ansCount = ans ? answeredCount(ans) : 0
  const reqLeft = ans ? requiredMissing(ans).length : 0
  const ansColor = ansCount === ANSWER_TOTAL ? "#19A463" : "#0A57B8"
  const inlineOf = (gi: number) => {
    // Required ones first.
    const miss = ans ? [...missingOf(ans, ANSWER_GROUPS[gi])].sort((a, b) => Number(!!b.req) - Number(!!a.req)) : []
    const q = miss.find((m) => INLINE[m.k])
    return q ? { ...q, ...INLINE[q.k]! } : null
  }
  function startAnswer(gi: number) {
    if (!inlineOf(gi)) return router.push(editAnswers(ANSWER_GROUPS[gi].focus))
    setAnswering(gi)
    setAnsDraft("")
  }
  const writeAnswer = async (value: string | null) => {
    if (!ans || answering === null || busy) return
    const q = inlineOf(answering)
    if (!q) return
    setBusy(true)
    try {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- changed through their own APIs
      const { wish, photo, ...rest } = ans.answers
      const skipped = value === null ? [...new Set([...(ans.skipped ?? []), q.k])] : (ans.skipped ?? []).filter((k) => k !== q.k)
      const next = await saveProfileAnswers({ answers: { ...rest, [q.k]: value ?? "" }, confirm: false, skipped })
      const merged = { ...next, answers: { ...next.answers, photo: ans.answers.photo } }
      setAns(merged)
      setAnswering(null)
      const done = answeredCount(merged)
      say(value === null ? "Got it. Plato will leave that field empty." : done === ANSWER_TOTAL ? `Answer saved. All ${ANSWER_TOTAL} done.` : "Answer saved.")
    } catch (e) {
      say(msg(e))
    } finally {
      setBusy(false)
    }
  }

  // ---- plan and tokens
  const planLabel = acc ? (prices?.plans[acc.plan]?.label ?? acc.plan[0].toUpperCase() + acc.plan.slice(1)) : ""
  const bought = acc ? Math.min(acc.topup, acc.balance) : 0
  const tokensNote = acc ? `${formatTokens(acc.balance - bought)} this month${bought > 0 ? ` + ${formatTokens(bought)} bought` : ""}` : ""
  const usage = acc?.usage
  const pct = (n: number) => (acc && acc.monthly > 0 ? `${Math.min(100, (n / acc.monthly) * 100)}%` : "0%")
  const usageRows = usage
    ? [
        { what: "Tailored CVs", count: plural(usage.tailored.count, "CV"), amt: usage.tailored.tokens, color: "#0A57B8" },
        { what: "Applications filled and sent", count: plural(usage.applied.count, "application"), amt: usage.applied.tokens, color: "#4FA3E8" },
        { what: "Answers Plato wrote", count: plural(usage.answers.count, "answer"), amt: usage.answers.tokens, color: "#9CC7F2" },
      ]
    : []
  const activityOf = (m: TokenMove) => ({
    what: m.kind === "topup" ? `Top up · ${formatTokens(m.amount)} tokens` : m.kind === "grant" && m.label === "Monthly tokens" ? `Monthly refill · ${planLabel} plan` : m.label,
    when: when(m.at),
    amt: signed(m.amount),
    cls: m.amount > 0 ? "c-plus" : "",
  })
  const packs = prices
    ? Object.entries(prices.topups)
        .sort(([, a], [, b]) => a.tokens - b.tokens)
        .map(([key, p], _, all) => {
          const per = (p.priceUsd / p.tokens) * 1000
          const base = (all[0][1].priceUsd / all[0][1].tokens) * 1000
          const save = Math.round((1 - per / base) * 100)
          return { key, amount: formatTokens(p.tokens), price: `$${p.priceUsd}`, per: `$${per.toFixed(2)} per 1,000`, save: save > 0 ? `Save ${save}%` : "" }
        })
    : []
  const pk = packs[Math.min(pack, packs.length - 1)]
  const buy = async () => {
    if (!pk || busy) return
    setBusy(true)
    try {
      const { url } = await startCheckout({ pack: pk.key })
      window.location.assign(url)
    } catch (e) {
      const code = e instanceof AxiosError ? (e.response?.data as { code?: string } | undefined)?.code : undefined
      setModal("")
      // No online payment yet: the request is recorded and the Plato team sets it up by email (board 4d's note).
      say(code === "payments_unavailable" ? "Request sent. The Plato team will email you to set it up." : "Could not start the payment. Try again.")
      reportTokensChanged()
    } finally {
      setBusy(false)
    }
  }

  // ---- settings
  const savePw = async () => {
    if (!pw1) return setPwErr("Enter your current password.")
    if (pw2.length < 8) return setPwErr("Your new password needs at least 8 characters.")
    setBusy(true)
    try {
      await changePassword(pw1, pw2)
      setModal("")
      setPw1("")
      setPw2("")
      setPwErr("")
      say("Password changed")
    } catch (e) {
      setPwErr(msg(e))
    } finally {
      setBusy(false)
    }
  }
  const toggleEmail = async () => {
    const next = !emailMe
    setEmailMe(next)
    try {
      await saveEmailMe(next)
      say(next ? "Emails turned on" : "Emails turned off")
    } catch (e) {
      setEmailMe(!next)
      say(msg(e))
    }
  }
  // Reading replies needs Gmail / Outlook access Plato doesn't have yet.
  const connectEmail = (which: string) => {
    setModal("")
    say(`Connecting ${which} isn't open yet. It's coming soon.`)
  }
  const confirms: Record<Confirm, { title: string; text: string; btn: string; cls: string; go: () => Promise<void> }> = {
    signout: {
      title: "Sign out of Plato?",
      text: "Plato Apply stops applying until you sign back in.",
      btn: "Sign out",
      cls: "btn-p",
      go: async () => {
        await logout()
        window.location.assign("/login")
      },
    },
    disconnect: {
      title: "Disconnect Chrome?",
      text: "Plato won't be able to apply for you until you connect again.",
      btn: "Disconnect",
      cls: "btn-d",
      go: async () => {
        await removeAllDevices()
        setDevices([])
        setModal("")
        say("Chrome disconnected")
      },
    },
    delete: {
      title: "Delete your account?",
      text: "This removes your profile, CV, answers and application history. It can't be undone.",
      btn: "Delete account",
      cls: "btn-d",
      go: async () => {
        const r = await requestAccountDelete()
        setModal("")
        say(r.sent ? "Request received. We'll email you to confirm." : "We couldn't send the email right now. Try again in a little while.")
      },
    },
  }
  const cf = confirms[confirm]
  const runConfirm = async () => {
    if (busy) return
    setBusy(true)
    try {
      await cf.go()
    } catch (e) {
      setModal("")
      say(msg(e))
    } finally {
      setBusy(false)
    }
  }
  const openConfirm = (c: Confirm) => {
    setConfirm(c)
    setModal("confirm")
  }

  const initial = (d.name.trim()[0] || user?.email[0] || "").toUpperCase()
  const avatar = (size: number, font: number) =>
    user?.has_photo ? (
      <UserAvatar user={user} className="av size-full bg-[#0B1B33] font-extrabold" />
    ) : (
      <span aria-hidden="true" className="av" style={{ width: size, height: size, fontSize: font }}>
        {initial}
      </span>
    )
  const sized = (size: number, font: number) => <span style={{ width: size, height: size, fontSize: font, flex: "none", display: "inline-flex" }}>{avatar(size, font)}</span>
  const navItem = (k: Sec, label: string, icon: ReactNode) => (
    <button type="button" className={`pi${sec === k ? " on" : ""}`} aria-current={sec === k ? "page" : "false"} onClick={() => (setModal(""), go(k))}>
      {icon}
      {label}
    </button>
  )
  const closeX = (
    <button type="button" className="iconbtn" style={{ width: 36, height: 36 }} aria-label="Close" onClick={closeModal}>
      <Svg d={P.x} style={{ width: 16, height: 16 }} />
    </button>
  )
  const field = (id: string, label: ReactNode, k: keyof Draft, type = "text", ph?: string) => (
    <div className="fl">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="inp" type={type} placeholder={ph} value={d[k]} onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} />
    </div>
  )
  const opt = <span style={{ fontWeight: 500, color: "#6A7A90" }}>(optional)</span>

  return (
    <div className="pb pb-prof pb-fill pb-pad" style={{ flex: 1, minHeight: 0, padding: "16px 32px 20px", display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
      <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => (e.target.files?.[0] && void pickPhoto(e.target.files[0]), (e.target.value = ""))} />
      <input ref={cvInput} type="file" accept=".pdf,.docx" hidden onChange={(e) => (e.target.files?.[0] && void pickCv(e.target.files[0]), (e.target.value = ""))} />

      <div className="pb-top" style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: "-.02em" }}>Profile</h1>
          <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73" }}>Your profile and settings, all in one place.</p>
        </div>
        <div className="sstrip">
          <div style={{ width: 190, display: "flex", flexDirection: "column", gap: 7 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span style={{ fontSize: 14, fontWeight: 800 }}>Profile strength</span>
              <span style={{ fontSize: 14, fontWeight: 800, color: strengthColor }}>{strength}%</span>
            </div>
            <span aria-hidden="true" style={{ height: 6, borderRadius: 3, background: "#E1E8F0", overflow: "hidden" }}>
              <span style={{ display: "block", width: `${strength}%`, height: "100%", background: strengthColor, borderRadius: 3 }} />
            </span>
          </div>
          {steps
            .filter((s) => !s.ok)
            .map((s) => (
              <button key={s.id} type="button" className="btn btn-s" style={{ height: 40, fontSize: 13.5, padding: "0 14px" }} onClick={() => runStep(s)}>
                <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: "#0A57B8" }} />
                {s.cta}
              </button>
            ))}
          {strength === 100 && <span style={{ fontSize: 13.5, padding: "8px 12px" }}>✓ Plato has everything it needs</span>}
        </div>
      </div>

      <div className="pb-split" style={{ flex: 1, minHeight: 0, display: "flex", gap: 18 }}>
        <nav className="pn" style={{ flex: "0 0 264px", width: 264, minWidth: 0 }} aria-label="Profile sections">
          <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "4px 6px 12px", borderBottom: "1px solid #EEF2F7", marginBottom: 8 }}>
            {sized(44, 16)}
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={{ fontSize: 15, fontWeight: 800, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{d.name}</span>
              <span style={{ fontSize: 12.5, color: "#4A5B73", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{d.headline}</span>
            </div>
          </div>
          {navItem("about", "About you", <Svg d={P.user} />)}
          {navItem("cv", "Your CV", <Svg d={P.cv} />)}
          {navItem("answers", "Form answers", <Svg d={P.answers} />)}
          {navItem("plan", "Plan and tokens", <CoinIco />)}
          {navItem(
            "settings",
            "Settings",
            <Svg d={P.settings}>
              <circle cx="12" cy="12" r="3" />
            </Svg>,
          )}
          <button type="button" className="pi pb-signout" style={{ marginTop: "auto", color: "#B42318" }} onClick={() => openConfirm("signout")}>
            <Svg d={P.signout} />
            Sign out
          </button>
        </nav>

        <section className="pg2" aria-live="polite">
          {sec === "about" && (
            <div className="body">
              <div className="hd">
                <div className="ht">
                  <h2>About you</h2>
                  <p>Your details. They go on every application Plato sends.</p>
                </div>
                <button type="button" className="btn btn-p" style={{ height: 42 }} disabled={!user || !about || busy} onClick={() => void saveAll()}>
                  Save changes
                </button>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "16px 18px", borderRadius: 16, border: "1px solid #E8EEF5", background: "#FBFCFE" }}>
                {sized(72, 26)}
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontSize: 15, fontWeight: 700 }}>Profile photo</span>
                  <span style={{ fontSize: 13, color: "#4A5B73" }}>{user?.has_photo ? "Looking good. Plato adds it only where a form asks for one." : "Some Gulf forms ask for one. JPG or PNG, up to 5 MB."}</span>
                </div>
                {user?.has_photo && (
                  <button type="button" className="lk" style={{ color: "#B42318", marginRight: 6 }} onClick={() => void dropPhoto()}>
                    Remove
                  </button>
                )}
                <button type="button" className="btn btn-s" style={{ height: 40 }} onClick={() => photoInput.current?.click()}>
                  <Svg d={P.upload} style={{ width: 16, height: 16 }} />
                  {user?.has_photo ? "Change photo" : "Upload photo"}
                </button>
              </div>
              <div className="pb-g2" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "22px 20px" }}>
                {field("f-name", "Full name", "name")}
                {field("f-head", "Headline", "headline")}
                {field("f-phone", "Phone", "phone", "tel")}
                {field("f-city", "City", "city")}
                {field("f-li", "LinkedIn", "linkedin")}
                {field("f-web", <>Portfolio or website {opt}</>, "website", "text", "e.g. behance.net/raef")}
                {field("f-cmail", "Email employers see", "contactEmail", "email")}
                {field("f-wa", <>WhatsApp {opt}</>, "whatsapp", "tel", "Same as phone")}
              </div>
            </div>
          )}

          {sec === "cv" && (
            <div className="body">
              <div className="hd">
                <div className="ht">
                  <h2>Your CV</h2>
                  <p>Plato tailors this CV for every job you apply to.</p>
                </div>
              </div>
              {cv && (
                <div className="cvfile">
                  <span className="cvi" aria-hidden="true">
                    <Svg d={P.file} style={{ width: 24, height: 24 }} />
                    <span>{/\.docx?$/i.test(cv.name ?? "") ? "DOC" : "PDF"}</span>
                  </span>
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontSize: 16, fontWeight: 800, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{cv.name ?? "Your CV"}</span>
                    <span style={{ fontSize: 13.5, color: "#4A5B73" }}>{cvUpdated}</span>
                  </div>
                  <button type="button" className="btn btn-s" style={{ height: 42 }} onClick={() => setModal("preview")}>
                    <Svg d={P.eye} style={{ width: 16, height: 16 }}>
                      <circle cx="12" cy="12" r="3" />
                    </Svg>
                    View
                  </button>
                </div>
              )}
              <button
                type="button"
                className={`drop${over ? " over" : ""}`}
                onClick={() => cvInput.current?.click()}
                onDragOver={(e) => (e.preventDefault(), setOver(true))}
                onDragLeave={() => setOver(false)}
                onDrop={onDrop}
              >
                <span className="dri" aria-hidden="true">
                  <Svg d={P.upload} style={{ width: 26, height: 26 }} />
                </span>
                <span style={{ fontSize: 17, fontWeight: 800, color: "#0B1B33" }}>{cv ? "Upload a new CV" : "Upload your CV"}</span>
                <span style={{ fontSize: 14, color: "#4A5B73" }}>Drag a PDF or Word file here, or click to choose one.</span>
                <span style={{ fontSize: 13, color: "#6A7A90" }}>{cv ? "It replaces your current CV. Plato reads it in a few seconds." : "Plato reads it in a few seconds."}</span>
              </button>
            </div>
          )}

          {sec === "answers" && (
            <div className="body">
              <div className="hd">
                <div className="ht">
                  <h2>Form answers</h2>
                  <p>Answer once. Plato uses these to fill every application form.</p>
                </div>
                <Link className="btn btn-s" href={editAnswers()} style={{ height: 42 }}>
                  Edit answers
                </Link>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 18px", borderRadius: 14, background: "#F7FAFE", border: "1px solid #DCE8F7" }}>
                <span style={{ fontSize: 28, fontWeight: 800, color: ansColor }}>{ansCount}</span>
                <span style={{ flex: 1, fontSize: 14.5, fontWeight: 600, color: "#33445C" }}>
                  of {ANSWER_TOTAL} questions answered
                  {reqLeft > 0 && <span style={{ color: "#B42318", fontWeight: 700 }}> · {reqLeft} required need{reqLeft === 1 ? "s" : ""} an answer</span>}
                </span>
                <span aria-hidden="true" style={{ width: 220, maxWidth: "35%", height: 8, borderRadius: 4, background: "#E1E8F0", overflow: "hidden" }}>
                  <span style={{ display: "block", width: `${(ansCount / ANSWER_TOTAL) * 100}%`, height: "100%", background: ansColor, borderRadius: 4 }} />
                </span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {ANSWER_GROUPS.map((g, gi) => {
                  const miss = ans ? missingOf(ans, g) : []
                  const has = miss.length > 0
                  // Required ones left read "needs an answer" (onboarding finished before they were required).
                  const need = miss.filter((m) => m.req)
                  const opt = miss.filter((m) => !m.req)
                  const q = answering === gi ? inlineOf(gi) : null
                  return (
                    <div key={g.name} className="grow">
                      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                        <span className={`gc${has ? " part" : ""}`} aria-hidden="true">
                          {!has && <Svg d={P.check} style={{ width: 12, height: 12, strokeWidth: 3 }} />}
                        </span>
                        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
                          <span style={{ fontSize: 15, fontWeight: 700 }}>{g.name}</span>
                          {need.length > 0 && (
                            <span style={{ fontSize: 12.5, color: "#B42318", fontWeight: 700 }}>
                              {need.length === 1 ? "Needs an answer" : `${need.length} need an answer`}: {need.map((m) => m.name).join(", ")}
                            </span>
                          )}
                          <span style={{ fontSize: 12.5, color: opt.length && !need.length ? "#0A57B8" : "#4A5B73", fontWeight: opt.length && !need.length ? 700 : 500 }}>{opt.length ? `${opt.length} optional left: ${opt.map((m) => m.name).join(", ")}` : need.length ? "" : g.sub}</span>
                        </div>
                        <span style={{ fontSize: 13.5, color: "#4A5B73", whiteSpace: "nowrap" }}>
                          {g.keys.length - miss.length} of {g.keys.length}
                        </span>
                        {has && (
                          <button type="button" className="btn btn-p" style={{ height: 34, padding: "0 14px", fontSize: 13 }} onClick={() => startAnswer(gi)}>
                            Answer
                          </button>
                        )}
                        <Link className="lk" href={editAnswers(g.focus)}>
                          Edit
                        </Link>
                      </div>
                      {q && (
                        <div style={{ display: "flex", gap: 8, padding: "10px 0 0 40px" }}>
                          {q.type === "date" ? (
                            <DateSelect label={q.name[0].toUpperCase() + q.name.slice(1)} value={ansDraft} onChange={setAnsDraft} {...birthRange()} classNames={{ day: "h-[38px]", month: "h-[38px]", year: "h-[38px]" }} />
                          ) : (
                            <input
                              className="inp"
                              style={{ height: 38 }}
                              placeholder={q.ph}
                              type={q.type}
                              {...(q.type === "number" && { min: GRAD_YEARS.min, max: GRAD_YEARS.max, step: 1 })}
                              value={ansDraft}
                              autoFocus
                              onChange={(e) => setAnsDraft(e.target.value)}
                              onKeyDown={(e) => e.key === "Enter" && ansDraft.trim() && void writeAnswer(ansDraft.trim())}
                              aria-label={q.name[0].toUpperCase() + q.name.slice(1)}
                            />
                          )}
                          <button type="button" className="btn btn-p" style={{ height: 38, padding: "0 14px", fontSize: 13 }} disabled={busy || (q.type === "date" && !isFullDate(ansDraft))} onClick={() => ansDraft.trim() && void writeAnswer(ansDraft.trim())}>
                            Save
                          </button>
                          {q.skip && (
                            <button type="button" className="btn btn-s" style={{ height: 38, padding: "0 14px", fontSize: 13 }} disabled={busy} onClick={() => void writeAnswer(null)}>
                              I don&apos;t have one
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              <span style={{ marginTop: "auto", fontSize: 13, color: "#4A5B73" }}>{ansCount === ANSWER_TOTAL ? "All answered. Plato can fill almost any form without asking you." : 'Plato always writes cover letters and answers "Why us?" questions for you.'}</span>
            </div>
          )}

          {sec === "settings" && (
            <div className="body">
              <div className="hd">
                <div className="ht">
                  <h2>Settings</h2>
                  <p>How you sign in, and what Plato is connected to.</p>
                </div>
              </div>
              <span style={{ fontSize: 15, fontWeight: 800 }}>Sign-in</span>
              <div className="pb-g2" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "14px 18px" }}>
                <div className="fl">
                  <label htmlFor="f-email">Email</label>
                  {/* ponytail: changing the sign-in email needs the password and a link to the new address (POST /auth/change-email); the board has no place for that yet. */}
                  <input id="f-email" className="inp" type="email" value={user?.email ?? ""} readOnly />
                </div>
                <div className="fl">
                  <span className="flab">Password</span>
                  <button type="button" className="inp pwb" onClick={() => (setPw1(""), setPw2(""), setPwErr(""), setModal("pw"))}>
                    <span style={{ letterSpacing: ".2em", color: "#4A5B73" }}>••••••••</span>
                    <span style={{ color: "#0A57B8", fontWeight: 700, fontSize: 13.5 }}>Change</span>
                  </button>
                </div>
              </div>
              <span style={{ fontSize: 15, fontWeight: 800, paddingTop: 12, borderTop: "1px solid #EEF2F7" }}>Connected</span>
              <div className="erow">
                <span aria-hidden="true" className="eic">
                  <Svg d={P.mail} style={{ width: 18, height: 18 }}>
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                  </Svg>
                </span>
                <div className="rt">
                  <span className="rtl">Connect your email</span>
                  <span>So Plato can read employer replies and sign-in codes, and never stop to wait for you.</span>
                </div>
                <button type="button" className="btn btn-p" style={{ height: 40 }} onClick={() => setModal("email")}>
                  Connect email
                </button>
              </div>
              <div className={`erow${chromeOn ? " on" : ""}`}>
                <span aria-hidden="true" className="eic">
                  <Svg d={P.chrome} style={{ width: 18, height: 18 }}>
                    <circle cx="12" cy="12" r="4" />
                  </Svg>
                </span>
                <div className="rt">
                  <span className="rtl">{chromeOn ? "Plato Apply in Chrome" : "Plato Apply is not connected"}</span>
                  <span>{chromeOn ? `Connected on ${mon(devices![devices!.length - 1].created_at)} · fills and sends your applications` : "Plato can't apply until you connect Chrome"}</span>
                </div>
                {chromeOn ? (
                  <button type="button" className="lk" style={{ color: "#33445C" }} onClick={() => openConfirm("disconnect")}>
                    Disconnect
                  </button>
                ) : (
                  <Link className="btn btn-p" style={{ height: 40 }} href="/onboarding/connect">
                    Connect Chrome
                  </Link>
                )}
              </div>
              <span style={{ fontSize: 15, fontWeight: 800, paddingTop: 12, borderTop: "1px solid #EEF2F7" }}>Notifications</span>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <div className="rt">
                  <span className="rtl">Email me when something needs me</span>
                  <span>A quick question from a form, or a robot check</span>
                </div>
                <input type="checkbox" className="sw" checked={emailMe} onChange={() => void toggleEmail()} aria-label="Email me when something needs me" />
              </div>
              <div style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 14, paddingTop: 14, borderTop: "1px solid #EEF2F7" }}>
                <div className="rt">
                  <span className="rtl">Delete account</span>
                  <span>Removes your profile, CV and answers for good.</span>
                </div>
                <button type="button" className="lk" style={{ color: "#B42318" }} onClick={() => openConfirm("delete")}>
                  Delete account
                </button>
              </div>
            </div>
          )}

          {sec === "plan" && (
            <div className="body" style={{ gap: 14 }}>
              <div className="hd">
                <div className="ht">
                  <h2>Plan and tokens</h2>
                  <p>Tokens pay for tailoring CVs and applying.</p>
                </div>
                <div style={{ display: "flex", gap: 10 }}>
                  <button type="button" className="btn btn-s" style={{ height: 42 }} onClick={() => setModal("top")}>
                    Top up
                  </button>
                  <Link className="btn btn-p" href="/tokens#plans" style={{ height: 42 }}>
                    See plans
                  </Link>
                </div>
              </div>
              <div className="pb-g2" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 14 }}>
                <div className="box" style={{ padding: "14px 18px", gap: 4 }}>
                  <span className="cl">Your plan</span>
                  <span style={{ fontSize: 21, fontWeight: 800 }}>{planLabel}</span>
                  <span style={{ fontSize: 13, color: "#4A5B73" }}>{acc ? `${formatTokens(acc.monthly)} tokens a month · refills ${mon(acc.resetsAt)}` : ""}</span>
                </div>
                <div className="box" style={{ padding: "14px 18px", gap: 4 }}>
                  <span className="cl">Tokens left</span>
                  <span style={{ fontSize: 21, fontWeight: 800 }}>{acc ? formatTokens(acc.balance) : ""}</span>
                  <span style={{ fontSize: 13, color: "#4A5B73" }}>{tokensNote}</span>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "14px 18px", borderRadius: 16, border: "1px solid #E8EEF5" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <span style={{ fontSize: 15, fontWeight: 800 }}>Usage this month</span>
                  <span style={{ fontSize: 13.5, color: "#4A5B73" }}>
                    <strong style={{ color: "#0B1B33" }}>{acc ? formatTokens(acc.spent.total) : ""}</strong> of {acc ? formatTokens(acc.monthly) : ""} used
                  </span>
                </div>
                <div aria-hidden="true" style={{ display: "flex", height: 10, borderRadius: 5, background: "#E1E8F0", overflow: "hidden", gap: 2 }}>
                  {usageRows.map((u) => (
                    <span key={u.what} style={{ width: pct(u.amt), background: u.color }} />
                  ))}
                </div>
                {usageRows.map((u) => (
                  <div key={u.what} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 14 }}>
                    <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, flex: "none", background: u.color }} />
                    <span style={{ flex: 1, fontWeight: 600 }}>{u.what}</span>
                    <span style={{ color: "#4A5B73", width: 150 }}>{u.count}</span>
                    <span style={{ fontWeight: 800, width: 56, textAlign: "right" }}>{formatTokens(u.amt)}</span>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 15, fontWeight: 800, paddingBottom: 4 }}>Recent activity</span>
                {acc?.history.slice(0, 3).map((m) => {
                  const a = activityOf(m)
                  return (
                    <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 0", borderTop: "1px solid #EEF2F7", fontSize: 14 }}>
                      <span style={{ flex: 1, minWidth: 0 }}>{a.what}</span>
                      <span style={{ color: "#4A5B73", width: 130 }}>{a.when}</span>
                      <span className={a.cls} style={{ fontWeight: 800, width: 70, textAlign: "right" }}>
                        {a.amt}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {toast && (
        <div className="toast" role="status">
          <Svg d={P.check} style={{ width: 16, height: 16, color: "#5BE39B", strokeWidth: 2.6 }} />
          {toast}
        </div>
      )}

      {modal === "preview" && (
        <div className="ov" onClick={closeModal}>
          <div className="md" style={{ width: 560 }} role="dialog" aria-label="CV preview" onClick={(e) => e.stopPropagation()}>
            <div className="mh">
              <h3>Master CV</h3>
              {closeX}
            </div>
            <div style={{ padding: "26px 30px", borderRadius: 12, border: "1px solid #E1E8F0", background: "#fff", display: "flex", flexDirection: "column", gap: 12, boxShadow: "0 2px 10px rgba(11,27,51,.06)" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 3, paddingBottom: 10, borderBottom: "2px solid #0B1B33" }}>
                <span style={{ fontSize: 20, fontWeight: 800 }}>{d.name}</span>
                <span style={{ fontSize: 12.5, color: "#4A5B73" }}>{[d.city, d.phone, d.linkedin].filter(Boolean).join(" · ")}</span>
              </div>
              {about?.summary && (
                <>
                  <span className="eyebrow">Summary</span>
                  <span style={{ fontSize: 12.5, lineHeight: 1.5, color: "#33445C" }}>{about.summary}</span>
                </>
              )}
              {exps.length > 0 && <span className="eyebrow">Experience</span>}
              {exps.map((x) => (
                <div key={x.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5 }}>
                  <span>
                    <strong>{x.title}</strong> · {x.company}
                  </span>
                  <span style={{ color: "#4A5B73", whiteSpace: "nowrap" }}>{x.years}</span>
                </div>
              ))}
              {!!profile?.skills.length && (
                <>
                  <span className="eyebrow">Skills</span>
                  <span style={{ fontSize: 12.5, color: "#33445C" }}>{profile.skills.join(" · ")}</span>
                </>
              )}
              {edu && (
                <>
                  <span className="eyebrow">Education</span>
                  <span style={{ fontSize: 12.5, color: "#33445C" }}>{[edu.degree, edu.institution, year(edu.end_date)].filter(Boolean).join(" · ")}</span>
                </>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="btn btn-s" onClick={closeModal}>
                Close
              </button>
              <button type="button" className="btn btn-p" onClick={() => (closeModal(), cvInput.current?.click())}>
                Replace CV
              </button>
            </div>
          </div>
        </div>
      )}

      {modal === "pw" && (
        <div className="ov" onClick={closeModal}>
          <div className="md" style={{ width: 440 }} role="dialog" aria-label="Change password" onClick={(e) => e.stopPropagation()}>
            <div className="mh">
              <h3>Change password</h3>
              {closeX}
            </div>
            <div className="fl">
              <label htmlFor="pw1">Current password</label>
              <input id="pw1" className="inp" type="password" autoComplete="current-password" value={pw1} onChange={(e) => setPw1(e.target.value)} />
            </div>
            <div className="fl">
              <label htmlFor="pw2">New password</label>
              <input id="pw2" className="inp" type="password" autoComplete="new-password" placeholder="At least 8 characters" value={pw2} onChange={(e) => setPw2(e.target.value)} />
            </div>
            {pwErr && <span style={{ fontSize: 13, fontWeight: 600, color: "#B42318" }}>{pwErr}</span>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <button type="button" className="btn btn-s" onClick={closeModal}>
                Cancel
              </button>
              <button type="button" className="btn btn-p" disabled={busy} onClick={() => void savePw()}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {modal === "email" && (
        <div className="ov" onClick={closeModal}>
          <div className="md" style={{ width: 460 }} role="dialog" aria-label="Connect your email" onClick={(e) => e.stopPropagation()}>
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
            <button type="button" className="btn btn-s" style={{ height: 46, justifyContent: "center" }} onClick={() => connectEmail("Gmail")}>
              <span aria-hidden="true" style={{ fontWeight: 800, color: "#EA4335" }}>
                G
              </span>
              Continue with Gmail
            </button>
            <button type="button" className="btn btn-s" style={{ height: 46, justifyContent: "center" }} onClick={() => connectEmail("Outlook")}>
              <span aria-hidden="true" style={{ fontWeight: 800, color: "#0A64C9" }}>
                O
              </span>
              Continue with Outlook
            </button>
          </div>
        </div>
      )}

      {modal === "top" && (
        <div className="ov" onClick={closeModal}>
          <div className="md" style={{ width: 480 }} role="dialog" aria-label="Top up tokens" onClick={(e) => e.stopPropagation()}>
            <div className="mh">
              <h3>Top up tokens</h3>
              {closeX}
            </div>
            <span style={{ fontSize: 14, color: "#4A5B73", marginTop: -6 }}>Tokens you buy never expire.</span>
            {packs.map((p, i) => {
              const on = p === pk
              return (
                <button key={p.key} type="button" className={`pack${on ? " on" : ""}`} aria-pressed={on} onClick={() => setPack(i)}>
                  <span className={`rd${on ? " on" : ""}`} aria-hidden="true" />
                  <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2, textAlign: "left" }}>
                    <span style={{ fontSize: 15, fontWeight: 800 }}>{p.amount} tokens</span>
                    <span style={{ fontSize: 12.5, color: "#4A5B73" }}>{p.per}</span>
                  </span>
                  {p.save && <span style={{ fontSize: 12, fontWeight: 700, color: "#0F7A45", background: "#E4F5EC", padding: "3px 8px", borderRadius: 999 }}>{p.save}</span>}
                  <span style={{ fontSize: 17, fontWeight: 800, minWidth: 44, textAlign: "right" }}>{p.price}</span>
                </button>
              )
            })}
            <button type="button" className="btn btn-p" style={{ height: 46 }} disabled={!pk || busy} onClick={() => void buy()}>
              {pk ? `Buy ${pk.amount} tokens · ${pk.price}` : "Buy tokens"}
            </button>
          </div>
        </div>
      )}

      {modal === "confirm" && (
        <div className="ov" onClick={closeModal}>
          <div className="md" style={{ width: 420 }} role="alertdialog" aria-label={cf.title} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: 0, fontSize: 19, fontWeight: 800 }}>{cf.title}</h3>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.5, color: "#4A5B73" }}>{cf.text}</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <button type="button" className="btn btn-s" onClick={closeModal}>
                Cancel
              </button>
              <button type="button" className={`btn ${cf.cls}`} disabled={busy} onClick={() => void runConfirm()}>
                {cf.btn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function ProfilePage() {
  return (
    <Suspense fallback={null}>
      <ProfileContent />
    </Suspense>
  )
}
