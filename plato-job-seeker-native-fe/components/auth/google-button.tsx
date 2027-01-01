"use client"

import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"

// Off until the Firebase keys are in the build (deploy/env.example).
export const GOOGLE_ON = !!process.env.NEXT_PUBLIC_FIREBASE_API_KEY

const load = () => import("@/lib/auth/google")

export function GoogleButton({ disabled, onToken, onError }: { disabled: boolean; onToken: (idToken: string) => Promise<void>; onError: (message: string | null) => void }) {
  const [busy, setBusy] = useState(false)
  // Loaded before the click: a window opened after a wait is one the browser blocks.
  const lib = useRef<ReturnType<typeof load> | null>(null)
  useEffect(() => {
    lib.current = load()
    lib.current.catch(() => (lib.current = null))
  }, [])
  async function go() {
    onError(null)
    setBusy(true)
    try {
      const { googleIdToken } = await (lib.current ??= load())
      const token = await googleIdToken()
      if (token) await onToken(token)
    } catch (e) {
      onError(e instanceof Error ? e.message : "Something went wrong")
    }
    setBusy(false)
  }
  return (
    <div className="flex flex-col gap-4">
      <Button type="button" variant="outline" size="lg" className="h-14 w-full border-[1.5px] text-[17px]" disabled={disabled || busy} aria-busy={busy} onClick={() => void go()}>
        {busy ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[18px]">
            <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.09 3.57-5.17 3.57-8.81Z" />
            <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.93-2.91l-3.87-3.01c-1.07.72-2.44 1.15-4.06 1.15-3.13 0-5.78-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z" />
            <path fill="#FBBC05" d="M5.28 14.28a7.2 7.2 0 0 1 0-4.56v-3.1h-4a12 12 0 0 0 0 10.76l4-3.1Z" />
            <path fill="#EA4335" d="M12 4.77c1.76 0 3.35.61 4.6 1.8l3.43-3.43A11.97 11.97 0 0 0 1.28 6.62l4 3.1C6.22 6.88 8.87 4.77 12 4.77Z" />
          </svg>
        )}
        Continue with Google
      </Button>
      <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
        <span className="h-px flex-1 bg-border" />
        or with your email
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  )
}
