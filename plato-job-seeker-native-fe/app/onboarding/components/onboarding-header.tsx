import type { ReactNode } from "react"
import { PlatoMark } from "@/components/plato-orb"

const NAMES = { 1: "Documents", 2: "Your profile", 3: "Connect" } as const

// The boards' header: the P mark and PLATO on the left, "STEP n OF 3 · NAME" and three bars on the right.
// The same padding on every step, so the title row under it starts at the same height on all three.
function OnboardingHeader({ step }: { step: 1 | 2 | 3 }) {
  return (
    <header className="ob-pad" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "10px 40px", flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <PlatoMark size={36} />
        <span style={{ fontWeight: 800, letterSpacing: ".16em", color: "#0A57B8", fontSize: 16 }}>PLATO</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }} aria-label={`Step ${step} of 3: ${NAMES[step]}`}>
        <span className="eyebrow">
          Step {step} of 3 · {NAMES[step]}
        </span>
        <div className="steps" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span key={n} className={n <= step ? "on" : undefined} />
          ))}
        </div>
      </div>
    </header>
  )
}

// The row every step opens with: the title and one line under it on the left, the step's actions (Back, then
// Continue / Finish) at the top right, level with the title whatever the subtitle's length. On a phone the actions drop under the title and share its width.
function StepTop({ title, sub, children }: { title: string; sub: ReactNode; children: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px 24px", flexWrap: "wrap" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: 720 }}>
        <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.15, fontWeight: 800, letterSpacing: "-.02em", textWrap: "balance" }}>{title}</h1>
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: "#4A5B73" }}>{sub}</p>
      </div>
      <div className="ob-acts" style={{ display: "flex", gap: 10, flex: "none", alignItems: "center" }}>
        {children}
      </div>
    </div>
  )
}

// "245 KB", "1.4 MB": the size shown next to a picked file's name.
const fileSize = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)

export { OnboardingHeader, StepTop, fileSize }
