import { NextResponse, type NextRequest } from "next/server";
import { authConfig } from "@/server/auth/config";
import { readCookieValue, SESSION_COOKIE, SESSION_COOKIE_SECURE, verifySessionToken } from "@/server/auth/tokens";

/**
 * First line of defence: a request without a correctly SIGNED session cookie never reaches a private page or API.
 * Pages → redirect to /login?next=…, APIs → 401 JSON. This is a cheap signature check only (no database); every
 * private route and the (app) layout verify the session again against the database (revoked / expired / password
 * changed), as the Next.js data-security guidance requires.
 *
 * Public: /login, /offline, /api/auth/login, /api/health, /api/cron/* (own secret), static assets, the PWA manifest,
 * icons and the service worker (excluded by the matcher below).
 */
const PUBLIC_PAGES = new Set(["/login", "/offline"]);
const PUBLIC_API = ["/api/auth/login", "/api/health", "/api/cron/"];

function isPublic(pathname: string): boolean {
  return PUBLIC_PAGES.has(pathname) || PUBLIC_API.some((p) => (p.endsWith("/") ? pathname.startsWith(p) : pathname === p));
}

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();
  const cfg = authConfig();
  const token = readCookieValue((n) => req.cookies.get(n)?.value, SESSION_COOKIE_SECURE, SESSION_COOKIE);
  const signed = cfg.configured && Boolean(verifySessionToken(token, cfg.secret, cfg.sessionVersion));
  if (signed) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      cfg.configured
        ? { error: { code: "UNAUTHENTICATED", message: "Sign in to DEVXTRADES first." } }
        : { error: { code: "AUTH_NOT_CONFIGURED", message: "Sign-in is not configured on this server. Set AUTH_USERNAME, AUTH_PASSWORD and AUTH_SESSION_SECRET in .env.local (or in Vercel) and restart — see AUTH_SETUP_HINGLISH.md." } },
      { status: cfg.configured ? 401 : 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  const login = new URL("/login", req.url);
  if (pathname !== "/") login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: [
    // Everything except Next.js build assets, the PWA manifest / icons / service worker and the favicon.
    "/((?!_next/static|_next/image|icons/|manifest\\.webmanifest$|sw\\.js$|icon\\.svg$|favicon\\.ico$|robots\\.txt$).*)",
  ],
};
