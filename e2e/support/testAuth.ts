import { randomBytes, scryptSync } from "node:crypto";

/**
 * TEST-ONLY owner account for the e2e servers (isolated databases under data/e2e). It is not, and must never be, a
 * real password: every test server gets these values explicitly, so they override whatever AUTH_* your .env.local
 * holds (Next.js never lets a .env file override a variable that is already set in the process environment).
 */
export const E2E_OWNER = { username: "e2e-owner", password: "e2e-only-password-NOT-a-real-secret" } as const;
export const E2E_SESSION_SECRET = "e2e-only-session-secret-NOT-a-real-secret-0123456789";

/** For the optional hash mode (AUTH_PASSWORD_HASH): same format as src/server/auth/password.ts; N=16384 keeps it fast. */
export function e2eHash(password: string = E2E_OWNER.password): string {
  const N = 16384;
  const r = 8;
  const p = 1;
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize("NFKC"), salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return ["scrypt", N, r, p, salt.toString("base64url"), hash.toString("base64url")].join(":");
}

let cached: Record<string, string> | null = null;

/**
 * AUTH_* environment for a test server: the normal setup (AUTH_PASSWORD written directly, like .env.local / Vercel).
 * Generous lockout so ordinary specs never trip it (auth.spec tests it on its own server).
 */
export function testAuthEnv(overrides: Record<string, string> = {}): Record<string, string> {
  cached ??= {
    AUTH_USERNAME: E2E_OWNER.username,
    AUTH_PASSWORD: E2E_OWNER.password,
    AUTH_PASSWORD_HASH: "",
    AUTH_SESSION_SECRET: E2E_SESSION_SECRET,
    AUTH_REMEMBER_DAYS: "30",
    AUTH_SESSION_VERSION: "1",
    AUTH_LOGIN_MAX_ATTEMPTS: "50",
    AUTH_LOGIN_LOCKOUT_MINUTES: "15",
  };
  return { ...cached, ...overrides };
}

/** Makes every process started from the Playwright runner (webServer, workers, spawned test servers) use the test owner. */
export function applyTestAuthEnv(): void {
  if (process.env.DEVX_E2E_AUTH_APPLIED === "1") return;
  Object.assign(process.env, testAuthEnv(), { DEVX_E2E_AUTH_APPLIED: "1" });
}
