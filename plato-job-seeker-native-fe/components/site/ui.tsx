import type { ReactNode } from "react"
import { cn } from "cn"

// The public site's small parts, shared by the landing, login and signup, and /search.

const TONES = {
  blue: "bg-primary text-white hover:bg-primary-hover",
  white: "bg-white text-foreground hover:bg-[#eef6ff]",
  pale: "bg-primary-soft text-foreground hover:bg-[#c8e8fc]",
}
const SIZES = { small: "min-h-[50px] px-[22px] text-base whitespace-nowrap", medium: "min-h-14 px-[30px] text-[17px]", large: "min-h-[62px] px-9 text-lg max-[360px]:px-6" }

/** The pill button, as a class: it sits on links, buttons and file labels. */
export const pill = ({ tone = "blue", size = "medium", className }: { tone?: keyof typeof TONES; size?: keyof typeof SIZES; className?: string } = {}) =>
  cn(
    "inline-flex cursor-pointer items-center justify-center rounded-full text-center font-semibold transition-colors duration-150 outline-none focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-foreground has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-foreground disabled:cursor-default disabled:bg-[#e1e8f1] disabled:text-text-secondary",
    TONES[tone],
    SIZES[size],
    className,
  )

export function Tick({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" className={cn("shrink-0 text-primary", className)}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

const TILES = ["bg-primary", "bg-[#0b7fc4]", "bg-[#3f6fe0]"]
export function Initial({ name, index, className }: { name: string; index: number; className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-[11px] text-[17px] font-bold text-white", TILES[index % TILES.length], className)}>
      {name.charAt(0)}
    </span>
  )
}

/** A row that drifts sideways for ever: the children twice, moved by half. Stops under the pointer. */
export function Strip({ children, seconds = 60, back, className }: { children: ReactNode; seconds?: number; back?: boolean; className?: string }) {
  const half = <div className="flex gap-4 pr-4">{children}</div>
  return (
    <div aria-hidden className={cn("group/strip overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_7%,#000_93%,transparent)]", className)} style={{ "--strip-time": `${seconds}s` } as React.CSSProperties}>
      <div className={cn("flex w-max animate-strip group-hover/strip:[animation-play-state:paused] motion-reduce:animate-none", back && "[animation-direction:reverse]")}>
        {half}
        {half}
      </div>
    </div>
  )
}
