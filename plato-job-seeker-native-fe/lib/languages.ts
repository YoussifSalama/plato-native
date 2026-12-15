// Every language with an ISO 639-1 code, by its English name. The server checks answers against the same list.
const NAMES = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" })
const A = "abcdefghijklmnopqrstuvwxyz"
const of = (code: string) => {
  try {
    return NAMES.of(code)
  } catch {
    return undefined
  }
}
export const ALL_LANGUAGES = [...new Set([...A].flatMap((a) => [...A].map((b) => of(a + b))).filter((n): n is string => !!n))].sort((x, y) => x.localeCompare(y))
