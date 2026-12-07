import { createHmac } from "node:crypto";
import { getStore } from "../db";
import type { AuthConfig } from "./config";

/**
 * Failed sign-in tracking + temporary lockout, stored in the database (auth_login_attempts) so it holds across every
 * Vercel Function instance and across redeploys — an in-memory counter would reset on each new instance.
 *
 * Two counters per failed attempt:
 *  - per client address (HMAC-hashed with the session secret; the raw IP is never stored): AUTH_LOGIN_MAX_ATTEMPTS
 *    failures within AUTH_LOGIN_LOCKOUT_MINUTES lock that address for AUTH_LOGIN_LOCKOUT_MINUTES;
 *  - one global counter with 4× the limit, against attackers rotating addresses.
 * A locked request is refused before the password is checked, even if it is correct. A successful sign-in clears the
 * address counter. Trade-off (documented): a distributed attacker can trigger the global lockout and keep the owner
 * out for the lockout period; they still cannot guess the password.
 */
export const GLOBAL_KEY = "global";
const GLOBAL_FACTOR = 4;

export function clientAddress(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

export function addressKey(cfg: AuthConfig, address: string): string {
  return `ip:${createHmac("sha256", cfg.secret).update(`ip|${address}`).digest("base64url").slice(0, 22)}`;
}

export interface LockState {
  locked: boolean;
  retryAfterSeconds: number;
}

export async function lockState(keys: string[]): Promise<LockState> {
  const now = Date.now();
  const store = await getStore();
  const rows = await store.all<{ locked_until: number | null }>(
    `SELECT locked_until FROM auth_login_attempts WHERE key IN (${keys.map(() => "?").join(", ")})`,
    keys,
  );
  const until = Math.max(0, ...rows.map((r) => r.locked_until ?? 0));
  return until > now ? { locked: true, retryAfterSeconds: Math.ceil((until - now) / 1000) } : { locked: false, retryAfterSeconds: 0 };
}

/** Counts one failure for each key (atomic upsert) and locks the keys that reached their limit. */
export async function recordFailure(cfg: AuthConfig, ipKey: string): Promise<LockState> {
  const now = Date.now();
  const windowMs = cfg.lockoutMinutes * 60_000;
  const store = await getStore();
  let lockedUntil = 0;
  for (const [key, limit] of [
    [ipKey, cfg.maxAttempts],
    [GLOBAL_KEY, cfg.maxAttempts * GLOBAL_FACTOR],
  ] as const) {
    // A window older than the lockout period starts over at 1.
    const row = await store.get<{ failures: number }>(
      `INSERT INTO auth_login_attempts (key, failures, window_started_at, last_attempt_at) VALUES (?, 1, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         failures = CASE WHEN auth_login_attempts.window_started_at < ? THEN 1 ELSE auth_login_attempts.failures + 1 END,
         window_started_at = CASE WHEN auth_login_attempts.window_started_at < ? THEN excluded.window_started_at ELSE auth_login_attempts.window_started_at END,
         last_attempt_at = excluded.last_attempt_at
       RETURNING failures`,
      [key, now, now, now - windowMs, now - windowMs],
    );
    if ((row?.failures ?? 0) >= limit) {
      const until = now + windowMs;
      await store.run("UPDATE auth_login_attempts SET locked_until = ?, failures = 0, window_started_at = ? WHERE key = ?", [until, now, key]);
      lockedUntil = Math.max(lockedUntil, until);
    }
  }
  return lockedUntil ? { locked: true, retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000) } : { locked: false, retryAfterSeconds: 0 };
}

export async function clearFailures(ipKey: string): Promise<void> {
  await (await getStore()).run("DELETE FROM auth_login_attempts WHERE key = ?", [ipKey]);
}

/** For Settings → Security: recent failed sign-ins and whether a lockout is active (no addresses). */
export async function failedLoginSummary(): Promise<{ failuresInWindow: number; lockedUntil: number | null }> {
  const row = await (await getStore()).get<{ failures: number; locked_until: number | null }>(
    "SELECT failures, locked_until FROM auth_login_attempts WHERE key = ?",
    [GLOBAL_KEY],
  );
  return { failuresInWindow: row?.failures ?? 0, lockedUntil: row?.locked_until && row.locked_until > Date.now() ? row.locked_until : null };
}
