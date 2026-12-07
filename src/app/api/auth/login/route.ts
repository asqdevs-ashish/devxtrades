import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { fail } from "@/lib/api/respond";
import { readJson, rejectCrossSite } from "@/lib/api/guard";
import { safeRedirect } from "@/lib/auth/redirect";
import { authConfig } from "@/server/auth/config";
import { databaseFailure, isSecureRequest, setSessionCookies } from "@/server/auth/guard";
import { decoyHash, verifyPassword, verifyPlainPassword } from "@/server/auth/password";
import { addressKey, clearFailures, clientAddress, GLOBAL_KEY, lockState, recordFailure } from "@/server/auth/rateLimit";
import { createSession } from "@/server/auth/sessions";

export const dynamic = "force-dynamic";

interface Body {
  username?: unknown;
  password?: unknown;
  remember?: unknown;
  standalone?: unknown;
  next?: unknown;
}

/** One generic message for every wrong-credential case: never says which field was wrong. */
const INVALID = "Incorrect username or password.";

function sameText(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

function lockedResponse(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return fail(429, "LOCKED", `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`, {
    retryAfterSeconds: seconds,
  });
}

export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const cfg = authConfig();
  if (!cfg.configured) {
    return fail(503, "AUTH_NOT_CONFIGURED", "Sign-in is not configured on this server yet. Set AUTH_USERNAME, AUTH_PASSWORD and AUTH_SESSION_SECRET in .env.local (or in Vercel) and restart — see AUTH_SETUP_HINGLISH.md.");
  }
  let body: Body;
  try {
    body = await readJson<Body>(req, 8 * 1024);
  } catch {
    return fail(400, "BAD_REQUEST", "Send username and password.");
  }
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password || username.length > 200 || password.length > 1024) return fail(400, "BAD_REQUEST", "Enter your username and password.");
  const remember = body.remember !== false;

  const ipKey = addressKey(cfg, clientAddress(req.headers));
  try {
    const lock = await lockState([ipKey, GLOBAL_KEY]);
    if (lock.locked) {
      const res = lockedResponse(lock.retryAfterSeconds);
      res.headers.set("Retry-After", String(lock.retryAfterSeconds));
      return res;
    }
    // Username and password are always both checked, in constant time, so a wrong username and a wrong password take
    // the same time and get the same answer. AUTH_PASSWORD: HMAC + timingSafeEqual; AUTH_PASSWORD_HASH: scrypt (with a
    // decoy hash for a wrong username).
    const userOk = sameText(username, cfg.username);
    const passOk =
      cfg.passwordMode === "password"
        ? verifyPlainPassword(password, cfg.password)
        : await verifyPassword(password, userOk ? cfg.passwordHash : await decoyHash());
    if (!userOk || !passOk) {
      const after = await recordFailure(cfg, ipKey);
      if (after.locked) {
        const res = lockedResponse(after.retryAfterSeconds);
        res.headers.set("Retry-After", String(after.retryAfterSeconds));
        return res;
      }
      return fail(401, "INVALID_CREDENTIALS", INVALID);
    }
    await clearFailures(ipKey);
    const issued = await createSession({ remember, userAgent: req.headers.get("user-agent"), standalone: body.standalone === true });
    const res = NextResponse.json(
      { ok: true, redirect: safeRedirect(typeof body.next === "string" ? body.next : "/"), remember, expiresAt: issued.expiresAt },
      { headers: { "Cache-Control": "no-store" } },
    );
    setSessionCookies(res, issued, isSecureRequest(req));
    return res;
  } catch (err) {
    return databaseFailure(err);
  }
}
