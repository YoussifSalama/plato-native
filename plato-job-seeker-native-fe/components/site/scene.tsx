import type { CSSProperties } from "react"
import Image from "next/image"
import { cn } from "cn"

// The coast the public site is drawn on (public/site, from the business owner's concept). All decorative: put the
// pieces in an aria-hidden box that is relative and clips.

type Piece = { className?: string; style?: CSSProperties }

function Art({ src, w, h, className, style, eager }: Piece & { src: string; w: number; h: number; eager?: boolean }) {
  return <Image src={`/site/${src}.svg`} alt="" width={w} height={h} unoptimized loading={eager ? "eager" : "lazy"} className={cn("pointer-events-none absolute h-auto max-w-none select-none", className)} style={style} />
}

export const Sea = ({ className, ...p }: Piece) => <Art src="sea" w={1400} h={190} eager className={cn("left-0 h-[190px] w-full object-cover object-bottom", className)} {...p} />
export const Boat = ({ className, ...p }: Piece) => <Art src="boat" w={64} h={74} className={cn("w-[58px] animate-sail motion-reduce:animate-none", className)} {...p} />
export const Temple = (p: Piece) => <Art src="temple" w={440} h={638} eager {...p} />
export const OliveTree = (p: Piece) => <Art src="olive-tree" w={390} h={528} eager {...p} />

const MOVES = { bob: "animate-bob", late: "animate-bob-late", fly: "animate-fly opacity-0" }
export const Plane = ({ move = "bob", className, ...p }: Piece & { move?: keyof typeof MOVES }) => <Art src="paper-plane" w={100} h={76} className={cn(MOVES[move], "motion-reduce:animate-none", className)} {...p} />

export function SiteLogo({ height = 32 }: { height?: number }) {
  return <Image src="/site/logo.png" alt="Plato" width={314} height={108} className="w-auto" style={{ height }} />
}
