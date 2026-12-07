import { readFileSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { applyTestAuthEnv, testAuthEnv } from "./e2e/support/testAuth";

// Test servers never take settings from your .env.local: every variable documented in .env.example is set to empty
// ("not set" for the app) before any server starts, because Next.js never overrides a variable that already exists.
// Results then do not depend on your provider toggles, keys or plan. A variable you set in the shell yourself (e.g.
// TD_REAL_DB for the opt-in specs) is kept; specs that need a provider key or toggle pass their own (fake) values.
for (const m of readFileSync(".env.example", "utf8").matchAll(/^[ \t]*(?:#[ \t]*)?([A-Z][A-Z0-9_]*)[ \t]*=/gm)) {
  // The opt-in real-key specs read the saved key from a copy of your database: that needs your own encryption key.
  if (m[1] === "APP_ENCRYPTION_KEY" && process.env.TD_REAL_DB) continue;
  if (process.env[m[1]] === undefined) process.env[m[1]] = "";
}

// Test-only owner account + local SQLite for every server the tests start (main webServer, spawned servers). These
// variables are set before Next.js starts, so your .env.local AUTH_* / TURSO_* values are never used by tests.
applyTestAuthEnv();
process.env.DATABASE_MODE = "sqlite";
process.env.TURSO_DATABASE_URL = "";
process.env.TURSO_AUTH_TOKEN = "";
// Your real provider keys are never used by tests either (no real credits spent; results do not depend on your plan):
// test servers start without them, and specs that need a key pass a fake one explicitly.
const NO_PROVIDER_KEYS = { TWELVEDATA_API_KEY: "", ALPHAVANTAGE_API_KEY: "", OANDA_API_KEY: "", OANDA_ACCOUNT_ID: "" };
Object.assign(process.env, NO_PROVIDER_KEYS);
// Test servers get a test-only encryption key (the E2E databases are recreated every run), so a test run never needs,
// reads or writes your .env.local APP_ENCRYPTION_KEY. The opt-in real-key specs (TD_REAL_DB = a copy of your database)
// keep your own key, which is the only way to read the saved key in that copy.
if (!process.env.TD_REAL_DB) process.env.APP_ENCRYPTION_KEY = "e2e-only-encryption-key-not-a-secret-0001";

const PORT = process.env.PLAYWRIGHT_PORT ?? "3211";
const BASE_URL = process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`;

/**
 * E2E runs against an isolated SQLite file (data/e2e/e2e-test.db, backups in data/e2e/backups) so it never touches your real
 * data/devxtrades.db. The database is recreated per run by scripts/e2e-reset.mjs.
 * Runs against a production build (next build + next start), which is how the installed PWA runs.
 */
export default defineConfig({
  testDir: "./e2e",
  // Playwright empties its output folder on every run; keep it separate so test-results/final-polish/ (before/after
  // screenshots) and test-results/screens/ are never deleted by a test run.
  outputDir: "test-results/playwright",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : {
        // No `setup-env` here: a test run never creates or edits .env.local (that script may add an encryption key).
        command: `node scripts/e2e-reset.mjs && npx next build && npx next start -H 127.0.0.1 -p ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: false,
        timeout: 300_000,
        env: {
          SQLITE_DATABASE_PATH: "data/e2e/e2e-test.db",
          DATABASE_MODE: "sqlite",
          TURSO_DATABASE_URL: "",
          TURSO_AUTH_TOKEN: "",
          APP_ENCRYPTION_KEY: process.env.APP_ENCRYPTION_KEY ?? "",
          ...NO_PROVIDER_KEYS,
          ...testAuthEnv(),
        },
      },
});
