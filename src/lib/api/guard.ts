import type { NextRequest, NextResponse } from "next/server";
import { fail } from "./respond";

/**
 * Mutating endpoints only accept same-origin browser requests (or local tools that send no Origin /
 * Sec-Fetch-Site header). Together with the SameSite=Lax session cookie and the per-session CSRF token
 * (src/server/auth/guard.ts) this blocks another website from changing provider keys or resetting data.
 */
export function rejectCrossSite(req: NextRequest | Request): NextResponse | null {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return fail(403, "CROSS_SITE", "Cross-site requests are not allowed");
  }
  const origin = req.headers.get("origin");
  if (origin) {
    const host = req.headers.get("host");
    try {
      if (!host || new URL(origin).host !== host) return fail(403, "CROSS_SITE", "Origin does not match host");
    } catch {
      return fail(403, "CROSS_SITE", "Invalid Origin header");
    }
  }
  return null;
}

export async function readJson<T>(req: Request, maxBytes = 30 * 1024 * 1024): Promise<T> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new Error("Request body too large");
  const text = await req.text();
  if (text.length > maxBytes) throw new Error("Request body too large");
  return JSON.parse(text) as T;
}
