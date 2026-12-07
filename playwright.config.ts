import { defineConfig, devices } from "@playwright/test";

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
        command: `node scripts/setup-env.mjs && node scripts/e2e-reset.mjs && npx next build && npx next start -H 127.0.0.1 -p ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: false,
        timeout: 300_000,
        env: { SQLITE_DATABASE_PATH: "data/e2e/e2e-test.db" },
      },
});
