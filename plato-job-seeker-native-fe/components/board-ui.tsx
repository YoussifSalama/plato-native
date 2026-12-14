"use client"

import { useState, type CSSProperties } from "react"

// Small pieces the find-jobs boards (2a, 2b, 2c) share: their line icons and the company logo tile.

// The boards' line icons (24-unit paths, stroke 1.8, class "ico" from board.css).
export function Ico({ d, size, style, className }: { d: string | readonly string[]; size?: number; style?: CSSProperties; className?: string }) {
  return (
    <svg className={`ico ${className ?? ""}`} style={{ ...(size ? { width: size, height: size } : {}), ...style }} aria-hidden="true" viewBox="0 0 24 24">
      {(typeof d === "string" ? [d] : d).map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  )
}

export const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  send: ["M22 2 11 13", "M22 2 15 22l-4-9-9-4z"],
  building: ["M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16", "M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4"],
  user: "M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10",
  bell: ["M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0"],
  arrow: "M5 12h14M13 6l6 6-6 6",
  bookmarkHome: "M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  search: "M11 11m-7 0a7 7 0 1 0 14 0a7 7 0 1 0-14 0M20 20l-3.5-3.5",
  filters: "M4 6h16M7 12h10M10 18h4",
  plus: "M12 5v14M5 12h14",
  x: "M18 6 6 18M6 6l12 12",
  left: "m15 18-6-6 6-6",
  right: "m9 18 6-6-6-6",
  sparkle: ["M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z", "M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"],
  file: ["M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "M14 3v6h6"],
} as const

// The boards' "rect x=3 y=7 w=18 h=13 rx=2" briefcase body, drawn as a rect like the board.
export function JobsIco({ size, style }: { size?: number; style?: CSSProperties }) {
  return (
    <svg className="ico" style={{ ...(size ? { width: size, height: size } : {}), ...style }} aria-hidden="true" viewBox="0 0 24 24">
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18" />
    </svg>
  )
}

// "PwC" stays as written; otherwise the first letters of the first two words ("Eram Talent" -> "ET").
export function companyMark(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s&]/gu, " ").split(/\s+/).filter(Boolean)
  if (words.length === 1 && words[0].length <= 3) return words[0]
  return (words.length > 1 ? words.slice(0, 2).map((w) => w[0]) : [...(words[0] ?? "?")].slice(0, 2)).join("").toUpperCase() || "?"
}

// The board's logo slot: the company's own logo when one loads, else the fallback tile with its mark.
// Logo order: the logo the index or job source gave, then the company website's icon.
// ponytail: website icons come from the public favicon service (no key); swap for logo.dev / Brandfetch when a key exists.
export function CompanyTile({ name, logo, domain, className = "logo", style, markStyle }: { name: string; logo?: string | null; domain?: string | null; className?: string; style?: CSSProperties; markStyle?: CSSProperties }) {
  const sources = [logo, domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128` : null].filter((s): s is string => !!s)
  const [failed, setFailed] = useState(0)
  const src = sources[failed]
  return (
    <span className={className} style={style}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`${name} logo`} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed((n) => n + 1)} style={{ width: "76%", height: "76%", objectFit: "contain" }} />
      ) : (
        <span style={markStyle}>{companyMark(name)}</span>
      )}
    </span>
  )
}

// The boards' P mark: the real Plato logo glyph in white on the boards' cyan-to-blue gradient, no shadow.
export function BoardMark({ size, radius, style }: { size: number; radius: number; style?: CSSProperties }) {
  const glyph = Math.round(size * 0.6)
  return (
    <span aria-hidden="true" style={{ width: size, height: size, flex: "none", borderRadius: radius, background: "linear-gradient(135deg,#29C6F0,#0A57B8)", display: "inline-flex", alignItems: "center", justifyContent: "center", ...style }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small static glyph */}
      <img src="/logo-white.png" alt="" width={glyph} height={glyph} style={{ width: glyph, height: glyph }} />
    </span>
  )
}
