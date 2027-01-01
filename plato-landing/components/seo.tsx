import type { Metadata } from "next";
import Link from "next/link";

export const SITE = "https://platohiring.com";

/** What search engines and link previews show for one page. `path` is its one true address (canonical). */
export function pageMeta({ title, description, path, keywords }: { title: string; description: string; path: string; keywords?: string[] }): Metadata {
  const images = [{ url: "/og.png", width: 1200, height: 630, alt: "Plato: hiring and job search, done in the open" }];
  return {
    title,
    description,
    keywords,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, siteName: "Plato", type: "website", locale: "en_US", images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

/** Structured data for search engines (schema.org). "<" is escaped so no text in it can close the tag. */
export function JsonLd({ graph }: { graph: object[] }) {
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

/** "Home / This page" at the top of an inner page, and the same for search engines. */
export function Crumbs({ name, path }: { name: string; path: string }) {
  const trail = [["Plato", "/"], [name, path]];
  return (
    <>
      <JsonLd graph={[{ "@type": "BreadcrumbList", itemListElement: trail.map(([n, p], i) => ({ "@type": "ListItem", position: i + 1, name: n, item: `${SITE}${p}` })) }]} />
      <nav className="crumbs" aria-label="Breadcrumb"><ol><li><Link href="/">Home</Link></li><li aria-current="page">{name}</li></ol></nav>
    </>
  );
}
