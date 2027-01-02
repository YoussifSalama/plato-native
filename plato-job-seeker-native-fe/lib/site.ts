import type { Metadata } from "next"

// One build answers on two addresses (proxy.ts sorts them out): the public site (landing, /search, legal pages) on
// platohiring.com, the app (login, signup and everything behind them) on jobs.platohiring.com. docker-compose.yml passes
// both in. Unset, as on a local run, everything is on one address and the links below stay relative.
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? ""
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? ""
/** A link that works from either address. */
export const onSite = (path: string) => `${SITE_URL}${path}`
export const onApp = (path: string) => `${APP_URL}${path}`

// The public addresses, for search engines and link previews.
export const SITE = SITE_URL || "https://platohiring.com"
export const APP = APP_URL || "https://jobs.platohiring.com"

// The slash at the end is part of the address: Google and the Chrome Web Store have these links on file.
export const TERMS = onSite("/terms/")
export const PRIVACY = onSite("/privacy/")
export const SECURITY = onSite("/security/")

/** What search engines and link previews show for one public page. `path` is its one true address (canonical): on the public site, or a full address for a page of the app. */
export function pageMeta({ title, description, path, keywords }: { title: string; description: string; path: string; keywords?: string[] }): Metadata {
  const images = [{ url: "/og.png", width: 1200, height: 630, alt: "Plato: pick the jobs, Plato applies" }]
  return {
    title,
    description,
    keywords,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, siteName: "Plato", type: "website", locale: "en_US", images },
    twitter: { card: "summary_large_image", title, description, images },
  }
}

/** Pages behind a login or opened from an email link: never in search results. */
export const PRIVATE: Metadata["robots"] = { index: false, follow: false }

/** schema.org breadcrumbs, from the front page down. */
export const breadcrumbs = (...trail: [name: string, path: string][]) => ({
  "@type": "BreadcrumbList",
  itemListElement: [["Plato", "/"] as const, ...trail].map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}${path}` })),
})
