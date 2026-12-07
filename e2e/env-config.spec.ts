import { expect, test } from "./fixtures";
import { spawn, spawnSync, execSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { E2E_OWNER } from "./support/testAuth";

/**
 * .env.local precedence, end to end. Starts a SEPARATE production server (the build made by the main webServer)
 * whose environment holds FAKE provider keys, with its own SQLite file, and checks that:
 *  - the keys are used (real requests to Twelve Data and OANDA practice, which reject them → AUTHENTICATION FAILED),
 *  - Settings shows "Configured through .env.local" and locks env-controlled toggles,
 *  - no key ever appears in API responses, the page or the server log,
 *  - `npm run providers:check` reports the same statuses and exits 1 for configured-but-failing providers.
 * The fake keys are not secrets; real keys are never needed for this spec.
 */
const PORT = 3213;
const URL = `http://127.0.0.1:${PORT}`;
const DB = "data/e2e/env-config.db";
const FAKE = {
  TWELVEDATA_API_KEY: "E2E-ENV-FAKE-TD-0000aaaa",
  OANDA_API_KEY: "E2E-ENV-FAKE-OANDA-0000bbbb",
  OANDA_ACCOUNT_ID: "101-001-1234567-001",
};
const SECRETS = [FAKE.TWELVEDATA_API_KEY, FAKE.OANDA_API_KEY, "0000aaaa", "0000bbbb"];
let server: ChildProcess | null = null;
let log = "";

function stop(child: ChildProcess | null) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    try {
      execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
    } catch {
      /* already gone */
    }
  } else child.kill("SIGTERM");
}

test.describe.configure({ mode: "serial" });

