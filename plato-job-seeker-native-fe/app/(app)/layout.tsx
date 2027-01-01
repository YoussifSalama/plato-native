import type { Metadata } from "next"
import type { ReactNode } from "react"
import localFont from "next/font/local"
import "./board.css"
import { AppShell } from "@/components/app-shell"
import { GlobalAssistant } from "@/components/global-assistant"
import { AgentCursor } from "@/components/agent-cursor"
import { CommandPalette } from "@/components/command-palette"
import { OutOfTokensDialog, TokensCoverDialog } from "@/components/plato-tokens"
import { PageTour } from "@/components/page-tour"
import { UsageBeacon } from "@/components/usage-beacon"
import { PRIVATE } from "@/lib/site"

export const metadata: Metadata = { robots: PRIVATE }

// The boards' mono face (the date line on Home, "YOUR SEARCHES" on Jobs).
const mono = localFont({ src: "../fonts/JetBrainsMono.woff2", variable: "--font-jetbrains-mono", weight: "100 800" })

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${mono.variable} contents`}>
    <AppShell>
      {children}
      <GlobalAssistant />
      {/* ponytail: page guide hidden on owner's request (15 Dec); put <PageTour /> back to show it again. */}
      {false && <PageTour />}
      <CommandPalette />
      <AgentCursor />
      <OutOfTokensDialog />
      <TokensCoverDialog />
      <UsageBeacon />
    </AppShell>
    </div>
  )
}
