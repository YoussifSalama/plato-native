"use client"

import { SUPPORT_EMAIL } from "@/lib/support"
import "./profile.css"
import { useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react"
import Link from "next/link"
import { Settings } from "lucide-react"
import { useRouter, useSearchParams } from "next/navigation"
import { AxiosError } from "axios"
import { UserAvatar } from "@/components/user-avatar"
import { changePassword, forgotPassword, getMe, logout, removePhoto, reportUserChanged, requestAccountDelete, updateMe, uploadPhoto, type AuthUser } from "@/lib/auth/api"
import { fullNameSchema, normalizePhone, passwordSchema, phoneSchema } from "@/lib/auth/schema"
import { disconnectEmail, PROVIDER_NAME, readEmailStatus, takeConnected, useEmailStatus } from "@/lib/email/api"
import { analyzeProfile, getDocumentFile, getProfile, listDocuments, replaceDocument, uploadDocument } from "@/lib/documents/api"
import type { JobSeekerDocument, JobSeekerProfile } from "@/lib/documents/schema"
import { getExtensionSettings, listDevices, removeAllDevices, saveResumeAsk, saveResumeMode, type ExtensionDevice, type ResumeMode } from "@/lib/extension/api"
import { formatTokens, getTokenPrices, getTokens, reportTokensChanged, startCheckout, type TokenAccount, type TokenMove, type TokenPrices } from "@/lib/credits/api"
import { getAbout, getProfileAnswers, saveAbout, saveEmailMe, saveProfileAnswers, type About } from "@/lib/preferences/api"
import type { ProfileAnswersState } from "@/lib/preferences/schema"
import { ANSWER_GROUPS, ANSWER_TOTAL, aboutMissing, answeredCount, missingOf, reportStrengthChanged, strengthOf, strengthSteps, type Step } from "@/lib/profile-strength"
import { ALL_QUESTIONS, GRAD_YEARS, answersHref, birthRange, phoneOk, urlOf } from "@/app/onboarding/profile/questions"
import { DateSelect, isFullDate } from "@/components/date-select"
import { useLeaveGuard } from "@/lib/use-leave-guard"
import type { Sec } from "./sections"
import { EmailDialog, EmailRow } from "./email-connect"
import { AnswersGroup } from "./answers-group"
import { CONNECT_HREF } from "@/components/extension-apply-modal"

// Design board 4c "Profile: your profile and settings": a side bar of five sections (About you, Your CV,
// Form answers, Plan and tokens, Settings) and Sign out, with Profile strength at the top. Every text,
// size and colour is the board's; the board's own CSS is .pb-prof in board.css, states and motion in profile.css.

// Each section is its own page (sections.ts): its folder's page.tsx renders this view with it; /profile and
// old ?tab= links redirect (page.tsx).
type Modal = "" | "preview" | "pw" | "email" | "top" | "confirm"
type Confirm = "signout" | "disconnect" | "email" | "delete"
// What each section reads; a failed read shows "Try again" in its place instead of an empty form.
type Res = "me" | "ans" | "docs" | "devices" | "acc" | "xs" | "email"

const P = {
  user: "M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10",
  cv: ["M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "M14 3v6h6M9 13h6M9 17h4"],
  answers: ["M9 11l3 3 8-8", "M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"],
  signout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  upload: "M12 15V3M7 8l5-5 5 5M5 21h14",
  file: ["M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "M14 3v6h6"],
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z",
  check: "M20 6 9 17l-5-5",
  x: "M18 6 6 18M6 6l12 12",
  mail: "m3 7 9 6 9-6",
  chrome: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M21.2 8H12M3.9 6.1 8.5 14M10.9 21.9 15.5 14",
  coin: "M15.5 9.5a6 6 0 1 1-6 6",
  alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  open: "M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5",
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
const Sk = ({ w = "100%", h = 14, r }: { w?: number | string; h?: number; r?: number }) => <span className="sk" aria-hidden="true" style={{ width: w, height: h, borderRadius: r }} />

// Questions Form answers can answer in a line ("Answer"); the rest open their group's own page (/profile/answers/<group>).
// The box gets the answer's input type; the server checks the same rules as the full form. none: the button for
// people who have no such answer (questions.ts).
const NONE = Object.fromEntries(ALL_QUESTIONS.map((q) => [q.k, q.none]))
const INLINE: Partial<Record<string, { ph: string; none?: string; type?: "date" | "number" }>> = {
  cur: { ph: "Current salary, e.g. 30000 EGP a month", none: NONE.cur },
  grad: { ph: "Graduation year, e.g. 2024", type: "number" },
  pay: { ph: "Expected salary, e.g. 4500 USD a month" },
  dob: { ph: "Date of birth", type: "date" },
}
const editAnswers = (focus?: string | null) => answersHref(focus)

const msg = (e: unknown, fallback = "Something went wrong. Try again.") => (e instanceof Error && e.message ? e.message : fallback)
const mon = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })
const year = (iso: string | null) => (iso ? String(new Date(iso).getFullYear()) : "")
const PHOTO_MAX = 5 * 1024 * 1024
// The server's limits (documents.controller.ts): PDF or Word, up to 10 MB.
const CV_MAX = 10 * 1024 * 1024
const CV_EXT = /\.(pdf|docx?)$/i
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/
const LINKEDIN = /(^|\.)linkedin\.com$/i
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
type DraftErr = Partial<Record<keyof Draft, string>>
const EMPTY: Draft = { name: "", headline: "", phone: "", city: "", linkedin: "", website: "", contactEmail: "", whatsapp: "" }
const draftOf = (u: AuthUser, a: About): Draft => ({ name: u.full_name, phone: u.phone, headline: a.headline, city: a.city, linkedin: a.linkedin, website: a.website, contactEmail: a.contact_email, whatsapp: a.whatsapp })
// The same rules the server checks (auth/me and preferences/about), so a mistake shows under its box before saving.
// skipped: the links answered "I don't have one"; null = Form answers didn't load, so an empty link can't be judged.
function checkDraft(d: Draft, u: AuthUser, skipped: string[] | null): DraftErr {
  const e: DraftErr = {}
  const name = fullNameSchema.safeParse(d.name)
  if (!name.success) e.name = name.error.issues[0].message
  // An account without a phone (older sign-ups) can still save the rest; a phone typed must be valid.
  if (d.phone !== u.phone && (d.phone.trim() || u.phone)) {
    const ph = phoneSchema.safeParse(d.phone)
    if (!ph.success) e.phone = ph.error.issues[0].message
  }
  const li = d.linkedin.trim() && urlOf(d.linkedin.trim())
  if (d.linkedin.trim() && !(li && LINKEDIN.test(li.hostname))) e.linkedin = "Enter your linkedin.com link, like linkedin.com/in/you"
  if (d.website.trim() && !urlOf(d.website.trim())) e.website = "Enter a web link, like behance.net/you"
  if (skipped && !d.linkedin.trim() && !skipped.includes("linkedin")) e.linkedin = 'Add your LinkedIn link, or press "I don\'t have one".'
  if (skipped && !d.website.trim() && !skipped.includes("site")) e.website = 'Add a link to your work, or press "I don\'t have one".'
  if (d.contactEmail.trim() && !EMAIL.test(d.contactEmail.trim())) e.contactEmail = "Enter a valid email employers can write to"
  if (d.whatsapp.trim() && !phoneOk(d.whatsapp.trim())) e.whatsapp = "Enter a valid number, like +20 100 123 4567"
  return e
}
// The server's message names the box it is about ("LinkedIn: ...", "Phone number is already registered").
const fieldOf = (m: string): keyof Draft | null =>
  /^LinkedIn/i.test(m) ? "linkedin" : /^Portfolio/i.test(m) ? "website" : /^WhatsApp/i.test(m) ? "whatsapp" : /employers can write/i.test(m) ? "contactEmail" : /phone/i.test(m) ? "phone" : /full name/i.test(m) ? "name" : null
type How = "ask" | "check" | ResumeMode
const HOWS: { v: How; label: string; note: string; said: string }[] = [
  { v: "ask", label: "Ask me each time", note: "Plato asks before each batch. Tailoring a CV uses tokens.", said: "ask you each time" },
  { v: "tailored", label: "Tailor my CV for each job", note: "Plato tailors your CV for each job and sends it, no questions.", said: "tailor your CV for each job" },
  { v: "check", label: "Tailor, but let me check each CV first", note: "Plato tailors your CV for each job and sends it only after you approve it.", said: "wait for your OK on each tailored CV" },
  { v: "profile", label: "Send my CV as it is", note: "Plato sends your CV as you uploaded it.", said: "send your CV as it is" },
]

// What the last visit read: a section opened next shows it at once while it reads again (each section is
// its own page, so moving between them mounts this view anew). A sign-out reloads the app, which empties it.
type Memo = { user: AuthUser | null; about: About | null; ans: ProfileAnswersState | null; docs: JobSeekerDocument[] | null; profile: JobSeekerProfile | null; devices: ExtensionDevice[] | null; acc: TokenAccount | null; prices: TokenPrices | null; how: How | null }
const memo: Memo = { user: null, about: null, ans: null, docs: null, profile: null, devices: null, acc: null, prices: null, how: null }
// Read within this long: moving to another section shows it as it is, without reading everything again.
const FRESH_MS = 60_000
let readAt = 0

// group: on /profile/answers/<group>, that group opens in the Form answers section (answers-group.tsx).
export function ProfileView({ sec, group }: { sec: Sec; group?: number }) {
  const router = useRouter()
  const params = useSearchParams()
  const go = (k: Sec) => k !== sec && router.push(`/profile/${k}`, { scroll: false })

  const [user, setUser] = useState(memo.user)
  const [about, setAbout] = useState(memo.about)
  const [d, setD] = useState<Draft>(() => (memo.user && memo.about ? draftOf(memo.user, memo.about) : EMPTY))
  const [ans, setAns] = useState(memo.ans)
  const [docs, setDocs] = useState(memo.docs)
  const [profile, setProfile] = useState(memo.profile)
  const [devices, setDevices] = useState(memo.devices)
  const [acc, setAcc] = useState(memo.acc)
  const [prices, setPrices] = useState(memo.prices)
  const [emailMe, setEmailMe] = useState(memo.about?.email_me ?? true)
  const [how, setHow] = useState(memo.how)
  useEffect(() => void Object.assign(memo, { user, about, ans, docs, profile, devices, acc, prices, how }))
  const [err, setErr] = useState<Partial<Record<Res, boolean>>>({})

  const [modal, setModal] = useState<Modal>("")
  const [confirm, setConfirm] = useState<Confirm>("signout")
  const [busy, setBusy] = useState<string | null>(null) // the one action running: "save", "photo", "cv", "answer", "pw", "confirm", "buy", "email", "how"
  const [toast, setToast] = useState<{ text: string; bad: boolean } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const say = useCallback((text: string, bad = false) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ text, bad })
    toastTimer.current = setTimeout(() => setToast(null), bad ? 4200 : 2400)
  }, [])

  // Back from connecting an email (/integrations/email/callback).
  useEffect(() => {
    const p = takeConnected()
    if (p) queueMicrotask(() => say(`${PROVIDER_NAME[p]} connected. Plato will watch for replies.`))
  }, [say])

  const [tried, setTried] = useState(false) // after the first Save, mistakes show as you type
  const [srvErr, setSrvErr] = useState<DraftErr>({})
  const [saved, setSaved] = useState(false)
  const [answering, setAnswering] = useState<number | null>(null)
  const [ansDraft, setAnsDraft] = useState("")
  const [pw1, setPw1] = useState("")
  const [pw2, setPw2] = useState("")
  const [pwErr, setPwErr] = useState("")
  const [pack, setPack] = useState(1)
  const photoInput = useRef<HTMLInputElement>(null)
  const cvInput = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)

  const ok = (k: Res) => setErr((e) => ({ ...e, [k]: false }))
  const bad = (k: Res) => () => setErr((e) => ({ ...e, [k]: true }))
  const loaders: Record<Res, () => void> = {
    me: () =>
      Promise.all([getMe(), getAbout()])
        .then(([u, a]) => {
          setUser(u)
          setAbout(a)
          setEmailMe(a.email_me)
          setD(draftOf(u, a))
          ok("me")
        })
        .catch(bad("me")),
    ans: () =>
      getProfileAnswers()
        .then((a) => (setAns(a), ok("ans")))
        .catch(bad("ans")),
    docs: () => {
      listDocuments()
        .then((x) => (setDocs(x), ok("docs")))
        .catch(bad("docs"))
      getProfile().then(setProfile).catch(() => undefined)
    },
    devices: () =>
      listDevices()
        .then((x) => (setDevices(x), ok("devices")))
        .catch(bad("devices")),
    // Recent activity shows 3: the server sends 3 (the full list pages on /plans).
    acc: () =>
      Promise.all([getTokens(3), getTokenPrices()])
        .then(([a, p]) => (setAcc(a), setPrices(p), ok("acc")))
        .catch(bad("acc")),
    xs: () =>
      getExtensionSettings()
        .then((s) => (setHow(s.resumeAsk !== false ? "ask" : s.resumeMode !== "profile" && s.resumeReview ? "check" : (s.resumeMode ?? "tailored")), ok("xs")))
        .catch(bad("xs")),
    // Kept in lib/email/api.ts (the shell and the application page read the same copy).
    email: () => void readEmailStatus(true).catch(() => undefined),
  }
  const retry = (...ks: Res[]) => ks.forEach((k) => (ok(k), loaders[k]()))
  useEffect(() => {
    // Every write here updates the state (and so the memo), so a recent read is still right. The answers are
    // the exception: their group pages (/profile/answers/<group>) save them outside this view, so they always read.
    if (memo.user && Date.now() - readAt < FRESH_MS) return void (loaders.ans(), readEmailStatus().catch(() => undefined))
    readAt = Date.now()
    Object.values(loaders).forEach((load) => load())
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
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
    setAnalyzing(true)
    analyzeProfile()
      .then((r) => setProfile(r.profile))
      .catch(() => undefined)
      .finally(() => setAnalyzing(false))
  }, [cv])

  // Opened from the strength strip or the shell's hint: ?answer=1 opens the first question to answer, ?connect=email the email dialog.
  const firstAnswerable = ans ? ANSWER_GROUPS.findIndex((g) => missingOf(ans, g).length > 0) : -1
  const wantAnswer = params.get("answer") === "1"
  // Each new ?connect=email (the strip's or the shell's "Connect your email") opens the dialog once.
  const connect = params.get("connect")
  const [seenConnect, setSeenConnect] = useState<string | null>(null)
  // The connect-Chrome modal closed: read the linked browsers again.
  useEffect(() => {
    if (connect === "chrome") return () => void loaders.devices()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loaders only set state
  }, [connect])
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

  // ---- strength (the same rule and the same reads as the shell's card: lib/profile-strength.ts)
  const chromeOn = !!devices?.length
  const mail = useEmailStatus()
  const strengthReady = docs !== null && ans !== null && devices !== null && (mail.status !== null || mail.failed)
  const strengthFailed = !strengthReady && (err.docs || err.ans || err.devices)
  const steps = strengthSteps({ hasCv: !!cv, answers: ans, email: mail.status, chromeLinked: chromeOn })
  const strength = strengthReady ? strengthOf(steps) : 0
  const strengthColor = strength === 100 ? "#19A463" : "#0A57B8"
  const runStep = (s: Step) => {
    if (s.id === "cv") return go("cv")
    if (s.id === "answers") {
      if (firstAnswerable < 0) return go("about") // only the photo or a link is left
      go("answers")
      startAnswer(firstAnswerable)
      return
    }
    // Connect Chrome: the connect modal (ExtensionConnectHost in the app shell).
    if (s.id === "chrome") return router.push(CONNECT_HREF, { scroll: false })
    go("settings")
    if (s.id === "email") setModal("email")
  }
  // Which sections still miss a step: a dot beside them in the side bar.
  const missing = (id: Step["id"]) => steps.some((s) => s.id === id && !s.ok)
  const stepOf: Partial<Record<Sec, boolean>> = strengthReady ? { about: !!ans && aboutMissing(ans).length > 0, cv: missing("cv"), answers: firstAnswerable >= 0, settings: missing("email") || missing("chrome") } : {}

  // ---- about you
  const base = user && about ? draftOf(user, about) : null
  const dirty = !!base && (Object.keys(d) as (keyof Draft)[]).some((k) => d[k].trim() !== base[k].trim())
  const skippedNow = ans ? (ans.skipped ?? []) : null
  const draftErr: DraftErr = user && tried ? { ...checkDraft(d, user, skippedNow), ...srvErr } : srvErr
  useLeaveGuard(dirty, "Your changes in About you aren't saved. Leave without saving?")
  const edit = (k: keyof Draft, v: string) => {
    setD((x) => ({ ...x, [k]: v }))
    setSaved(false)
    if (srvErr[k]) setSrvErr({})
  }
  // Form answers and About you share the links and the city: read the other side again after a save.
  const refreshAnswers = () =>
    getProfileAnswers()
      .then((a) => setAns((s) => ({ ...a, answers: { ...a.answers, photo: s?.answers.photo ?? a.answers.photo } })))
      .catch(() => undefined)
      .finally(reportStrengthChanged)
  const saveAll = async () => {
    if (!user || !about || busy) return
    setTried(true)
    setSrvErr({})
    const e = checkDraft(d, user, skippedNow)
    const first = (Object.keys(EMPTY) as (keyof Draft)[]).find((k) => e[k])
    if (first) {
      document.getElementById(`f-${first}`)?.focus()
      return
    }
    setBusy("save")
    try {
      let u = user
      const name = d.name.trim()
      if (name !== user.full_name || d.phone !== user.phone) {
        u = { ...user, ...(await updateMe({ full_name: name, ...(d.phone !== user.phone && { phone: normalizePhone(d.phone) }) })) }
        setUser(u)
        reportUserChanged(u)
      }
      // The city is Form answers → Where you live's (one place to change it), so it isn't sent from here.
      const a = await saveAbout({ headline: d.headline.trim(), linkedin: d.linkedin.trim(), website: d.website.trim(), contact_email: d.contactEmail.trim(), whatsapp: d.whatsapp.trim() })
      setAbout(a)
      setD(draftOf(u, a))
      setTried(false)
      setSaved(true)
      say("Your details are saved")
      void refreshAnswers()
    } catch (e) {
      const m = msg(e)
      const f = fieldOf(m)
      if (f) {
        setSrvErr({ [f]: m })
        document.getElementById(`f-${f}`)?.focus()
      } else say(m, true)
    } finally {
      setBusy(null)
    }
  }
  const pickPhoto = async (file: File) => {
    if (!user || busy) return
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return say("Choose a JPG or PNG image.", true)
    if (file.size > PHOTO_MAX) return say("That image is over 5 MB. Choose a smaller one.", true)
    setBusy("photo")
    try {
      const u = { ...user, ...(await uploadPhoto(file)) }
      setUser(u)
      reportUserChanged(u)
      setAns((s) => (s ? { ...s, answers: { ...s.answers, photo: true } } : s))
      reportStrengthChanged()
      say("Photo added")
    } catch (e) {
      say(msg(e), true)
    } finally {
      setBusy(null)
    }
  }
  const dropPhoto = async () => {
    if (!user || busy) return
    setBusy("photo")
    try {
      const u = { ...user, ...(await removePhoto()) }
      setUser(u)
      reportUserChanged(u)
      setAns((s) => (s ? { ...s, answers: { ...s.answers, photo: false } } : s))
      reportStrengthChanged()
      say("Photo removed")
    } catch (e) {
      say(msg(e), true)
    } finally {
      setBusy(null)
    }
  }

  // ---- your CV
  const pickCv = async (file: File) => {
    setModal("")
    if (busy) return
    if (!CV_EXT.test(file.name)) return say("Choose a PDF or Word file.", true)
    if (file.size > CV_MAX) return say("That file is over 10 MB. Choose a smaller one.", true)
    setBusy("cv")
    try {
      // No replacements left: a new CV starts a new batch, which Plato reads from scratch.
      const doc = cv && cv.remaining_replacements !== 0 ? await replaceDocument(cv.id, file) : await uploadDocument(file, "CV_RESUME")
      readFor.current = "new"
      setDocs((prev) => [...(prev ?? []).filter((x) => x.id !== doc.id && x.type !== "CV_RESUME"), doc])
      say(doc.status === "FAILED" ? "Plato couldn't read that file." : "New CV uploaded. Plato is reading it.", doc.status === "FAILED")
      reportStrengthChanged()
    } catch (e) {
      say(msg(e, "Upload failed"), true)
    } finally {
      setBusy(null)
    }
  }
  const onDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault()
    setOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f) void pickCv(f)
  }
  // The file as uploaded, in a new tab (opened first so the browser doesn't block it as a pop-up).
  const openFile = async () => {
    if (!cv) return
    const tab = window.open("", "_blank")
    try {
      const url = URL.createObjectURL(await getDocumentFile(cv.id))
      if (tab) tab.location.href = url
      else window.location.assign(url)
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) {
      tab?.close()
      say(msg(e, "Couldn't open the file. Try again."), true)
    }
  }
  const pages = cv?.page_count ? ` · ${cv.page_count} page${cv.page_count === 1 ? "" : "s"}` : ""
  const cvUpdated = !cv ? "" : reading ? `Uploaded just now${pages}` : `Uploaded ${cv.updated_at ? mon(cv.updated_at) : cv.created_at ? mon(cv.created_at) : ""}${pages}`
  const exps = (profile?.experiences ?? []).map((x) => ({ id: x.id, title: x.title, company: x.company, years: [year(x.start_date), x.end_date ? year(x.end_date) : "now"].filter(Boolean).join(" – ") }))
  const edu = profile?.educations?.[0]

  // ---- form answers
  const ansCount = ans ? answeredCount(ans) : 0
  const reqLeft = ANSWER_TOTAL - ansCount
  const aboutLeft = ans ? aboutMissing(ans) : []
  const ansColor = ansCount === ANSWER_TOTAL ? "#19A463" : "#0A57B8"
  const inlineOf = (gi: number) => {
    const miss = ans ? missingOf(ans, ANSWER_GROUPS[gi]) : []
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
    setBusy("answer")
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
      reportStrengthChanged()
    } catch (e) {
      say(msg(e), true)
    } finally {
      setBusy(null)
    }
  }

  // About you's links are onboarding's questions too: "I don't have one" saves at once, like Form answers' button.
  const setNoLink = async (k: "linkedin" | "site", on: boolean) => {
    if (!ans || busy) return
    setBusy("answer")
    try {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- changed through their own APIs
      const { wish, photo, ...rest } = ans.answers
      const skipped = on ? [...new Set([...(ans.skipped ?? []), k])] : (ans.skipped ?? []).filter((x) => x !== k)
      const next = await saveProfileAnswers({ answers: { ...rest, [k]: "" }, confirm: false, skipped })
      setAns({ ...next, answers: { ...next.answers, photo: ans.answers.photo } })
      setAbout((a) => (a ? { ...a, [k === "site" ? "website" : k]: "" } : a))
      if (on) say("Got it. Plato will leave that field empty.")
      reportStrengthChanged()
    } catch (e) {
      say(msg(e), true)
    } finally {
      setBusy(null)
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
    setBusy("buy")
    try {
      const r = await startCheckout({ pack: pk.key })
      if ("url" in r) window.location.assign(r.url)
    } catch (e) {
      const code = e instanceof AxiosError ? (e.response?.data as { code?: string } | undefined)?.code : undefined
      setModal("")
      // No online payment yet: the request is recorded and the Plato team sets it up by email (board 4d's note).
      if (code === "payments_unavailable") say("Request sent. The Plato team will email you to set it up.")
      else say("Could not start the payment. Try again.", true)
      reportTokensChanged()
    } finally {
      setBusy(null)
    }
  }

  // ---- settings
  const openPw = () => (setPw1(""), setPw2(""), setPwErr(""), setModal("pw"))
  const mailPw = async () => {
    if (busy || !user) return
    setBusy("pw")
    try {
      await forgotPassword(user.email)
      setModal("")
      say("Link sent. Check your email.")
    } catch (e) {
      setPwErr(msg(e))
    } finally {
      setBusy(null)
    }
  }
  const savePw = async () => {
    if (busy) return
    if (!pw1) return setPwErr("Enter your current password.")
    const next = passwordSchema.safeParse(pw2)
    if (!next.success) return setPwErr(next.error.issues[0].message.replace("Password must be", "Your new password needs to be"))
    if (pw1 === pw2) return setPwErr("Pick a new password, not the one you have now.")
    setBusy("pw")
    try {
      await changePassword(pw1, pw2)
      setModal("")
      setPw1("")
      setPw2("")
      setPwErr("")
      // The server signs out every other session and every linked browser (account.service endSessions).
      const wasLinked = chromeOn
      loaders.devices()
      reportStrengthChanged()
      say(wasLinked ? "Password changed. Connect Plato Apply in Chrome again." : "Password changed")
    } catch (e) {
      setPwErr(msg(e))
    } finally {
      setBusy(null)
    }
  }
  const toggleEmail = async () => {
    if (busy) return
    const next = !emailMe
    setEmailMe(next)
    setBusy("email")
    try {
      await saveEmailMe(next)
      say(next ? "Emails turned on" : "Emails turned off")
    } catch (e) {
      setEmailMe(!next)
      say(msg(e), true)
    } finally {
      setBusy(null)
    }
  }
  // How Plato sends your CV: the extension's saved choice (the Jobs apply question's "Do this every time"), so a
  // seeker can go back to being asked. Saved at once, put back if the server says no.
  const pickHow = async (v: How) => {
    if (busy || v === how) return
    const before = how
    setHow(v)
    setBusy("how")
    try {
      if (v === "ask") await saveResumeAsk(true)
      else await saveResumeMode(v === "check" ? "tailored" : v, false, v === "check")
      say(`Saved. Plato will ${HOWS.find((h) => h.v === v)!.said}.`)
    } catch (e) {
      setHow(before)
      say(msg(e), true)
    } finally {
      setBusy(null)
    }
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
        reportStrengthChanged()
        say("Chrome disconnected")
      },
    },
    email: {
      title: "Disconnect your email?",
      text: "Plato won't see employer replies or sign-in codes until you connect again.",
      btn: "Disconnect",
      cls: "btn-d",
      go: async () => {
        await disconnectEmail()
        setModal("")
        reportStrengthChanged()
        say("Email disconnected")
      },
    },
    delete: {
      title: "Delete your account?",
      text: "This removes your profile, CV, answers and application history. It can't be undone.",
      btn: "Delete account",
      cls: "btn-d",
      go: async () => {
        // A link to the account's email; the account goes when it is opened (/delete-account).
        const r = await requestAccountDelete()
        setModal("")
        if (r.sent) say("Request received. We'll email you to confirm.")
        else say("We couldn't send the email right now. Try again in a little while.", true)
      },
    },
  }
  const cf = confirms[confirm]
  const runConfirm = async () => {
    if (busy) return
    setBusy("confirm")
    try {
      await cf.go()
    } catch (e) {
      setModal("")
      say(msg(e), true)
    } finally {
      setBusy(null)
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
  const sized = (size: number, font: number) => <span style={{ width: size, height: size, fontSize: font, flex: "none", display: "inline-flex" }}>{user ? avatar(size, font) : <Sk w={size} h={size} r={size} />}</span>
  const navItem = (k: Sec, label: string, icon: ReactNode) => (
    <Link href={`/profile/${k}`} scroll={false} className={`pi${sec === k ? " on" : ""}`} aria-current={sec === k ? "page" : undefined} onClick={() => setModal("")}>
      {icon}
      {label}
      {stepOf[k] && <span className="pi-dot" aria-label="Something to do here" />}
    </Link>
  )
  const closeX = (
    <button type="button" className="iconbtn" style={{ width: 36, height: 36 }} aria-label="Close" onClick={closeModal}>
      <Svg d={P.x} style={{ width: 16, height: 16 }} />
    </button>
  )
  const field = (k: keyof Draft, label: ReactNode, type = "text", ph?: string, max?: number, link?: "linkedin" | "site") => {
    const e = draftErr[k]
    const none = !!link && !!skippedNow?.includes(link)
    const id = `f-${k}`
    return (
      <div className="fl">
        <label htmlFor={id}>{label}</label>
        {user ? (
          <input id={id} className="inp" type={type} placeholder={ph} maxLength={max} value={d[k]} aria-invalid={!!e} aria-describedby={e ? `${id}-e` : undefined} onChange={(ev) => edit(k, ev.target.value)} onKeyDown={(ev) => ev.key === "Enter" && void saveAll()} />
        ) : (
          <Sk h={44} r={11} />
        )}
        {link && ans && !d[k].trim() && (
          <button type="button" className={`chp sm${none ? " on" : ""}`} style={{ alignSelf: "flex-start" }} aria-pressed={none} disabled={!!busy} onClick={() => void setNoLink(link, !none)}>
            {NONE[link]}
          </button>
        )}
        {e && (
          <span id={`${id}-e`} className="ferr" role="alert">
            {e}
          </span>
        )}
      </div>
    )
  }
  const opt = <span style={{ fontWeight: 500, color: "#6A7A90" }}>(optional)</span>
  const failCard = (what: string, ...ks: Res[]) => (
    <div className="pf-err" role="alert">
      <span className="ni">
        <Svg d={P.alert} />
      </span>
      <span style={{ flex: 1, minWidth: 200 }}>
        <strong>{what} didn&apos;t load</strong>
        <span>Check your connection and try again.</span>
      </span>
      <button type="button" className="btn btn-s" style={{ height: 40 }} onClick={() => retry(...ks)}>
        Try again
      </button>
    </div>
  )
  const spin = <span className="spin" aria-hidden="true" />
  const modalProps = (label: string, width: number, role = "dialog") => ({ className: "md", style: { width }, role, "aria-modal": true, "aria-label": label, onClick: (e: { stopPropagation: () => void }) => e.stopPropagation() })

  return (
    <div className="pb pb-prof pb-fill pb-pad" style={{ flex: 1, minHeight: 0, padding: "16px 32px 20px", display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
      <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => (e.target.files?.[0] && void pickPhoto(e.target.files[0]), (e.target.value = ""))} />
      <input ref={cvInput} type="file" accept=".pdf,.doc,.docx" hidden onChange={(e) => (e.target.files?.[0] && void pickCv(e.target.files[0]), (e.target.value = ""))} />

      <div className="pb-top" style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: "-.02em" }}>Profile</h1>
          <p style={{ margin: 0, fontSize: 14.5, color: "#4A5B73" }}>Your profile and settings, all in one place.</p>
        </div>
        <div className="sstrip" aria-busy={!strengthReady}>
          <div style={{ width: 190, display: "flex", flexDirection: "column", gap: 7 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span style={{ fontSize: 14, fontWeight: 800 }}>Profile strength</span>
              {strengthReady ? <span style={{ fontSize: 14, fontWeight: 800, color: strengthColor }}>{strength}%</span> : <Sk w={34} h={14} />}
            </div>
            <span className="bar" role="progressbar" aria-label="Profile strength" aria-valuemin={0} aria-valuemax={100} aria-valuenow={strength} style={{ height: 6, borderRadius: 3, background: "#E1E8F0", overflow: "hidden" }}>
              <span style={{ width: `${strength}%`, background: strengthColor }} />
            </span>
          </div>
          {strengthFailed ? (
            <button type="button" className="btn btn-s" onClick={() => retry("docs", "ans", "devices")}>
              Couldn&apos;t load · Try again
            </button>
          ) : !strengthReady ? (
            <>
              <Sk w={150} h={40} r={12} />
              <Sk w={130} h={40} r={12} />
            </>
          ) : (
            steps
              .filter((s) => !s.ok)
              .map((s) => (
                <button key={s.id} type="button" className="btn btn-s" onClick={() => runStep(s)}>
                  <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: "#0A57B8" }} />
                  {s.cta}
                </button>
              ))
          )}
          {strengthReady && strength === 100 && <span style={{ fontSize: 13.5, fontWeight: 700, color: "#0F7A45", padding: "8px 12px" }}>✓ Plato has everything it needs</span>}
        </div>
      </div>

      <div className="pb-split" style={{ flex: 1, minHeight: 0, display: "flex", gap: 18 }}>
        <nav className="pn" style={{ flex: "0 0 264px", width: 264, minWidth: 0 }} aria-label="Profile sections">
          <div className="pn-me" style={{ display: "flex", alignItems: "center", gap: 12, padding: "4px 6px 12px", borderBottom: "1px solid #EEF2F7", marginBottom: 8 }}>
            {sized(44, 16)}
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
              {user ? (
                <>
                  <span style={{ fontSize: 15, fontWeight: 800, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{user.full_name}</span>
                  <span style={{ fontSize: 12.5, color: "#4A5B73", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{about?.headline}</span>
                </>
              ) : (
                <>
                  <Sk w="70%" h={15} />
                  <Sk w="90%" h={12} />
                </>
              )}
            </div>
          </div>
          {navItem("about", "About you", <Svg d={P.user} />)}
          {navItem("cv", "Your CV", <Svg d={P.cv} />)}
          {navItem("answers", "Form answers", <Svg d={P.answers} />)}
          {navItem("plan", "Plan and tokens", <CoinIco />)}
          {navItem("settings", "Settings", <Settings className="ico" strokeWidth={1.9} aria-hidden="true" />)}
          <button type="button" className="pi pb-signout" style={{ marginTop: "auto", color: "#B42318" }} onClick={() => openConfirm("signout")}>
            <Svg d={P.signout} />
            Sign out
          </button>
        </nav>

        <section className="pg2" aria-live="polite">
          {sec === "about" && (
            <div key="about" className="body">
              <div className="hd">
                <div className="ht">
                  <h2>About you</h2>
                  <p>Your details. They go on every application Plato sends.</p>
                </div>
                <button type="button" className={`btn btn-p${saved && !dirty ? " saved" : ""}`} style={{ height: 42 }} disabled={!user || !about || !!busy || (!dirty && !saved)} onClick={() => void saveAll()}>
                  {busy === "save" ? (
                    <>
                      {spin}
                      Saving…
                    </>
                  ) : saved && !dirty ? (
                    <>
                      <Svg d={P.check} style={{ width: 16, height: 16, strokeWidth: 2.6 }} />
                      <span className="tick">Saved</span>
                    </>
                  ) : (
                    "Save changes"
                  )}
                </button>
              </div>
              {err.me ? (
                failCard("Your details", "me")
              ) : (
                <>
                  <div className="box" style={{ flexDirection: "row", alignItems: "center", gap: 16, padding: "16px 18px", flexWrap: "wrap" }}>
                    {sized(72, 26)}
                    <div style={{ flex: "1 1 200px", display: "flex", flexDirection: "column", gap: 2 }}>
                      <span style={{ fontSize: 15, fontWeight: 700 }}>Profile photo</span>
                      <span style={{ fontSize: 13, color: "#4A5B73" }}>{user?.has_photo ? "Looking good. Plato adds it only where a form asks for one." : "Required. JPG or PNG, up to 5 MB."}</span>
                    </div>
                    {user?.has_photo && (
                      <button type="button" className="lk" style={{ color: "#B42318", marginRight: 6 }} disabled={!!busy} onClick={() => void dropPhoto()}>
                        Remove
                      </button>
                    )}
                    <button type="button" className="btn btn-s" style={{ height: 40 }} disabled={!user || !!busy} onClick={() => photoInput.current?.click()}>
                      {busy === "photo" ? spin : <Svg d={P.upload} style={{ width: 16, height: 16 }} />}
                      {busy === "photo" ? "Saving…" : user?.has_photo ? "Change photo" : "Upload photo"}
                    </button>
                  </div>
                  <div className="pb-g2" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "22px 20px" }}>
                    {field("name", "Full name", "text", undefined, 100)}
                    {field("headline", "Headline", "text", undefined, 160)}
                    {field("phone", "Phone", "tel", "+20 100 123 4567", 40)}
                    {field("linkedin", "LinkedIn", "text", "linkedin.com/in/you", 300, "linkedin")}
                    {field("website", "Portfolio or website", "text", "e.g. behance.net/you", 300, "site")}
                    {field("contactEmail", "Email employers see", "email", undefined, 254)}
                    {field("whatsapp", <>WhatsApp {opt}</>, "tel", "Same as phone", 40)}
                  </div>
                  {dirty && busy !== "save" && <span style={{ fontSize: 13, color: "#4A5B73" }}>You have changes that aren&apos;t saved yet.</span>}
                </>
              )}
            </div>
          )}

          {sec === "cv" && (
            <div key="cv" className="body">
              <div className="hd">
                <div className="ht">
                  <h2>Your CV</h2>
                  <p>Plato tailors this CV for every job you apply to.</p>
                </div>
              </div>
              {err.docs ? (
                failCard("Your CV", "docs")
              ) : docs === null ? (
                <>
                  <Sk h={98} r={16} />
                  <Sk h={260} r={18} />
                </>
              ) : (
                <>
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
                  {cv?.status === "FAILED" && (
                    <div className="note bad" role="alert">
                      <Svg d={P.alert} style={{ width: 18, height: 18 }} />
                      Plato couldn&apos;t read this file. Upload a PDF or Word file with text in it, not a scan.
                    </div>
                  )}
                  {(reading || analyzing) && (
                    <div className="note" role="status">
                      {spin}
                      Plato is reading your CV. Your profile updates in a few seconds.
                    </div>
                  )}
                  <button
                    type="button"
                    className={`drop${over ? " over" : ""}`}
                    disabled={!!busy}
                    aria-busy={busy === "cv"}
                    onClick={() => cvInput.current?.click()}
                    onDragOver={(e) => (e.preventDefault(), setOver(true))}
                    onDragLeave={() => setOver(false)}
                    onDrop={onDrop}
                  >
                    <span className="dri" aria-hidden="true">
                      {busy === "cv" ? <span className="spin" style={{ width: 24, height: 24 }} /> : <Svg d={P.upload} style={{ width: 26, height: 26 }} />}
                    </span>
                    <span style={{ fontSize: 17, fontWeight: 800, color: "#0B1B33" }}>{busy === "cv" ? "Uploading your CV…" : cv ? "Upload a new CV" : "Upload your CV"}</span>
                    <span style={{ fontSize: 14, color: "#4A5B73" }}>Drag a PDF or Word file here, or click to choose one.</span>
                    <span style={{ fontSize: 13, color: "#6A7A90" }}>{cv ? "It replaces your current CV. Plato reads it in a few seconds." : "Plato reads it in a few seconds."}</span>
                  </button>
                </>
              )}
            </div>
          )}

          {sec === "answers" && group !== undefined && (err.ans ? failCard("Your answers", "ans") : ans ? <AnswersGroup key={group} group={group} state={ans} onSaved={(s) => (setAns(s), reportStrengthChanged())} say={say} /> : <Sk h={420} r={16} />)}
          {sec === "answers" && group === undefined && (
            <div key="answers" className="body">
              <div className="hd">
                <div className="ht">
                  <h2>Form answers</h2>
                  <p>Answer once. Plato uses these to fill every application form.</p>
                </div>
                <Link className="btn btn-s" href={editAnswers()} style={{ height: 42 }}>
                  Edit answers
                </Link>
              </div>
              {err.ans ? (
                failCard("Your answers", "ans")
              ) : !ans ? (
                <>
                  <Sk h={64} r={14} />
                  {ANSWER_GROUPS.map((g) => (
                    <Sk key={g.name} h={62} r={14} />
                  ))}
                </>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 18px", borderRadius: 14, background: "#F7FAFE", border: "1px solid #DCE8F7" }}>
                    <span style={{ fontSize: 28, fontWeight: 800, color: ansColor }}>{ansCount}</span>
                    <span style={{ flex: 1, fontSize: 14.5, fontWeight: 600, color: "#33445C" }}>
                      of {ANSWER_TOTAL} questions answered
                      {reqLeft > 0 && <span style={{ color: "#B42318", fontWeight: 700 }}> · {reqLeft} need{reqLeft === 1 ? "s" : ""} an answer</span>}
                    </span>
                    <span className="bar" aria-hidden="true" style={{ width: 220, maxWidth: "35%", height: 8, borderRadius: 4, background: "#E1E8F0", overflow: "hidden" }}>
                      <span style={{ width: `${(ansCount / ANSWER_TOTAL) * 100}%`, background: ansColor }} />
                    </span>
                  </div>
                  {aboutLeft.length > 0 && (
                    <span style={{ fontSize: 13.5, color: "#B42318", fontWeight: 700 }}>
                      Still needed in About you: {aboutLeft.map((q) => q.name).join(", ")}.{" "}
                      <Link className="lk" href="/profile/about">
                        Open About you
                      </Link>
                    </span>
                  )}
                  <div className="stg" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {ANSWER_GROUPS.map((g, gi) => {
                      const miss = missingOf(ans, g)
                      const has = miss.length > 0
                      const q = answering === gi ? inlineOf(gi) : null
                      const label = q ? q.name[0].toUpperCase() + q.name.slice(1) : ""
                      return (
                        <div key={g.name} className="grow" style={{ "--i": gi } as CSSProperties}>
                          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                            <span className={`gc${has ? " part" : ""}`} aria-hidden="true">
                              {!has && <Svg d={P.check} style={{ width: 12, height: 12, strokeWidth: 3 }} />}
                            </span>
                            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
                              <span style={{ fontSize: 15, fontWeight: 700 }}>{g.name}</span>
                              {has && (
                                <span style={{ fontSize: 12.5, color: "#B42318", fontWeight: 700 }}>
                                  {miss.length === 1 ? "Needs an answer" : `${miss.length} need an answer`}: {miss.map((m) => m.name).join(", ")}
                                </span>
                              )}
                              {!has && <span style={{ fontSize: 12.5, color: "#4A5B73", fontWeight: 500 }}>{g.sub}</span>}
                            </div>
                            <span style={{ fontSize: 13.5, color: "#4A5B73", whiteSpace: "nowrap" }}>
                              {g.keys.length - miss.length} of {g.keys.length}
                            </span>
                            {has && answering !== gi && (
                              <button type="button" className="btn btn-p" style={{ height: 34, padding: "0 14px", fontSize: 13 }} onClick={() => startAnswer(gi)}>
                                Answer
                              </button>
                            )}
                            <Link className="lk" href={editAnswers(g.focus)}>
                              Edit
                            </Link>
                          </div>
                          {q && (
                            <div className="ans-line" style={{ display: "flex", gap: 8, padding: "10px 0 0 40px", animation: "pf-in 200ms ease-out" }} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setAnswering(null))}>
                              {q.type === "date" ? (
                                <DateSelect label={label} value={ansDraft} onChange={setAnsDraft} {...birthRange()} classNames={{ day: "h-[38px]", month: "h-[38px]", year: "h-[38px]" }} />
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
                                  aria-label={label}
                                />
                              )}
                              <button type="button" className="btn btn-p" style={{ height: 38, padding: "0 14px", fontSize: 13 }} disabled={!!busy || !ansDraft.trim() || (q.type === "date" && !isFullDate(ansDraft))} onClick={() => void writeAnswer(ansDraft.trim())}>
                                {busy === "answer" ? spin : "Save"}
                              </button>
                              {q.none && (
                                <button type="button" className="btn btn-s" style={{ height: 38, padding: "0 14px", fontSize: 13 }} disabled={!!busy} onClick={() => void writeAnswer(null)}>
                                  {q.none}
                                </button>
                              )}
                              <button type="button" className="lk" style={{ color: "#4A5B73" }} disabled={!!busy} onClick={() => setAnswering(null)}>
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  <span style={{ marginTop: "auto", fontSize: 13, color: "#4A5B73" }}>{ansCount === ANSWER_TOTAL ? "All answered. Plato can fill almost any form without asking you." : 'Plato always writes cover letters and answers "Why us?" questions for you.'}</span>
                </>
              )}
            </div>
          )}

          {sec === "settings" && (
            <div key="settings" className="body">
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
                  {user ? <input id="f-email" className="inp" type="email" value={user.email} readOnly /> : <Sk h={44} r={11} />}
                </div>
                <div className="fl">
                  <span className="flab">Password</span>
                  <button type="button" className="inp pwb" onClick={openPw}>
                    {user?.no_password ? <span style={{ color: "#4A5B73" }}>None, you use Google</span> : <span style={{ letterSpacing: ".2em", color: "#4A5B73" }}>••••••••</span>}
                    <span style={{ color: "#0A57B8", fontWeight: 700, fontSize: 13.5 }}>{user?.no_password ? "Set" : "Change"}</span>
                  </button>
                </div>
              </div>
              <span style={{ fontSize: 15, fontWeight: 800, paddingTop: 12, borderTop: "1px solid #EEF2F7" }}>Connected</span>
              <EmailRow onConnect={() => setModal("email")} onDisconnect={() => openConfirm("email")} loading={<Sk h={66} r={14} />} failed={failCard("Your email", "email")} />
              {err.devices ? (
                failCard("Plato Apply in Chrome", "devices")
              ) : devices === null ? (
                <Sk h={66} r={14} />
              ) : (
                <div className={`erow${chromeOn ? " on" : ""}`}>
                  <span aria-hidden="true" className="eic">
                    <Svg d={P.chrome} style={{ width: 18, height: 18 }}>
                      <circle cx="12" cy="12" r="4" />
                    </Svg>
                  </span>
                  <div className="rt">
                    <span className="rtl">{chromeOn ? "Plato Apply in Chrome" : "Plato Apply is not connected"}</span>
                    <span>{chromeOn ? `Connected on ${mon(devices[devices.length - 1].created_at)} · fills and sends your applications` : "Plato can't apply until you connect Chrome"}</span>
                  </div>
                  {chromeOn ? (
                    <button type="button" className="lk" style={{ color: "#33445C" }} onClick={() => openConfirm("disconnect")}>
                      Disconnect
                    </button>
                  ) : (
                    <Link className="btn btn-p" style={{ height: 40 }} href={CONNECT_HREF} scroll={false}>
                      Connect Chrome
                    </Link>
                  )}
                </div>
              )}
              <span style={{ fontSize: 15, fontWeight: 800, paddingTop: 12, borderTop: "1px solid #EEF2F7" }}>Your CV on each application</span>
              {err.xs ? (
                failCard("This choice", "xs")
              ) : how === null ? (
                <Sk w={420} h={46} r={12} />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="seg" role="radiogroup" aria-label="Your CV on each application">
                    {HOWS.map((h) => (
                      <button key={h.v} type="button" role="radio" aria-checked={how === h.v} disabled={busy === "how"} onClick={() => void pickHow(h.v)}>
                        {h.label}
                      </button>
                    ))}
                  </div>
                  <span style={{ fontSize: 13, color: "#4A5B73" }}>{HOWS.find((h) => h.v === how)?.note}</span>
                </div>
              )}
              <span style={{ fontSize: 15, fontWeight: 800, paddingTop: 12, borderTop: "1px solid #EEF2F7" }}>Notifications</span>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <div className="rt">
                  <span className="rtl" id="email-me">
                    Email me when something needs me
                  </span>
                  <span>A quick question from a form, or a robot check</span>
                </div>
                {user ? <input type="checkbox" role="switch" className="sw" checked={emailMe} disabled={busy === "email"} onChange={() => void toggleEmail()} aria-labelledby="email-me" /> : <Sk w={44} h={26} r={13} />}
              </div>
              {SUPPORT_EMAIL && (
                <div style={{ display: "flex", alignItems: "center", gap: 14, paddingTop: 14, borderTop: "1px solid #EEF2F7" }}>
                  <div className="rt">
                    <span className="rtl">Help</span>
                    <span>{SUPPORT_EMAIL}</span>
                  </div>
                  <a href={`mailto:${SUPPORT_EMAIL}`} className="lk">
                    Contact us
                  </a>
                </div>
              )}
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
            <div key="plan" className="body" style={{ gap: 14 }}>
              <div className="hd">
                <div className="ht">
                  <h2>Plan and tokens</h2>
                  <p>Tokens pay for tailoring CVs and applying.</p>
                </div>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-s" style={{ height: 42 }} disabled={!packs.length} onClick={() => setModal("top")}>
                    Top up
                  </button>
                  <Link className="btn btn-p" href="/plans#plans" style={{ height: 42 }}>
                    See plans
                  </Link>
                </div>
              </div>
              {err.acc ? (
                failCard("Your plan and tokens", "acc")
              ) : !acc ? (
                <>
                  <div className="pb-g2" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 14 }}>
                    <Sk h={92} r={16} />
                    <Sk h={92} r={16} />
                  </div>
                  <Sk h={150} r={16} />
                  <Sk h={130} r={12} />
                </>
              ) : (
                <>
                  <div className="pb-g2" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 14 }}>
                    <div className="box" style={{ padding: "14px 18px", gap: 4 }}>
                      <span className="cl">Your plan</span>
                      <span style={{ fontSize: 21, fontWeight: 800 }}>{planLabel}</span>
                      <span style={{ fontSize: 13, color: "#4A5B73" }}>{`${formatTokens(acc.monthly)} tokens a month · ${acc.subscription?.endsAt ? `ends ${mon(acc.subscription.endsAt)}` : `refills ${mon(acc.resetsAt)}`}`}</span>
                    </div>
                    <div className="box" style={{ padding: "14px 18px", gap: 4 }}>
                      <span className="cl">Tokens left</span>
                      <span style={{ fontSize: 21, fontWeight: 800 }}>{formatTokens(acc.balance)}</span>
                      <span style={{ fontSize: 13, color: "#4A5B73" }}>{tokensNote}</span>
                    </div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "14px 18px", borderRadius: 16, border: "1px solid #E8EEF5" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 15, fontWeight: 800 }}>Usage this month</span>
                      <span style={{ fontSize: 13.5, color: "#4A5B73" }}>
                        <strong style={{ color: "#0B1B33" }}>{formatTokens(acc.spent.total)}</strong> of {formatTokens(acc.monthly)} used
                      </span>
                    </div>
                    <div className="bar" aria-hidden="true" style={{ display: "flex", height: 10, borderRadius: 5, background: "#E1E8F0", overflow: "hidden", gap: 2 }}>
                      {usageRows.map((u) => (
                        <span key={u.what} style={{ width: pct(u.amt), background: u.color, borderRadius: 0 }} />
                      ))}
                    </div>
                    {usageRows.map((u) => (
                      <div key={u.what} className="use-row" style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 14 }}>
                        <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, flex: "none", background: u.color }} />
                        <span style={{ flex: 1, fontWeight: 600 }}>{u.what}</span>
                        <span style={{ color: "#4A5B73", width: 150 }}>{u.count}</span>
                        <span style={{ fontWeight: 800, width: 56, textAlign: "right" }}>{formatTokens(u.amt)}</span>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", paddingBottom: 4 }}>
                      <span style={{ fontSize: 15, fontWeight: 800 }}>Recent activity</span>
                      {acc.nextBefore && (
                        <Link className="lk" href="/plans">
                          See all
                        </Link>
                      )}
                    </div>
                    {!acc.history.length && <span style={{ padding: "8px 0", borderTop: "1px solid #EEF2F7", fontSize: 14, color: "#4A5B73" }}>No activity yet.</span>}
                    {acc.history.map((m) => {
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
                </>
              )}
            </div>
          )}
        </section>
      </div>

      {toast && (
        <div key={toast.text} className={`toast${toast.bad ? " bad" : ""}`} role={toast.bad ? "alert" : "status"}>
          <Svg d={toast.bad ? P.alert : P.check} style={{ width: 16, height: 16, color: "#5BE39B", strokeWidth: 2.6 }} />
          {toast.text}
        </div>
      )}

      {modal === "preview" && (
        <div className="ov" onClick={closeModal}>
          <div {...modalProps("CV preview", 560)}>
            <div className="mh">
              <h3>Master CV</h3>
              {closeX}
            </div>
            <div style={{ padding: "26px 30px", borderRadius: 12, border: "1px solid #E1E8F0", background: "#fff", display: "flex", flexDirection: "column", gap: 12, boxShadow: "0 2px 10px rgba(11,27,51,.06)" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 3, paddingBottom: 10, borderBottom: "2px solid #0B1B33" }}>
                <span style={{ fontSize: 20, fontWeight: 800 }}>{user?.full_name}</span>
                <span style={{ fontSize: 12.5, color: "#4A5B73" }}>{[about?.city, user?.phone, about?.linkedin].filter(Boolean).join(" · ")}</span>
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
              {!about?.summary && !exps.length && !profile?.skills.length && !edu && <span style={{ fontSize: 13, color: "#4A5B73" }}>{reading || analyzing ? "Plato is reading your CV. This fills in a few seconds." : "Plato hasn't read the details of this CV yet. Open the file to see it as you uploaded it."}</span>}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-s" onClick={() => void openFile()}>
                <Svg d={P.open} style={{ width: 16, height: 16 }} />
                Open the file
              </button>
              <button type="button" className="btn btn-p" onClick={() => (closeModal(), cvInput.current?.click())}>
                Replace CV
              </button>
            </div>
          </div>
        </div>
      )}

      {modal === "pw" && user?.no_password && (
        <div className="ov" onClick={closeModal}>
          <form {...modalProps("Set a password", 440)} onSubmit={(e) => (e.preventDefault(), void mailPw())}>
            <div className="mh">
              <h3>Set a password</h3>
              {closeX}
            </div>
            <span style={{ fontSize: 14.5, lineHeight: 1.5, color: "#33445C" }}>You sign in with Google, so there is no password yet. We&apos;ll email a link to {user.email} where you can choose one.</span>
            {pwErr && (
              <span className="ferr" role="alert" style={{ fontSize: 13 }}>
                {pwErr}
              </span>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <button type="button" className="btn btn-s" onClick={closeModal}>
                Cancel
              </button>
              <button type="submit" className="btn btn-p" autoFocus disabled={!!busy}>
                {busy === "pw" && spin}
                Email me the link
              </button>
            </div>
          </form>
        </div>
      )}

      {modal === "pw" && !user?.no_password && (
        <div className="ov" onClick={closeModal}>
          <form {...modalProps("Change password", 440)} onSubmit={(e) => (e.preventDefault(), void savePw())}>
            <div className="mh">
              <h3>Change password</h3>
              {closeX}
            </div>
            <div className="fl">
              <label htmlFor="pw1">Current password</label>
              <input id="pw1" className="inp" type="password" autoComplete="current-password" autoFocus value={pw1} onChange={(e) => (setPw1(e.target.value), setPwErr(""))} />
            </div>
            <div className="fl">
              <label htmlFor="pw2">New password</label>
              <input id="pw2" className="inp" type="password" autoComplete="new-password" placeholder="At least 8 characters" value={pw2} onChange={(e) => (setPw2(e.target.value), setPwErr(""))} />
            </div>
            <span style={{ fontSize: 13, color: "#4A5B73" }}>You stay signed in here. Other devices and Plato Apply in Chrome are signed out.</span>
            {pwErr && (
              <span className="ferr" role="alert" style={{ fontSize: 13 }}>
                {pwErr}
              </span>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <button type="button" className="btn btn-s" onClick={closeModal}>
                Cancel
              </button>
              <button type="submit" className="btn btn-p" disabled={!!busy}>
                {busy === "pw" && spin}
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {modal === "email" && <EmailDialog onClose={closeModal} closeX={closeX} />}

      {modal === "top" && (
        <div className="ov" onClick={closeModal}>
          <div {...modalProps("Top up tokens", 480)}>
            <div className="mh">
              <h3>Top up tokens</h3>
              {closeX}
            </div>
            <span style={{ fontSize: 14, color: "#4A5B73", marginTop: -6 }}>Tokens you buy never expire.</span>
            <div role="radiogroup" aria-label="Token packs" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {packs.map((p, i) => {
                const on = p === pk
                return (
                  <button key={p.key} type="button" role="radio" className={`pack${on ? " on" : ""}`} aria-checked={on} onClick={() => setPack(i)}>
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
            </div>
            <button type="button" className="btn btn-p" style={{ height: 46 }} disabled={!pk || !!busy} onClick={() => void buy()}>
              {busy === "buy" && spin}
              {pk ? `Buy ${pk.amount} tokens · ${pk.price}` : "Buy tokens"}
            </button>
          </div>
        </div>
      )}

      {modal === "confirm" && (
        <div className="ov" onClick={closeModal}>
          <div {...modalProps(cf.title, 420, "alertdialog")}>
            <h3 style={{ margin: 0, fontSize: 19, fontWeight: 800 }}>{cf.title}</h3>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.5, color: "#4A5B73" }}>{cf.text}</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <button type="button" className="btn btn-s" autoFocus onClick={closeModal}>
                Cancel
              </button>
              <button type="button" className={`btn ${cf.cls}`} disabled={!!busy} onClick={() => void runConfirm()}>
                {busy === "confirm" && spin}
                {cf.btn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
