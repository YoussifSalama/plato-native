// A live event stream that is open only while this tab is visible, and comes back by itself when it drops.
//
// Why only while visible: in dev (and anywhere the API is served over HTTP/1.1) Chrome allows 6 open connections per
// host across ALL tabs. Every Plato tab used to hold its streams forever, so a few open tabs starved every
// other request and pages sat on their skeletons. A hidden tab now gives its connection back.
//
// Why our own reconnect: after an HTTP error (the server restarting during a deploy answers 502) the browser gives an
// EventSource up for good, and a connection cut by sleep or a network change can look open for hours. The server
// pings every 25 s (notifications/live.ts), so a minute of silence means it is dead.
//
// `onResume` catches up on whatever happened while there was no connection.
// ponytail: per-tab streams; share one across tabs (BroadcastChannel) only if visible tabs still starve.
const SILENCE_MS = 60_000
const RETRY_MS = [2_000, 5_000, 15_000, 30_000]

export function liveSource(url: string, onMessage: (e: MessageEvent) => void, onResume?: () => void): () => void {
  let es: EventSource | null = null
  let missed = false // something may have happened since the last message
  let tries = 0
  let retry = 0
  let quiet = 0
  const close = () => {
    window.clearTimeout(retry)
    window.clearTimeout(quiet)
    es?.close()
    es = null
  }
  const again = () => {
    close()
    missed = true
    retry = window.setTimeout(open, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)])
  }
  const heard = () => {
    window.clearTimeout(quiet)
    quiet = window.setTimeout(again, SILENCE_MS)
  }
  const open = () => {
    if (es) return
    window.clearTimeout(retry)
    es = new EventSource(url, { withCredentials: true })
    heard()
    es.onopen = () => {
      tries = 0
      heard()
      if (missed) onResume?.()
      missed = false
    }
    es.addEventListener("ping", heard)
    es.onmessage = (e) => {
      heard()
      onMessage(e)
    }
    es.onerror = again
  }
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      // Caught up at once, not when the stream opens: it may take a few tries.
      onResume?.()
      missed = false
      tries = 0
      open()
    } else close()
  }
  if (document.visibilityState === "visible") open()
  document.addEventListener("visibilitychange", onVisibility)
  return () => {
    document.removeEventListener("visibilitychange", onVisibility)
    close()
  }
}
