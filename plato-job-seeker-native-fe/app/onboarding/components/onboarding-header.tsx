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
        <div className="steps" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span key={n} className={n <= step ? "on" : undefined} />
          ))}
        </div>
      </div>
    </header>
  )
}

// "245 KB", "1.4 MB": the size shown next to a picked file's name.
const fileSize = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)

export { OnboardingHeader, fileSize }
