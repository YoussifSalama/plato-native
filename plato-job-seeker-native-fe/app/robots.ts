import type { MetadataRoute } from "next"
import { headers } from "next/headers"

// Everything behind a login sends a crawler to /login by itself (proxy.ts). Named here: the pages opened from an email link.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host")
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/reset-password", "/verify-email", "/delete-account", "/unsubscribe", "/onboarding", "/integrations"],
    },
    sitemap: `https://${host}/sitemap.xml`,
  }
}
