import type { MetadataRoute } from "next"
import { SITE } from "@/lib/site"

// The pages worth finding in a search engine.
export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/search", "/security/", "/privacy/", "/terms/"].map((path) => ({ url: `${SITE}${path}` }))
}
