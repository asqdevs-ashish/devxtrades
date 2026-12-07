import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { fail } from "@/lib/api/respond";
import { rejectCrossSite } from "@/lib/api/guard";
import { flushBackgroundWrites, isDatabaseError } from "../db";
import { prepareRuntime } from "../runtime";
import { authConfig } from "./config";
import { validateSession, type ActiveSession, type IssuedSession } from "./sessions";
import {
  CSRF_COOKIE,
  CSRF_COOKIE_SECURE,
  CSRF_HEADER,
  csrfMatches,
  readCookieValue,
  SESSION_COOKIE,
  SESSION_COOKIE_SECURE,
} from "./tokens";

/**
 * Server-side authentication for every private Route Handler. The proxy (src/proxy.ts) only filters obviously
 * unauthenticated requests by signature; THIS check is authoritative (database: revoked / expired / password changed).
 *
 *   const auth = await requireApiSession(req);        // GET
 *   const auth = await requireApiSession(req, true);  // POST/PUT/PATCH/DELETE: also same-origin + CSRF token
 *   if (auth instanceof Response) return auth;
 */
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isSecureRequest(req: NextRequest | Request): boolean {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (proto) return proto === "https";
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

function cookieGetter(req: NextRequest) {
  return (name: string) => req.cookies.get(name)?.value;
}

export function sessionCookieOf(req: NextRequest): string | undefined {
  return readCookieValue(cookieGetter(req), SESSION_COOKIE_SECURE, SESSION_COOKIE);
}

/** Session + CSRF cookies. HttpOnly session cookie; the CSRF cookie is readable by the page (double submit). */
export function setSessionCookies(res: NextResponse, issued: IssuedSession, secure: boolean): void {
  const base = {
    path: "/",
    sameSite: "lax" as const,
    secure,
    ...(issued.maxAgeSeconds !== null ? { maxAge: issued.maxAgeSeconds } : {}),
  };
  // __Host- prefix on HTTPS: the browser then guarantees Secure, Path=/ and no Domain attribute.
  res.cookies.set({ name: secure ? SESSION_COOKIE_SECURE : SESSION_COOKIE, value: issued.token, httpOnly: true, ...base });
  res.cookies.set({ name: secure ? CSRF_COOKIE_SECURE : CSRF_COOKIE, value: issued.csrf, httpOnly: false, ...base });
}

export function clearSessionCookies(res: NextResponse, secure: boolean): void {
  for (const name of [SESSION_COOKIE, CSRF_COOKIE]) {
    res.cookies.set({ name, value: "", path: "/", maxAge: 0, sameSite: "lax", secure, httpOnly: name === SESSION_COOKIE });
  }
  if (secure) {
    for (const name of [SESSION_COOKIE_SECURE, CSRF_COOKIE_SECURE]) {
      res.cookies.set({ name, value: "", path: "/", maxAge: 0, sameSite: "lax", secure: true, httpOnly: name === SESSION_COOKIE_SECURE });
    }
  }
}

export function databaseFailure(err: unknown): NextResponse {
  if (isDatabaseError(err)) return fail(503, err.code, err.message);
  console.error("[devxtrades] auth check failed:", err);
  return fail(503, "AUTH_UNAVAILABLE", "DEVXTRADES could not verify the session (server error). Nothing was changed.");
}

/** Validated session for this request, or null (no exception for a bad cookie). Database errors propagate. */
export async function requestSession(req: NextRequest): Promise<ActiveSession | null> {
  return validateSession(sessionCookieOf(req));
}

export async function requireApiSession(req: NextRequest, mutating = UNSAFE.has(req.method)): Promise<ActiveSession | NextResponse> {
  const cfg = authConfig();
  if (!cfg.configured) {
    return fail(503, "AUTH_NOT_CONFIGURED", "Sign-in is not configured on this server. Set AUTH_USERNAME, AUTH_PASSWORD and AUTH_SESSION_SECRET in .env.local (or in Vercel) and restart — see AUTH_SETUP_HINGLISH.md.");
  }
  if (mutating) {
    const blocked = rejectCrossSite(req);
    if (blocked) return blocked;
  }
  let session: ActiveSession | null;
  try {
    session = await requestSession(req);
  } catch (err) {
    return databaseFailure(err);
  }
  if (!session) {
    const res = fail(401, "UNAUTHENTICATED", "Sign in to DEVXTRADES first.");
    if (sessionCookieOf(req)) clearSessionCookies(res, isSecureRequest(req));
    return res;
  }
  if (mutating && !csrfMatches(session.id, cfg.secret, req.headers.get(CSRF_HEADER))) {
    return fail(403, "CSRF_FAILED", "Security token missing or invalid. Reload the page and try again.");
  }
  try {
    await prepareRuntime();
  } catch (err) {
    return databaseFailure(err);
  }
  // Vercel: keep the Function alive until background writes (request budgets, last-success times) reached Turso.
  after(flushBackgroundWrites);
  return session;
}

/** Cron / scheduler endpoints: `Authorization: Bearer <CRON_SECRET>` (what Vercel Cron sends), constant-time compare. */
export function requireCronSecret(req: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 16) {
    return fail(503, "CRON_NOT_CONFIGURED", "CRON_SECRET is not set (at least 16 random characters).");
  }
  const presented = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return fail(401, "UNAUTHENTICATED", "Invalid cron secret.");
  return null;
}
