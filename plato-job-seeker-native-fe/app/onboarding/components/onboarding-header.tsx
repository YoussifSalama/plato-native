import type { CSSProperties } from "react"
import { PlatoMark } from "@/components/plato-orb"

const NAMES = { 1: "Documents", 2: "Your profile", 3: "Connect" } as const

// The boards' header: the P mark and PLATO on the left, "STEP n OF 3 · NAME" and three bars on the right.
// Each board pads it differently (1a 16px, 1b 10px, 1c 24px), so the step brings its own padding.
function OnboardingHeader({ step, padding }: { step: 1 | 2 | 3; padding: string }) {
  return (
    <header className="ob-pad" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding, flexWrap: step === 3 ? "wrap" : undefined }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <PlatoMark size={36} />
        <span style={{ fontWeight: 800, letterSpacing: ".16em", color: "#0A57B8", fontSize: 16 }}>PLATO</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }} aria-label={`Step ${step} of 3: ${NAMES[step]}`}>
        <span className="eyebrow">
          Step {step} of 3 · {NAMES[step]}
        </span>
        <div aria-hidden="true" style={{ display: "flex", gap: 6 }}>
          {[1, 2, 3].map((n) => (
            <span key={n} style={{ width: 28, height: 6, borderRadius: 3, background: n <= step ? "#0A57B8" : "#D5DFEA" }} />
          ))}
        </div>
      </div>
    </header>
  )
}

// The boards' line icons (24-unit paths, stroke 1.8).
function Ico({ d, size, className, style }: { d: string | string[]; size?: number; className?: string; style?: CSSProperties }) {
  return (
    <svg className={`ico ${className ?? ""}`} style={{ ...(size ? { width: size, height: size } : {}), ...style }} aria-hidden="true" viewBox="0 0 24 24">
      {(Array.isArray(d) ? d : [d]).map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  )
}

const ICONS = {
  arrow: "M5 12h14M13 6l6 6-6 6",
  check: "M20 6 9 17l-5-5",
  x: "M18 6 6 18M6 6l12 12",
  plus: "M12 5v14M5 12h14",
  upload: ["M12 16V4M7 9l5-5 5 5", "M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"],
  file: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6",
  spinner: "M12 3a9 9 0 1 0 9 9",
}

// "245 KB", "1.4 MB": the size shown next to a picked file's name.
const fileSize = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)

export { OnboardingHeader, Ico, ICONS, fileSize }
