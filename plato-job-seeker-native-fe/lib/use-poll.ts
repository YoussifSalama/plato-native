import { useCallback, useEffect, useRef, useState } from "react"
import { errorText } from "@/lib/applications/api"

// Reads `load` now, every `ms` while this tab is visible, and at once when applications change or the tab is back.
// Answers that arrive out of order are dropped. `key`: what is being read; a new key starts over.
export function usePoll<T>(key: string, load: () => Promise<T>, ms: (data: T | null) => number) {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key, data: null, error: null })
  const ref = useRef({ load, ms })
  useEffect(() => {
    ref.current = { load, ms }
  })
  const run = useRef<() => Promise<void>>(async () => undefined)
  useEffect(() => {
    let alive = true
    let timer = 0
    let turn = 0
    let last: T | null = null
    const read = async () => {
      window.clearTimeout(timer)
      const mine = ++turn
      try {
        const data = await ref.current.load()
        if (!alive || mine !== turn) return
        last = data
        setState({ key, data, error: null })
      } catch (e) {
        if (!alive || mine !== turn) return
        // What is on screen stays; the error shows only when there is nothing to show.
        setState((s) => ({ key, data: s.key === key ? s.data : null, error: errorText(e, "Could not load this. Check your connection and try again.") }))
      }
      if (document.visibilityState === "visible") timer = window.setTimeout(read, ref.current.ms(last))
    }
    run.current = read
    const back = () => document.visibilityState === "visible" && void read()
    void read()
    window.addEventListener("plato:applications-changed", read)
    document.addEventListener("visibilitychange", back)
    return () => {
      alive = false
      window.clearTimeout(timer)
      window.removeEventListener("plato:applications-changed", read)
      document.removeEventListener("visibilitychange", back)
    }
  }, [key])
  const reload = useCallback(() => run.current(), [])
  const same = state.key === key
  return { data: same ? state.data : null, error: same ? state.error : null, reload }
}