test.describe(".env.local configuration", () => {
  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name === "mobile") return;
    mkdirSync("data/e2e", { recursive: true });
    for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) if (existsSync(f)) rmSync(f);
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(PORT)], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "production",
        SQLITE_DATABASE_PATH: DB,
        DEVXTRADES_DISABLE_WORKER: "true",
        ...FAKE,
        OANDA_ENV: "practice",
        KRAKEN_ENABLED: "false",
        ALPHAVANTAGE_API_KEY: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout?.on("data", (d) => (log += String(d)));
    server.stderr?.on("data", (d) => (log += String(d)));
    for (let i = 0; i < 120; i++) {
      try {
        if ((await fetch(`${URL}/api/health`)).ok) return;
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    stop(server);
    throw new Error(`env-config server did not start:\n${log}`);
  });

  test.afterAll(() => stop(server));

  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "one separate server is enough");
  });

  test("API reports the source of every provider and never returns a key", async ({ request }) => {
    const res = await request.get(`${URL}/api/v1/settings/providers`);
    const text = await res.text();
    for (const s of SECRETS) expect(text).not.toContain(s);
    const body = JSON.parse(text) as { encryptionKey: { present: boolean; message: string }; providers: Array<{ id: string; state: Record<string, unknown> }> };
    const state = (id: string) => body.providers.find((p) => p.id === id)!.state;
    expect(body.encryptionKey.present).toBe(true);
    expect(state("twelvedata")).toMatchObject({ credentialSource: "env", configured: true, fieldSources: { apiKey: "env" }, storedFields: {} });
    expect(state("oanda")).toMatchObject({
      credentialSource: "env",
      configured: true,
      environment: "practice",
      environmentSource: "env",
      fieldSources: { apiKey: "env", accountId: "env" },
    });
    expect(state("alphavantage")).toMatchObject({ credentialSource: "none", configured: false });
    expect(state("binance")).toMatchObject({ credentialSource: "public", enabled: true });
    expect(state("kraken")).toMatchObject({ enabled: false, enabledSource: "env", enabledVar: "KRAKEN_ENABLED" });

    // Startup log names sources, never values.
    expect(log).toContain("twelvedata=.env.local");
    expect(log).toContain("kraken=disabled");
    for (const s of SECRETS) expect(log).not.toContain(s);
  });

  test("Settings shows .env.local as the source; Test uses the env key and reports AUTHENTICATION FAILED", async ({ page }) => {
    await page.goto(`${URL}/settings`);
    await expect(page.getByTestId("provider-precedence")).toContainText("npm run providers:check");
    await expect(page.getByTestId("provider-source-twelvedata").first()).toHaveText("Configured through .env.local");
    await expect(page.getByTestId("provider-source-binance").first()).toHaveText("Public API · no key");
    await expect(page.getByTestId("provider-source-alphavantage").first()).toHaveText("Not configured");
    await expect(page.getByTestId("unavailable-calendar")).toContainText(/unavailable/i);

    const td = page.getByTestId("provider-twelvedata").first();
    await td.getByRole("button", { expanded: false }).first().click();
    await expect(td.getByTestId("provider-env-twelvedata")).toContainText("Configured through .env.local (TWELVEDATA_API_KEY)");
    await expect(td.getByText("in use: TWELVEDATA_API_KEY (.env.local)")).toBeVisible();
    const testRes = page.waitForResponse((r) => r.url().includes("/settings/providers/twelvedata/test"));
    await td.getByRole("button", { name: /Test connection/ }).click();
    const tdBody = await (await testRes).text();
    for (const s of SECRETS) expect(tdBody).not.toContain(s);
    await expect(td.getByRole("status")).toContainText("AUTHENTICATION FAILED", { timeout: 30_000 });

    const oanda = page.getByTestId("provider-oanda").first();
    await oanda.getByRole("button", { expanded: false }).first().click();
    await expect(oanda.getByTestId("provider-env-oanda")).toContainText("OANDA_API_KEY, OANDA_ACCOUNT_ID");
    await expect(oanda.getByRole("combobox")).toBeDisabled();
    await oanda.getByRole("button", { name: /Test connection/ }).click();
    await expect(oanda.getByRole("status")).toContainText("AUTHENTICATION FAILED", { timeout: 30_000 });

    const kraken = page.getByTestId("provider-kraken").first();
    await kraken.getByRole("button", { expanded: false }).first().click();
    await expect(kraken.getByRole("switch", { name: "Enabled" })).toBeDisabled();
    await expect(kraken).toContainText("KRAKEN_ENABLED in .env.local");

    // After a reload the stored result is shown on the card, still without the key.
    await page.reload();
    await expect(page.getByTestId("provider-twelvedata").first()).toContainText("AUTHENTICATION FAILED");
    const html = await page.content();
    for (const s of SECRETS) expect(html).not.toContain(s);
  });

  test("economic calendar is reported unavailable instead of inventing events", async ({ request }) => {
    const res = await request.get(`${URL}/api/v1/calendar`);
    const body = (await res.json()) as { status: string; events: unknown[]; note: string };
    expect(body.status).toBe("unavailable");
    expect(body.events).toEqual([]);
    expect(body.note).toMatch(/No events are invented/);
  });

  test("npm run providers:check reports the same statuses and fails only for configured keys", () => {
    const run = spawnSync(
      process.execPath,
      ["--disable-warning=ExperimentalWarning", "scripts/providers-check.mjs", `--url=${URL}`, "--only=binance,twelvedata,oanda,alphavantage,kraken"],
      // The app's API needs the owner's sign-in: the test-only owner, passed the non-interactive way.
      { encoding: "utf8", env: { ...process.env, NO_COLOR: "1", DEVX_USERNAME: E2E_OWNER.username, DEVX_PASSWORD: E2E_OWNER.password }, timeout: 120_000 },
    );
    const out = run.stdout + run.stderr;
    for (const s of SECRETS) expect(out).not.toContain(s);
    expect(out).not.toContain(E2E_OWNER.password);
    expect(out).toMatch(/Binance Spot\s+CONNECTED/);
    expect(out).toMatch(/Twelve Data \(Basic\)\s+AUTHENTICATION FAILED/);
    expect(out).toMatch(/OANDA v20 \(Practice\)\s+AUTHENTICATION FAILED/);
    expect(out).toMatch(/Alpha Vantage \(free key\)\s+NOT CONFIGURED/);
    expect(out).toContain("NOT TESTED — add ALPHAVANTAGE_API_KEY");
    expect(out).toMatch(/Kraken\s+DISABLED/);
    expect(run.status).toBe(1);
  });

  test("providers:check explains when the app is not running", () => {
    const run = spawnSync(process.execPath, ["scripts/providers-check.mjs", "--url=http://127.0.0.1:3299"], {
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1" },
      timeout: 60_000,
    });
    expect(run.stdout).toContain("App not reachable");
    expect(run.stdout).toContain("npm run dev");
    expect(run.status).toBe(1);
  });
});
