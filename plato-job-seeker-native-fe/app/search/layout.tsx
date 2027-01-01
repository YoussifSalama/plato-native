import type { ReactNode } from "react"
import { JsonLd } from "@/components/json-ld"
import { breadcrumbs, pageMeta } from "@/lib/site"

// The page itself runs in the browser, so what search engines read about it lives here.
export const metadata = pageMeta({
  title: "Find Jobs That Match Your CV, No Sign-Up | Plato",
  description: "Upload your CV in PDF or Word and see matching jobs in Egypt, Saudi Arabia or the UAE in about a minute. No account needed for your first search.",
  path: "/search",
  keywords: ["find jobs by CV", "CV job match", "upload CV find jobs", "jobs in Egypt", "jobs in Saudi Arabia", "jobs in UAE"],
})

export default function SearchLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <JsonLd graph={[breadcrumbs(["Find jobs from your CV", "/search"])]} />
      {children}
    </>
  )
}
