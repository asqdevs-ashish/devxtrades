import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { writeFileSync } from "node:fs";

// Isolated SQLite file and test-only owner (never touches data/devxtrades.db or .env.local).
const dir = mkdtempSync(join(tmpdir(), "devxtrades-auth-"));
process.env.DATABASE_MODE = "sqlite";
delete process.env.TURSO_DATABASE_URL;
delete process.env.VERCEL;
process.env.SQLITE_DATABASE_PATH = join(dir, "auth.db");
process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.DEVXTRADES_DISABLE_WORKER = "true";

const password = await import("./password");
const tokens = await import("./tokens");
const { safeRedirect, deviceLabel } = await import("@/lib/auth/redirect");
const { authConfig, credentialFingerprint } = await import("./config");
const sessions = await import("./sessions");
const rateLimit = await import("./rateLimit");
const guard = await import("./guard");
const { closeDb, getStore } = await import("../db");
const { NextResponse } = await import("next/server");

const TEST_PASSWORD = "unit-test-only-password";
const TEST_HASH = await password.hashPassword(TEST_PASSWORD);
const SECRET = randomBytes(48).toString("base64url");

function setOwner(over: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    AUTH_USERNAME: "owner",
    AUTH_PASSWORD: TEST_PASSWORD,
    AUTH_PASSWORD_HASH: undefined,
    AUTH_SESSION_SECRET: SECRET,
    AUTH_SESSION_VERSION: "1",
    AUTH_REMEMBER_DAYS: "30",
    AUTH_LOGIN_MAX_ATTEMPTS: "3",
    AUTH_LOGIN_LOCKOUT_MINUTES: "15",
    ...over,
  };
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("password hashing (scrypt)", () => {
  it("verifies the right password only, with a random salt per hash", async () => {
    expect(await password.verifyPassword(TEST_PASSWORD, TEST_HASH)).toBe(true);
    expect(await password.verifyPassword("wrong", TEST_HASH)).toBe(false);
    expect(await password.verifyPassword(TEST_PASSWORD.toUpperCase(), TEST_HASH)).toBe(false);
    const again = await password.hashPassword(TEST_PASSWORD);
    expect(again).not.toBe(TEST_HASH);
    expect(TEST_HASH).not.toContain(TEST_PASSWORD);
    // No "$": dotenv-expand (Next.js, Vercel) would treat it as a variable.
    expect(TEST_HASH).not.toContain("$");
    expect(TEST_HASH.startsWith("scrypt:32768:8:1:")).toBe(true);
  });

  it("rejects malformed or weak stored hashes without throwing", async () => {
    for (const bad of ["", "plain-password", "scrypt:1024:8:1:abc:def", "bcrypt:x", TEST_HASH.slice(0, 30), `${TEST_HASH}:extra`]) {
      expect(password.parsePasswordHash(bad)).toBeNull();
      expect(await password.verifyPassword(TEST_PASSWORD, bad)).toBe(false);
    }
    await expect(password.hashPassword("")).rejects.toThrow();
  });
});

