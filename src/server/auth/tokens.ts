import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Session cookie tokens. node:crypto only, so the Next.js proxy (Node.js runtime) can verify a cookie's signature
 * without touching the database. The database check (revoked? expired? password changed?) happens in every route
 * and page — the signature check in the proxy is only the first, cheap filter.
 *
 * Cookie value:  v1.<session id: 32 random bytes, base64url>.<HMAC-SHA256(secret, "v1." + id + "." + version)>
 * Rotating AUTH_SESSION_SECRET or changing AUTH_SESSION_VERSION therefore invalidates every cookie at once.
 */
export const SESSION_COOKIE = "devx_session";
export const SESSION_COOKIE_SECURE = "__Host-devx_session";
export const CSRF_COOKIE = "devx_csrf";
export const CSRF_COOKIE_SECURE = "__Host-devx_csrf";
export const CSRF_HEADER = "x-csrf-token";

function hmac(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function newSessionId(): string {
  return randomBytes(32).toString("base64url");
}

/** What is stored in auth_sessions.id_hash (never the id itself). */
export function sessionIdHash(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

export function signSessionToken(id: string, secret: string, version: string): string {
  return `v1.${id}.${hmac(secret, `v1.${id}.${version}`)}`;
}

/** The session id when the signature (and session version) are valid; otherwise null. */
export function verifySessionToken(token: string | undefined | null, secret: string, version: string): string | null {
  if (!token || token.length > 200 || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1" || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  return safeEqual(parts[2], hmac(secret, `v1.${parts[1]}.${version}`)) ? parts[1] : null;
}

/** Per-session CSRF token (double submit: readable cookie + X-CSRF-Token header, checked against this value). */
export function csrfTokenFor(id: string, secret: string): string {
  return hmac(secret, `csrf.${id}`);
}

export function csrfMatches(id: string, secret: string, presented: string | null | undefined): boolean {
  return Boolean(presented) && safeEqual(String(presented), csrfTokenFor(id, secret));
}

/** Both cookie names are accepted on read; the __Host- variant is written whenever the request is HTTPS. */
export function readCookieValue(get: (name: string) => string | undefined, secureName: string, plainName: string): string | undefined {
  return get(secureName) ?? get(plainName);
}
