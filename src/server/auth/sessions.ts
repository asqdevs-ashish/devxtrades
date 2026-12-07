import { getStore } from "../db";
import { authConfig, credentialFingerprint, type AuthConfig } from "./config";
import { csrfTokenFor, newSessionId, sessionIdHash, signSessionToken, verifySessionToken } from "./tokens";
import { deviceLabel } from "@/lib/auth/redirect";

/**
 * Persistent, per-browser-profile sessions (auth_sessions). The cookie carries a random id + signature; the table
 * keeps only SHA-256(id), the device label, timestamps and what the session was bound to.
 *
 * A session is valid only while ALL hold: signature OK (secret + AUTH_SESSION_VERSION), row exists and is not
 * revoked, not expired, stored session_version = current AUTH_SESSION_VERSION, stored credential_fp = current
 * username + password hash fingerprint.
 *
 * "Remember this device": persistent cookie + expiry AUTH_REMEMBER_DAYS after the last renewal (renewed at most once
 * a day while the app is used). Otherwise a browser-session cookie and a 12 h server-side expiry.
 */
export const SHORT_SESSION_MS = 12 * 3_600_000;
const RENEW_EVERY_MS = 24 * 3_600_000;
/** last_seen_at is written at most this often (keeps production database writes low). */
const TOUCH_EVERY_MS = 5 * 60_000;

export interface SessionRow {
  id_hash: string;
  created_at: number;
  last_seen_at: number;
  renewed_at: number;
  expires_at: number;
  remember: number;
  session_version: string;
  credential_fp: string;
  label: string;
  user_agent: string | null;
  revoked_at: number | null;
}

export interface ActiveSession {
  /** Session id (from the cookie) — server-side only, never sent to the browser. */
  id: string;
  idHash: string;
  remember: boolean;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  label: string;
}

export interface IssuedSession {
  token: string;
  csrf: string;
  expiresAt: number;
  remember: boolean;
  /** Cookie Max-Age in seconds, or null for a browser-session cookie. */
  maxAgeSeconds: number | null;
}

function lifetimeMs(cfg: AuthConfig, remember: boolean): number {
  return remember ? cfg.rememberDays * 86_400_000 : SHORT_SESSION_MS;
}

export function issueFor(cfg: AuthConfig, id: string, remember: boolean, expiresAt: number): IssuedSession {
  return {
    token: signSessionToken(id, cfg.secret, cfg.sessionVersion),
    csrf: csrfTokenFor(id, cfg.secret),
    expiresAt,
    remember,
    maxAgeSeconds: remember ? Math.max(60, Math.floor((expiresAt - Date.now()) / 1000)) : null,
  };
}

export async function createSession(opts: { remember: boolean; userAgent: string | null; standalone?: boolean }): Promise<IssuedSession> {
  const cfg = authConfig();
  if (!cfg.configured) throw new Error("Authentication is not configured");
  const id = newSessionId();
  const now = Date.now();
  const expiresAt = now + lifetimeMs(cfg, opts.remember);
  const store = await getStore();
  await store.batch([
    // Housekeeping: expired / long-revoked rows are removed when someone signs in.
    { sql: "DELETE FROM auth_sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)", args: [now, now - 7 * 86_400_000] },
    {
      sql: `INSERT INTO auth_sessions (id_hash, created_at, last_seen_at, renewed_at, expires_at, remember, session_version, credential_fp, label, user_agent)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        sessionIdHash(id),
        now,
        now,
        now,
        expiresAt,
        opts.remember ? 1 : 0,
        cfg.sessionVersion,
        credentialFingerprint(cfg),
        deviceLabel(opts.userAgent, opts.standalone),
        (opts.userAgent ?? "").slice(0, 300) || null,
      ],
    },
  ]);
  return issueFor(cfg, id, opts.remember, expiresAt);
}

/** Validates a cookie value end to end. Updates last_seen_at (throttled). Never throws for an invalid cookie. */
export async function validateSession(token: string | undefined | null): Promise<ActiveSession | null> {
  const cfg = authConfig();
  if (!cfg.configured) return null;
  const id = verifySessionToken(token, cfg.secret, cfg.sessionVersion);
  if (!id) return null;
  const idHash = sessionIdHash(id);
  const store = await getStore();
  const row = await store.get<SessionRow>("SELECT * FROM auth_sessions WHERE id_hash = ?", [idHash]);
  const now = Date.now();
  if (!row || row.revoked_at !== null || row.expires_at <= now) return null;
  if (row.session_version !== cfg.sessionVersion || row.credential_fp !== credentialFingerprint(cfg)) return null;
  if (now - row.last_seen_at > TOUCH_EVERY_MS) {
    await store.run("UPDATE auth_sessions SET last_seen_at = ? WHERE id_hash = ?", [now, idHash]).catch(() => undefined);
    row.last_seen_at = now;
  }
  return {
    id,
    idHash,
    remember: row.remember === 1,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    label: row.label,
  };
}

/**
 * Sliding renewal for remembered devices: once a day of use, the 30-day window restarts. Returns a fresh cookie to
 * set, or null when nothing changed.
 */
export async function renewIfDue(session: ActiveSession): Promise<IssuedSession | null> {
  const cfg = authConfig();
  if (!session.remember) return null;
  const store = await getStore();
  const row = await store.get<{ renewed_at: number }>("SELECT renewed_at FROM auth_sessions WHERE id_hash = ?", [session.idHash]);
  const now = Date.now();
  if (!row || now - row.renewed_at < RENEW_EVERY_MS) return null;
  const expiresAt = now + lifetimeMs(cfg, true);
  await store.run("UPDATE auth_sessions SET renewed_at = ?, expires_at = ? WHERE id_hash = ? AND revoked_at IS NULL", [now, expiresAt, session.idHash]);
  session.expiresAt = expiresAt;
  return issueFor(cfg, session.id, true, expiresAt);
}

export async function revokeSession(idHash: string): Promise<boolean> {
  const r = await (await getStore()).run("UPDATE auth_sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL", [Date.now(), idHash]);
  return r.changes > 0;
}

export async function revokeAllSessions(): Promise<number> {
  const r = await (await getStore()).run("UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL", [Date.now()]);
  return r.changes;
}

export interface DeviceSummary {
  id: string;
  label: string;
  remember: boolean;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  current: boolean;
}

/** Signed-in devices that are still valid under the current configuration. */
export async function listSessions(currentIdHash: string | null): Promise<DeviceSummary[]> {
  const cfg = authConfig();
  const rows = await (await getStore()).all<SessionRow>(
    "SELECT * FROM auth_sessions WHERE revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC LIMIT 100",
    [Date.now()],
  );
  const fp = credentialFingerprint(cfg);
  return rows
    .filter((r) => r.session_version === cfg.sessionVersion && r.credential_fp === fp)
    .map((r) => ({
      id: r.id_hash,
      label: r.label,
      remember: r.remember === 1,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      expiresAt: r.expires_at,
      current: r.id_hash === currentIdHash,
    }));
}
