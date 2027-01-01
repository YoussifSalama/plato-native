import type { Metadata } from "next"

// The public address of this app, for search engines and link previews.
export const SITE = "https://jobs.platohiring.com"
export const COMPANY_SITE = "https://platohiring.com"

/** What search engines and link previews show for one public page. `path` is its one true address (canonical). */
export function pageMeta({ title, description, path, keywords }: { title: string; description: string; path: string; keywords?: string[] }): Metadata {
  const images = [{ url: "/og.png", width: 1200, height: 630, alt: "Plato Job Seeker: upload your CV, see the jobs that fit you" }]
  return {
    title,
    description,
    keywords,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, siteName: "Plato Job Seeker", type: "website", locale: "en_US", images },
    twitter: { card: "summary_large_image", title, description, images },
  }
}

/** Pages behind a login or opened from an email link: never in search results. */
export const PRIVATE: Metadata["robots"] = { index: false, follow: false }

/** schema.org breadcrumbs, from the front page down. */
export const breadcrumbs = (...trail: [name: string, path: string][]) => ({
  "@type": "BreadcrumbList",
  itemListElement: [["Plato Job Seeker", "/"] as const, ...trail].map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}${path}` })),
})
