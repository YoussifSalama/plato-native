"use client"

import { Suspense, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { PlatoMark } from "@/components/plato-orb"
import { OnboardingHeader, Ico, ICONS, fileSize } from "@/app/onboarding/components/onboarding-header"
import { analyzeProfile, deleteDocument, getDocumentsStatus, getProfile, listDocuments, replaceDocument, uploadDocument } from "@/lib/documents/api"
import { acceptFor, type DocumentType, type JobSeekerDocument, type JobSeekerProfile } from "@/lib/documents/schema"
import { getMe, safeNext } from "@/lib/auth/api"

// Step 1 of 3, design board 1a "Your documents": the CV (required) on the left, every other file an
// application might ask for on the right. Each tile is its own document type.
type Tile = { id: string; name: string; hint: string; icon: string; type: DocumentType; also?: DocumentType[] }
const TILES: Tile[] = [
  { id: "cover", name: "Cover letter", hint: "Plato adapts it for each job", icon: ICONS.file, type: "COVER_LETTER" },
  { id: "portfolio", name: "Portfolio", hint: "A file or a link", icon: "M3 7h18v13H3zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", type: "PORTFOLIO" },
  { id: "certs", name: "Certificates", hint: "Degrees, courses, licenses", icon: "M12 15a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM8.5 14 7 22l5-3 5 3-1.5-8", type: "CERTIFICATE", also: ["DEGREE"] },
  { id: "visa", name: "Work visa or permit", hint: "e.g. US visa, residence permit", icon: "M4 4h16v16H4zM8 9h8M8 13h5M8 17h3", type: "WORK_PERMIT" },
  { id: "license", name: "Driver's license", hint: "Some jobs ask for it", icon: "M3 6h18v12H3zM7 10h4M7 14h6M16 10h2", type: "LICENSE" },
  { id: "passport", name: "Passport or ID", hint: "Only if a job asks for it", icon: "M6 3h12v18H6zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 17h6", type: "ID_DOCUMENT" },
  { id: "refs", name: "Reference letters", hint: "From past managers", icon: ICONS.file, type: "REFERENCE_LETTER" },
  { id: "other", name: "Something else", hint: "Any file a job might need", icon: ICONS.plus, type: "OTHER" },
]
// The server's limit (documents.controller.ts MAX_SIZE) and the types each slot takes, checked before uploading.
const MAX_FILE = 10 * 1024 * 1024
const badFile = (file: File, accept: string) =>
  file.size > MAX_FILE ? "That file is over 10 MB. Pick a smaller one." : !accept.split(",").some((ext) => file.name.toLowerCase().endsWith(ext)) ? `Pick a ${accept.replaceAll(".", "").toUpperCase().split(",").join(", ").replace(/, (\w+)$/, " or $1")} file.` : null
const tileDocs = (t: Tile, docs: JobSeekerDocument[]) => docs.filter((d) => d.type === t.type || !!t.also?.includes(d.type))

// "Senior SCM & ERP Consultant, about 7 years, based in Cairo. Strongest areas: …"
function cvSummary(p: JobSeekerProfile) {
  const first = p.experiences?.[0]
  const starts = (p.experiences ?? []).map((x) => x.start_date && new Date(x.start_date).getFullYear()).filter(Boolean) as number[]
  const years = starts.length ? new Date().getFullYear() - Math.min(...starts) : null
  const where = p.location?.city ?? p.location?.country
  return {
    lead: first?.title ?? null,
    rest: [years ? `about ${years} years` : null, where ? `based in ${where}` : null].filter(Boolean).join(", "),
    strengths: (p.skills ?? []).slice(0, 3).join(", "),
  }
}

function DocumentsStep() {
  const router = useRouter()
  const back = safeNext(useSearchParams().get("return"))
  const [editing, setEditing] = useState(false)
  const [docs, setDocs] = useState<JobSeekerDocument[] | null>(null)
  const [profile, setProfile] = useState<JobSeekerProfile | null>(null)
  const [profileLoaded, setProfileLoaded] = useState(false)
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Sizes of the files picked on this visit, by document id (the server keeps no size).
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [over, setOver] = useState(false)
  const analyzedFor = useRef<string | null>(null)

  useEffect(() => {
    listDocuments()
      .then(setDocs)
      .catch(() => setDocs([]))
    getProfile()
      .then(setProfile)
      .catch(() => setProfile(null))
      .finally(() => setProfileLoaded(true))
  }, [])
  // Opened from "Complete my details" after onboarding: Continue goes back there.
  useEffect(() => {
    if (back) getMe().then((me) => setEditing(me.onboarding_completed !== false), () => undefined)
  }, [back])

  const cv = docs?.find((d) => d.type === "CV_RESUME")
  const cvReady = cv?.status === "READY"

  // A CV still being read: check again until it is ready or fails.
  useEffect(() => {
    if (!cv || cvReady || cv.status === "FAILED") return
    const id = setInterval(() => listDocuments().then(setDocs).catch(() => undefined), 2500)
    return () => clearInterval(id)
  }, [cv, cvReady])

  // Once a CV is ready and Plato hasn't read this one yet, read it, so the summary shows here.
  useEffect(() => {
    if (!cv || !cvReady || !profileLoaded || analyzedFor.current === cv.id) return
    if (profile?.experiences?.length && analyzedFor.current === null) {
      analyzedFor.current = cv.id
      return
    }
    analyzedFor.current = cv.id
    setReading(true)
    analyzeProfile()
      .then((r) => setProfile(r.profile))
      .catch((e) => setError(e instanceof Error ? e.message : "Plato could not read the CV"))
      .finally(() => setReading(false))
  }, [cv, cvReady, profile, profileLoaded])

  // Documents added since Plato last read the profile (the server decides): read again, then go on.
  async function next() {
    const go = () => router.push(editing && back ? back : "/onboarding/profile")
    const fresh = await getDocumentsStatus().then((r) => r.needs_analysis, () => false)
    if (!fresh) return go()
    setReading(true)
    setError(null)
    try {
      await analyzeProfile()
      go()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Plato could not read your new documents")
    } finally {
      setReading(false)
    }
  }

  async function uploadCv(file: File) {
    const bad = badFile(file, ".pdf,.docx")
    if (bad) return setError(bad)
    setBusy("cv")
    setError(null)
    try {
      // No replacements left: a new CV starts a new batch, which Plato reads from scratch.
      const doc = cv && cv.remaining_replacements !== 0 ? await replaceDocument(cv.id, file) : await uploadDocument(file, "CV_RESUME")
      analyzedFor.current = "new"
      setSizes((cur) => ({ ...cur, [doc.id]: file.size }))
      setDocs((prev) => [...(prev ?? []).filter((d) => d.id !== doc.id && d.type !== "CV_RESUME"), doc])
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed")
    } finally {
      setBusy(null)
    }
  }
  async function uploadTile(t: Tile, file: File) {
    const bad = badFile(file, acceptFor(t.type))
    if (bad) return setError(bad)
    setBusy(t.id)
    setError(null)
    try {
      const doc = await uploadDocument(file, t.type)
      setSizes((cur) => ({ ...cur, [doc.id]: file.size }))
      setDocs((prev) => [...(prev ?? []), doc])
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed")
    } finally {
      setBusy(null)
    }
  }
  // "Added" takes the tile's files away again (the board's toggle: "Remove Portfolio").
  async function removeTile(t: Tile) {
    if (!docs) return
    setBusy(t.id)
    setError(null)
    try {
      const gone = tileDocs(t, docs)
      await Promise.all(gone.map((d) => deleteDocument(d.id)))
      setDocs((prev) => (prev ?? []).filter((d) => !gone.some((g) => g.id === d.id)))
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove the file")
    } finally {
      setBusy(null)
    }
  }
  async function removeCv() {
    if (!cv) return
    setBusy("cv")
    setError(null)
    try {
      await deleteDocument(cv.id)
      setDocs((prev) => (prev ?? []).filter((d) => d.id !== cv.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove the CV")
    } finally {
      setBusy(null)
    }
  }
  // One picked file from a file input; the input is emptied so the same file can be picked again.
  const picked = (e: ChangeEvent<HTMLInputElement>, then: (f: File) => void) => {
    const f = e.target.files?.[0]
    e.target.value = ""
    if (f) then(f)
  }
  // The CV's real file input (visually hidden): the drop zone or the Replace label after it opens it.
  const cvFile = <input id="cv-file" className="fin" type="file" accept=".pdf,.docx" disabled={busy === "cv" || docs === null} aria-label={cv ? "Replace your CV (PDF or Word, up to 10 MB)" : "Choose your CV (PDF or Word, up to 10 MB)"} onChange={(e) => picked(e, (f) => void uploadCv(f))} />
  function onDrop(e: DragEvent) {
    e.preventDefault()
    setOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f && busy !== "cv") void uploadCv(f)
  }

  const added = docs ? TILES.filter((t) => tileDocs(t, docs).length > 0).length : 0
  const summary = profile?.experiences?.length ? cvSummary(profile) : null
  const failed = cv?.status === "FAILED"

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "#F3F7FB" }}>
      <OnboardingHeader step={1} padding="16px 40px" />

      <main className="ob-split ob-pad" style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 1240, margin: "0 auto", padding: "12px 40px 56px", display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.1fr)", gap: 40, alignItems: "center", alignContent: "center" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 24, minWidth: 0 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h1 style={{ margin: 0, fontSize: 34, lineHeight: 1.12, fontWeight: 800, letterSpacing: "-.02em", textWrap: "balance" }}>Give Plato everything an application might ask for</h1>
            <p style={{ margin: 0, fontSize: 15.5, lineHeight: 1.55, color: "#4A5B73" }}>Start with your CV. Add any other documents now, and Plato attaches the right one whenever a job asks for it, so you never stop mid-application to look for a file.</p>
          </div>
          <section aria-labelledby="cv-h" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h2 id="cv-h" style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
              Resume / CV <span style={{ color: "#B42318" }}>*</span>
            </h2>
            {cv ? (
              <>
                <div className={`slot ${cvReady ? "done" : ""}`} style={{ padding: 16 }}>
                  <span className="si" style={failed ? { background: "#FDEDEC", color: "#B42318" } : undefined}>
                    {cvReady ? <Ico d={ICONS.check} /> : failed ? <Ico d={ICONS.file} /> : <Ico d={ICONS.spinner} className="ob-spin" />}
                  </span>
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontSize: 16, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={cv.name ?? undefined}>
                      {cv.name ?? "Your CV"}
                      {sizes[cv.id] ? <span style={{ fontWeight: 500, fontSize: 13.5, color: "#4A5B73" }}> · {fileSize(sizes[cv.id])}</span> : null}
                    </span>
                    {cvReady ? (
                      <span style={{ fontSize: 13.5, color: "#0F5E3A", fontWeight: 600 }}>Read · {cv.page_count ? `${cv.page_count} ${cv.page_count === 1 ? "page" : "pages"} · ` : ""}experience, education and skills added to your profile</span>
                    ) : failed ? (
                      <span style={{ fontSize: 13.5, color: "#B42318", fontWeight: 600 }}>{cv.processing_error ?? "Plato could not read this file. Try a PDF."}</span>
                    ) : (
                      <span style={{ fontSize: 13.5, color: "#4A5B73", fontWeight: 600 }}>Reading your CV…</span>
                    )}
                  </div>
                  {cvFile}
                  <label htmlFor="cv-file" className="add" style={{ color: "#33445C" }}>
                    {busy === "cv" && <Ico d={ICONS.spinner} size={14} className="ob-spin" />}
                    Replace
                  </label>
                  <button type="button" className="add rm" onClick={() => void removeCv()} disabled={busy === "cv"} aria-label="Remove your CV" title="Remove">
                    <Ico d={ICONS.x} size={14} />
                  </button>
                </div>
                {cvReady && (
                  <div style={{ display: "flex", gap: 14, alignItems: "flex-start", padding: "16px 18px", borderRadius: 16, background: "#F0F6FE", border: "1px solid #C9DCF5" }}>
                    <PlatoMark size={30} />
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#0A57B8", letterSpacing: ".02em" }}>PLATO READ YOUR CV</span>
                      {reading || (!summary && !error) ? (
                        <span style={{ fontSize: 15, lineHeight: 1.5, color: "#4A5B73" }}>Reading your experience…</span>
                      ) : !summary ? (
                        <span style={{ fontSize: 15, lineHeight: 1.5, color: "#4A5B73" }}>Plato couldn&apos;t read it this time. Press Continue to try again.</span>
                      ) : (
                        <span style={{ fontSize: 15, lineHeight: 1.5 }}>
                          {summary.lead && <strong>{summary.lead}</strong>}
                          {summary.rest && `${summary.lead ? ", " : ""}${summary.rest}`}.{summary.strengths && ` Strongest areas: ${summary.strengths}.`}
                        </span>
                      )}
                      <span style={{ fontSize: 13.5, color: "#33445C" }}>Next you’ll set your preferences, including expected salary and notice period, so Plato never has to stop and ask you mid-application.</span>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                {cvFile}
                <label
                  htmlFor="cv-file"
                  className={`drop ${over ? "over" : ""}`}
                  onDragOver={(e) => (e.preventDefault(), setOver(true))}
                  onDragLeave={() => setOver(false)}
                  onDrop={onDrop}
                  style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, minHeight: 150, border: "2px dashed #9DBBE3", borderRadius: 20, background: "#fff", color: "#0B1B33", textAlign: "center", padding: 24, font: "inherit" }}
                >
                <span style={{ width: 56, height: 56, borderRadius: 16, background: "#E8F1FC", color: "#0A57B8", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                  {busy === "cv" ? <Ico d={ICONS.spinner} size={26} className="ob-spin" /> : <Ico d={ICONS.upload} size={26} />}
                </span>
                <span style={{ fontWeight: 700, fontSize: 17 }}>
                  Drop your CV here or <span style={{ color: "#0A57B8" }}>choose a file</span>
                </span>
                <span style={{ fontSize: 14, color: "#4A5B73" }}>PDF or Word, up to 10 MB. Plato reads it in about 20 seconds.</span>
                </label>
              </>
            )}
            {error && (
              <p role="alert" style={{ margin: 0, fontSize: 13.5, color: "#B42318" }}>
                {error}
              </p>
            )}
          </section>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" className="btn btn-p" onClick={() => void next()} disabled={!cvReady || reading} style={{ height: 50, padding: "0 28px", fontSize: 16 }}>
              {reading && cvReady && <Ico d={ICONS.spinner} size={18} className="ob-spin" />}
              Continue to your profile
              <Ico d={ICONS.arrow} />
            </button>
            <span style={{ fontSize: 14, color: "#4A5B73" }}>Only the CV is needed to continue.</span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0, paddingTop: 6 }}>
          <section aria-labelledby="more-h" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <h2 id="more-h" style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                Other documents <span style={{ fontWeight: 500, color: "#4A5B73" }}>(optional)</span>
              </h2>
              <span style={{ fontSize: 13.5, color: "#4A5B73" }}>{added} added</span>
            </div>
            <div className="ob-docs" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 10 }}>
              {TILES.map((t) => {
                const files = docs ? tileDocs(t, docs) : []
                const on = files.length > 0
                const size = files.length === 1 ? sizes[files[0].id] : undefined
                return (
                  <div key={t.id} className={`slot ${on ? "done" : ""}`}>
                    <span className="si">
                      <Ico d={on ? ICONS.check : t.icon} />
                    </span>
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                      <span style={{ fontSize: 15, fontWeight: 700 }}>{t.name}</span>
                      {on ? (
                        <span className="fmeta" title={files.map((f) => f.name ?? "").join(", ")}>
                          <span className="fname">{files[0].name ?? "File added"}</span>
                          {size ? <span>· {fileSize(size)}</span> : null}
                          {files.length > 1 ? <span>+ {files.length - 1} more</span> : null}
                        </span>
                      ) : (
                        <span style={{ fontSize: 13, color: "#4A5B73" }}>{t.hint}</span>
                      )}
                    </div>
                    {on ? (
                      <button type="button" className="add rm" disabled={busy === t.id} aria-label={`Remove ${t.name}`} title="Remove" onClick={() => void removeTile(t)}>
                        {busy === t.id ? <Ico d={ICONS.spinner} size={14} className="ob-spin" /> : <Ico d={ICONS.x} size={14} />}
                      </button>
                    ) : (
                      <>
                        <input id={`doc-${t.id}`} className="fin" type="file" accept={acceptFor(t.type)} disabled={busy === t.id || docs === null} aria-label={`Add ${t.name}`} onChange={(e) => picked(e, (f) => void uploadTile(t, f))} />
                        <label htmlFor={`doc-${t.id}`} className="add">
                          {busy === t.id ? <Ico d={ICONS.spinner} size={14} className="ob-spin" /> : "+ Add"}
                        </label>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
          <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderRadius: 14, background: "#fff", border: "1px solid #E1E8F0" }}>
            <svg className="ico" style={{ color: "#0A57B8" }} aria-hidden="true" viewBox="0 0 24 24">
              <rect x="4" y="10" width="16" height="11" rx="2" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3" />
            </svg>
            <span style={{ fontSize: 13.5, lineHeight: 1.5, color: "#33445C" }}>Your documents are encrypted and private. Plato only attaches one when an application asks for it, and you can delete any of them from your profile.</span>
          </div>
        </div>
      </main>
    </div>
  )
}

export default function DocumentsPage() {
  return (
    <Suspense fallback={null}>
      <DocumentsStep />
    </Suspense>
  )
}
