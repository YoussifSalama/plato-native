import type { ReactNode } from "react"
import { JetBrains_Mono } from "next/font/google"
import "./onboarding.css"

// The boards' mono face, for the "STEP 1 OF 3" line, the side bar headings and the pairing code.
const mono = JetBrains_Mono({ variable: "--font-jetbrains-mono", subsets: ["latin"], weight: ["500", "700"] })

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return <div className={`ob ${mono.variable} flex min-h-dvh flex-1 flex-col`}>{children}</div>
}
