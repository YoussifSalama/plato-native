import { NextRequest, NextResponse } from "next/server"
import { APP_URL, SITE_URL } from "@/lib/site"

// The public site's pages (platohiring.com), open to anyone. Everything else is the app (jobs.platohiring.com).
const LEGAL = ["/privacy", "/terms", "/security"]
const SITE_PAGES = [...LEGAL, "/search", "/welcome"]
// Pages of the app anyone may open, signed in or not.
const PUBLIC = ["/forgot-password", "/reset-password", "/verify-email", "/delete-account", "/unsubscribe"]
// Pages only for the signed-out: a signed-in visitor goes home.
const AUTH = ["/login", "/signup"]
const under = (path: string, list: string[]) => list.some((p) => path === p || path.startsWith(`${p}/`))

const hostOf = (url: string) => (url ? new URL(url).host : null)
const SITE_HOST = hostOf(SITE_URL)
const APP_HOST = hostOf(APP_URL)

// ponytail: presence-only check, no signature verification — the real
// authorization boundary is the backend's JwtAuthGuard. Verifying the JWT
// here would need an edge-compatible JWT lib for what's only a UX redirect.
// A dead cookie is cleared by the app's 401 handling (lib/api-client.ts), so /login ⇄ / can't loop.
export function proxy(request: NextRequest) {
  const { search } = request.nextUrl
  const asked = request.nextUrl.pathname
  // "/jobs/" and "/jobs" are one page; the legal pages are the ones that keep the slash (next.config.ts). Doubled
  // slashes go too: "//other.com" in a redirect would leave the site.
  const pathname = asked.replace(/\/{2,}/g, "/").replace(/(.)\/$/, "$1")
  const to = (path: string, status = 307) => NextResponse.redirect(new URL(path, request.url), status)
  const hasSession = request.cookies.has("access_token")
  const host = request.headers.get("host")

  // Each page on its own address. A local run has one address for both, so neither of these applies.
  if (host === SITE_HOST && pathname !== "/" && !under(pathname, SITE_PAGES)) return to(`${APP_URL}${pathname}${search}`)
  if (host === APP_HOST && under(pathname, SITE_PAGES)) return to(`${SITE_URL}${pathname === "/welcome" ? "/" : LEGAL.includes(pathname) ? `${pathname}/` : pathname}${search}`)

  if (LEGAL.includes(pathname)) return asked.endsWith("/") ? NextResponse.next() : to(`${pathname}/${search}`, 308)
  if (asked !== pathname) return to(`${pathname}${search}`, 308)

  // The public site's front page is the landing, signed in or not. On one address, only for the signed-out.
  if (pathname === "/" && (host === SITE_HOST || (!hasSession && host !== APP_HOST))) return NextResponse.rewrite(new URL("/welcome", request.url))
  // Signed in already and came from a plan on the landing: to its payment, not home.
  if (under(pathname, AUTH)) return hasSession ? to(request.cookies.get("plato_plan")?.value ? "/plans" : "/") : NextResponse.next()
  if (under(pathname, [...PUBLIC, ...SITE_PAGES])) return NextResponse.next()
  if (!hasSession) {
    // The app's front door is the login page; any other page comes back after it.
    const login = new URL("/login", request.url)
    if (pathname !== "/") login.searchParams.set("next", pathname + search)
    return NextResponse.redirect(login)
  }
  return NextResponse.next()
}

export const config = {
  // Every page; not Next's own files or anything with a file extension (public/ assets).
  matcher: ["/((?!_next/|.*\\.\\w+$).*)"],
}
