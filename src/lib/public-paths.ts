/**
 * Pages that open without signing in. Exact pages, plus prefixes. "/track" (the internal search
 * page) is NOT public, while "/track/<id>" (the customer-facing tracking page) is.
 */
const PUBLIC_PAGES = ["/login", "/setup"];
const PUBLIC_PREFIXES = ["/t/", "/track/", "/auth/", "/api/"];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PAGES.includes(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
}
