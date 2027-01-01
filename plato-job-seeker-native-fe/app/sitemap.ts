import type { MetadataRoute } from "next"
import { headers } from "next/headers"

// The pages worth finding in a search engine: the front page, the first search without an account, and signing up.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = (await headers()).get("host")
  return ["/", "/search", "/signup", "/login"].map((path) => ({ url: `https://${host}${path}` }))
}