describe("AUTH_PASSWORD (direct password in .env.local / Vercel)", () => {
  it("compares in constant time: right password only, any length, Unicode-normalised", () => {
    expect(password.verifyPlainPassword(TEST_PASSWORD, TEST_PASSWORD)).toBe(true);
    for (const wrong of ["", "unit-test-only-passwor", `${TEST_PASSWORD}x`, TEST_PASSWORD.toUpperCase(), ` ${TEST_PASSWORD}`]) {
      expect(password.verifyPlainPassword(wrong, TEST_PASSWORD)).toBe(false);
    }
    // "é" typed as one code point or as e + combining accent is the same password (NFKC, like the hash path).
    expect(password.verifyPlainPassword("café-password-1", "café-password-1")).toBe(true);
    expect(password.verifyPlainPassword(TEST_PASSWORD, "")).toBe(false);
  });

  it("is the normal setup: username + password + secret; the hash is optional and never together with it", async () => {
    setOwner();
    let cfg = authConfig();
    expect(cfg.configured).toBe(true);
    expect(cfg.passwordMode).toBe("password");
    setOwner({ AUTH_PASSWORD: undefined, AUTH_PASSWORD_HASH: TEST_HASH });
    cfg = authConfig();
    expect(cfg.configured).toBe(true);
    expect(cfg.passwordMode).toBe("hash");
    setOwner({ AUTH_PASSWORD_HASH: TEST_HASH });
    cfg = authConfig();
    expect(cfg.configured).toBe(false);
    expect(cfg.issues.join(" ")).toContain("not both");
    setOwner({ AUTH_PASSWORD: "short-pw" });
    cfg = authConfig();
    expect(cfg.configured).toBe(false);
    expect(cfg.issues.join(" ")).toContain("at least 10");
    expect(cfg.issues.join(" ")).not.toContain("short-pw");
  });

  it("never serialises or prints the password or the secret", () => {
    setOwner();
    const cfg = authConfig();
    expect(cfg.password).toBe(TEST_PASSWORD); // available to the server code that checks it…
    for (const out of [JSON.stringify(cfg), inspect(cfg), String(cfg.issues)]) {
      // …but never in JSON (API responses) or console output.
      expect(out).not.toContain(TEST_PASSWORD);
      expect(out).not.toContain(SECRET);
    }
    expect(JSON.parse(JSON.stringify(cfg))).toMatchObject({ configured: true, username: "owner", passwordMode: "password" });
  });

  it("a .env.local file is read by Next.js's own loader, and a restart picks up an edited password", async () => {
    const { loadEnvConfig } = await import("@next/env");
    const quiet = { info: () => undefined, error: () => undefined };
    const project = mkdtempSync(join(tmpdir(), "devxtrades-envfile-"));
    const keys = ["AUTH_USERNAME", "AUTH_PASSWORD", "AUTH_PASSWORD_HASH", "AUTH_SESSION_SECRET"];
    const freshProcess = () => keys.forEach((k) => delete process.env[k]); // a restarted server starts without them
    // Load exactly like `next start` does (Next.js skips .env.local when NODE_ENV is "test", as it is under vitest).
    const env = process.env as Record<string, string | undefined>;
    const load = () => {
      const mode = env.NODE_ENV;
      env.NODE_ENV = "production";
      try {
        loadEnvConfig(project, false, quiet, true);
      } finally {
        env.NODE_ENV = mode;
      }
    };
    try {
      writeFileSync(join(project, ".env.local"), `AUTH_USERNAME=ramkumar
AUTH_PASSWORD="First-Pass#2026"
AUTH_SESSION_SECRET=${SECRET}
`);
      freshProcess();
      load();
      let cfg = authConfig();
      expect(cfg.configured).toBe(true);
      expect(cfg.username).toBe("ramkumar");
      expect(password.verifyPlainPassword("First-Pass#2026", cfg.password)).toBe(true); // quoted: "#" is kept
      const before = credentialFingerprint(cfg);

      writeFileSync(join(project, ".env.local"), `AUTH_USERNAME=ramkumar
AUTH_PASSWORD=Second-Pass-2026
AUTH_SESSION_SECRET=${SECRET}
`);
      freshProcess();
      load();
      cfg = authConfig();
      expect(password.verifyPlainPassword("Second-Pass-2026", cfg.password)).toBe(true);
      expect(password.verifyPlainPassword("First-Pass#2026", cfg.password)).toBe(false);
      expect(credentialFingerprint(cfg)).not.toBe(before); // old sessions are signed out
    } finally {
      rmSync(project, { recursive: true, force: true });
      setOwner();
    }
  });
});

describe("session tokens and CSRF", () => {
  const id = tokens.newSessionId();

  it("signed tokens verify only with the same secret and session version", () => {
    const token = tokens.signSessionToken(id, SECRET, "1");
    expect(tokens.verifySessionToken(token, SECRET, "1")).toBe(id);
    expect(tokens.verifySessionToken(token, SECRET, "2")).toBeNull();
    expect(tokens.verifySessionToken(token, randomBytes(48).toString("base64url"), "1")).toBeNull();
    const [v, raw, sig] = token.split(".");
    expect(tokens.verifySessionToken(`${v}.${raw}.${sig.slice(0, -1)}A`, SECRET, "1")).toBeNull();
    expect(tokens.verifySessionToken(`${v}.${tokens.newSessionId()}.${sig}`, SECRET, "1")).toBeNull();
    expect(tokens.verifySessionToken("", SECRET, "1")).toBeNull();
    expect(tokens.verifySessionToken("x".repeat(500), SECRET, "1")).toBeNull();
  });

  it("stores only a hash of the session id", () => {
    expect(tokens.sessionIdHash(id)).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens.sessionIdHash(id)).not.toContain(id);
  });

  it("CSRF token is bound to the session", () => {
    const csrf = tokens.csrfTokenFor(id, SECRET);
    expect(tokens.csrfMatches(id, SECRET, csrf)).toBe(true);
    expect(tokens.csrfMatches(tokens.newSessionId(), SECRET, csrf)).toBe(false);
    expect(tokens.csrfMatches(id, SECRET, "")).toBe(false);
    expect(tokens.csrfMatches(id, SECRET, null)).toBe(false);
  });
});

