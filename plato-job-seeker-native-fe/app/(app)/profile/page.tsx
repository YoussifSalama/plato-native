import { redirect } from "next/navigation"
import { SECTIONS, type Sec } from "./sections"

// /profile opens About you. Links from before each section had its own page (?tab=cv, ?tab=answers&answer=1,
// and the older ?tab=resumes / documents / experience / looking) land on the section's page, other params kept.
const OLD_TABS: Record<string, Sec> = { resumes: "cv", documents: "cv", experience: "about", looking: "about" }

export default async function ProfileIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const tab = typeof params.tab === "string" ? params.tab : ""
  const sec: Sec = (SECTIONS as readonly string[]).includes(tab) ? (tab as Sec) : (OLD_TABS[tab] ?? "about")
  const keep = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (k !== "tab" && typeof v === "string") keep.set(k, v)
  const q = keep.toString()
  redirect(`/profile/${sec}${q ? `?${q}` : ""}`)
}
