import type { MetadataRoute } from "next"
import { SITE } from "@/lib/site"

// Nothing is blocked here on purpose: private pages carry "noindex", and a crawler has to open a page to read that.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/" }, sitemap: `${SITE}/sitemap.xml` }
}