describe("safe redirects and device labels", () => {
  it("allows same-site paths only", () => {
    expect(safeRedirect("/settings?tab=security")).toBe("/settings?tab=security");
    expect(safeRedirect("/markets#top")).toBe("/markets#top");
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "%2F%2Fevil.example",
      "javascript:alert(1)",
      "/login",
      "/api/v1/state",
      "/x\u0000y",
      "",
      null,
      undefined,
      `/${"a".repeat(600)}`,
    ]) {
      expect(safeRedirect(bad as string)).toBe("/");
    }
  });

  it("labels a device from its User-Agent only", () => {
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36")).toBe("Chrome on Windows");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1")).toBe(
      "Safari on iPhone",
    );
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36 EdgA/140 Edg/140", true)).toBe(
      "Edge on Android (installed app)",
    );
    expect(deviceLabel(null)).toBe("Browser on Unknown OS");
  });
});

describe("auth configuration", () => {
  it("is not configured without the three owner variables, and names only variables", () => {
    setOwner({ AUTH_USERNAME: undefined, AUTH_PASSWORD: undefined, AUTH_PASSWORD_HASH: undefined, AUTH_SESSION_SECRET: undefined });
    const cfg = authConfig();
    expect(cfg.configured).toBe(false);
    expect(cfg.issues.join(" ")).toContain("AUTH_USERNAME");
    expect(cfg.issues.join(" ")).toContain("AUTH_PASSWORD");
    expect(cfg.issues.join(" ")).toContain("AUTH_SESSION_SECRET");
  });

  it("refuses a plain password in AUTH_PASSWORD_HASH and a short secret, without echoing them", () => {
    setOwner({ AUTH_PASSWORD: undefined, AUTH_PASSWORD_HASH: "hunter2-plain" });
    let cfg = authConfig();
    expect(cfg.configured).toBe(false);
    expect(cfg.issues.join(" ")).not.toContain("hunter2-plain");
    setOwner({ AUTH_SESSION_SECRET: "short" });
    cfg = authConfig();
    expect(cfg.configured).toBe(false);
    expect(cfg.issues.join(" ")).not.toContain("short");
  });

  it("applies defaults and ranges", () => {
    setOwner({ AUTH_REMEMBER_DAYS: undefined, AUTH_LOGIN_MAX_ATTEMPTS: "1000", AUTH_LOGIN_LOCKOUT_MINUTES: "abc" });
    const cfg = authConfig();
    expect(cfg.configured).toBe(true);
    expect(cfg.rememberDays).toBe(30);
    expect(cfg.maxAttempts).toBe(5);
    expect(cfg.lockoutMinutes).toBe(15);
    expect(cfg.issues.length).toBe(2);
  });

  it("credential fingerprint changes with the username or password and never contains the password", async () => {
    setOwner();
    const a = credentialFingerprint(authConfig());
    expect(credentialFingerprint(authConfig())).toBe(a); // stable (memoised derivation)
    expect(a).not.toContain(TEST_PASSWORD);
    setOwner({ AUTH_USERNAME: "someone-else" });
    expect(credentialFingerprint(authConfig())).not.toBe(a);
    setOwner({ AUTH_PASSWORD: "another-password-1" });
    expect(credentialFingerprint(authConfig())).not.toBe(a);
    setOwner({ AUTH_PASSWORD: undefined, AUTH_PASSWORD_HASH: await password.hashPassword("another") });
    expect(credentialFingerprint(authConfig())).not.toBe(a);
  });
});

