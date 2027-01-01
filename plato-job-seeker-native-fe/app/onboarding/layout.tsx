import type { Metadata } from "next"
import type { ReactNode } from "react"
import localFont from "next/font/local"
import "./onboarding.css"
import { PRIVATE } from "@/lib/site"

export const metadata: Metadata = { robots: PRIVATE }

// The boards' mono face, for the "STEP 1 OF 3" line, the side bar headings and the pairing code.
const mono = localFont({ src: "../fonts/JetBrainsMono.woff2", variable: "--font-jetbrains-mono", weight: "100 800" })

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return <div className={`ob ${mono.variable} flex min-h-dvh flex-1 flex-col`}>{children}</div>
}