describe("database sessions", () => {
  beforeEach(async () => {
    setOwner();
    await (await getStore()).run("DELETE FROM auth_sessions");
  });

  it("remembered session lasts AUTH_REMEMBER_DAYS; a non-remembered one is a browser-session cookie", async () => {
    const remembered = await sessions.createSession({ remember: true, userAgent: "Chrome/140 Windows" });
    expect(remembered.maxAgeSeconds).toBeGreaterThan(29 * 86_400);
    expect(remembered.expiresAt - Date.now()).toBeGreaterThan(29.9 * 86_400_000);
    const short = await sessions.createSession({ remember: false, userAgent: null });
    expect(short.maxAgeSeconds).toBeNull();
    expect(short.expiresAt - Date.now()).toBeLessThanOrEqual(sessions.SHORT_SESSION_MS);
    expect((await sessions.validateSession(remembered.token))?.remember).toBe(true);
    expect((await sessions.validateSession(short.token))?.remember).toBe(false);
  });

  it("stores no session id, password or secret in the database", async () => {
    const s = await sessions.createSession({ remember: true, userAgent: "UA" });
    const id = s.token.split(".")[1];
    const rows = JSON.stringify(await (await getStore()).all("SELECT * FROM auth_sessions"));
    expect(rows).not.toContain(id);
    expect(rows).not.toContain(SECRET);
    expect(rows).not.toContain(TEST_HASH);
    expect(rows).not.toContain(TEST_PASSWORD);
  });

  it("revoked, expired, re-versioned and password-changed sessions stop working", async () => {
    const a = await sessions.createSession({ remember: true, userAgent: "A" });
    const b = await sessions.createSession({ remember: true, userAgent: "B" });
    const store = await getStore();

    const active = (await sessions.validateSession(a.token))!;
    expect(await sessions.revokeSession(active.idHash)).toBe(true);
    expect(await sessions.validateSession(a.token)).toBeNull();
    expect(await sessions.validateSession(b.token)).not.toBeNull();

    await store.run("UPDATE auth_sessions SET expires_at = ?", [Date.now() - 1]);
    expect(await sessions.validateSession(b.token)).toBeNull();

    const c = await sessions.createSession({ remember: true, userAgent: "C" });
    setOwner({ AUTH_SESSION_VERSION: "2" });
    expect(await sessions.validateSession(c.token)).toBeNull();
    setOwner();
    expect(await sessions.validateSession(c.token)).not.toBeNull();

    setOwner({ AUTH_PASSWORD: "changed-password-1" });
    expect(await sessions.validateSession(c.token)).toBeNull();
  });

  it("lists devices with the current one marked, and logout-all revokes every session", async () => {
    const a = await sessions.createSession({ remember: true, userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0" });
    await sessions.createSession({ remember: false, userAgent: "Mozilla/5.0 (iPhone) Version/18 Safari/604.1" });
    const current = (await sessions.validateSession(a.token))!;
    const list = await sessions.listSessions(current.idHash);
    expect(list).toHaveLength(2);
    expect(list.filter((d) => d.current)).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(current.id);
    expect(await sessions.revokeAllSessions()).toBe(2);
    expect(await sessions.validateSession(a.token)).toBeNull();
  });
});

describe("failed sign-in lockout (database)", () => {
  beforeEach(async () => {
    setOwner({ AUTH_LOGIN_MAX_ATTEMPTS: "3", AUTH_LOGIN_LOCKOUT_MINUTES: "15" });
    await (await getStore()).run("DELETE FROM auth_login_attempts");
  });

  it("locks an address after AUTH_LOGIN_MAX_ATTEMPTS failures and keeps no raw IP", async () => {
    const cfg = authConfig();
    const ip = rateLimit.addressKey(cfg, "203.0.113.7");
    expect((await rateLimit.recordFailure(cfg, ip)).locked).toBe(false);
    expect((await rateLimit.recordFailure(cfg, ip)).locked).toBe(false);
    const third = await rateLimit.recordFailure(cfg, ip);
    expect(third.locked).toBe(true);
    expect(third.retryAfterSeconds).toBeGreaterThan(14 * 60);
    expect((await rateLimit.lockState([ip])).locked).toBe(true);
    // Another address is not locked by it (global limit is 4× higher).
    expect((await rateLimit.lockState([rateLimit.addressKey(cfg, "198.51.100.1")])).locked).toBe(false);
    const rows = JSON.stringify(await (await getStore()).all("SELECT * FROM auth_login_attempts"));
    expect(rows).not.toContain("203.0.113.7");
  });

  it("a lockout ends after the lockout period; success clears the counter", async () => {
    const cfg = authConfig();
    const ip = rateLimit.addressKey(cfg, "203.0.113.8");
    await rateLimit.recordFailure(cfg, ip);
    await rateLimit.recordFailure(cfg, ip);
    await rateLimit.clearFailures(ip);
    expect((await rateLimit.recordFailure(cfg, ip)).locked).toBe(false);
    await rateLimit.recordFailure(cfg, ip);
    await rateLimit.recordFailure(cfg, ip);
    expect((await rateLimit.lockState([ip])).locked).toBe(true);
    const later = Date.now() + 16 * 60_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    try {
      expect((await rateLimit.lockState([ip])).locked).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("the global counter catches attempts spread over many addresses", async () => {
    const cfg = authConfig();
    let last = { locked: false, retryAfterSeconds: 0 };
    for (let i = 0; i < cfg.maxAttempts * 4; i++) last = await rateLimit.recordFailure(cfg, rateLimit.addressKey(cfg, `10.0.0.${i}`));
    expect(last.locked).toBe(true);
    expect((await rateLimit.lockState([rateLimit.addressKey(cfg, "10.9.9.9"), rateLimit.GLOBAL_KEY])).locked).toBe(true);
  });

  it("reads the client address from the proxy headers", () => {
    expect(rateLimit.clientAddress(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(rateLimit.clientAddress(new Headers({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(rateLimit.clientAddress(new Headers())).toBe("unknown");
  });
});

describe("cookies and cron secret", () => {
  const issued = { token: "v1.abc.def", csrf: "csrf", expiresAt: Date.now() + 1000, remember: true, maxAgeSeconds: 2_592_000 };

  it("session cookie: HttpOnly, SameSite=Lax, Path=/, no Domain; __Host- and Secure on HTTPS", () => {
    const res = NextResponse.json({});
    guard.setSessionCookies(res, issued, true);
    const set = res.headers.getSetCookie();
    const session = set.find((c) => c.startsWith("__Host-devx_session="))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/Secure/i);
    expect(session).toMatch(/SameSite=lax/i);
    expect(session).toMatch(/Path=\//);
    expect(session).not.toMatch(/Domain=/i);
    expect(session).toMatch(/Max-Age=2592000/);
    const csrf = set.find((c) => c.startsWith("__Host-devx_csrf="))!;
    expect(csrf).not.toMatch(/HttpOnly/i);
  });

  it("plain HTTP (local) drops Secure and the __Host- prefix; a non-remembered session has no Max-Age", () => {
    const res = NextResponse.json({});
    guard.setSessionCookies(res, { ...issued, remember: false, maxAgeSeconds: null }, false);
    const session = res.headers.getSetCookie().find((c) => c.startsWith("devx_session="))!;
    expect(session).not.toMatch(/Secure/i);
    expect(session).not.toMatch(/Max-Age/i);
    expect(session).toMatch(/HttpOnly/i);
  });

  it("detects HTTPS behind a proxy", () => {
    expect(guard.isSecureRequest(new Request("http://x/", { headers: { "x-forwarded-proto": "https" } }))).toBe(true);
    expect(guard.isSecureRequest(new Request("http://x/"))).toBe(false);
    expect(guard.isSecureRequest(new Request("https://x/"))).toBe(true);
  });

  it("cron endpoints need Authorization: Bearer CRON_SECRET", async () => {
    delete process.env.CRON_SECRET;
    expect(guard.requireCronSecret(new Request("http://x/"))?.status).toBe(503);
    process.env.CRON_SECRET = "unit-test-cron-secret-123456";
    expect(guard.requireCronSecret(new Request("http://x/"))?.status).toBe(401);
    expect(guard.requireCronSecret(new Request("http://x/", { headers: { authorization: "Bearer wrong" } }))?.status).toBe(401);
    expect(guard.requireCronSecret(new Request("http://x/", { headers: { authorization: "Bearer unit-test-cron-secret-123456" } }))).toBeNull();
    delete process.env.CRON_SECRET;
  });
});
