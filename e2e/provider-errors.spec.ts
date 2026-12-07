import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { startTdServer, stopServer, type TdServer } from "./support/td-server";

/**
 * Provider errors stay per instrument and are explained; they never take the market API down and are never shown
 * as "Cannot reach the DEVXTRADES server". Regression for GET /api/v1/market/quote → HTTP 500 (TypeError "reading
 * 'plan'" in twelveDataPlan) after a Twelve Data key was configured.
 *
 * Each block runs its own production server (the build made by the main webServer) with a fresh SQLite file and the
 * test-only Twelve Data simulator (e2e/support/twelvedata-mock.mjs): a Basic key, an invalid key, and no key at all.
 * Crypto goes to the real public Binance API, as in the other specs. No real Twelve Data key is used or needed.
 */
const SHOTS = "test-results/provider-errors";
// These servers reproduce "no free gold source": the keyless BiQuote source is switched off as well (BiQuote enabled is
// covered by e2e/biquote.spec.ts).
const NO_OTHER_KEYS = { OANDA_API_KEY: "", OANDA_ACCOUNT_ID: "", ALPHAVANTAGE_API_KEY: "", BIQUOTE_ENABLED: "false" };

type Json = Record<string, any>;

async function getJson(server: TdServer, path: string): Promise<{ http: number; body: Json }> {
  const res = await fetch(`${server.url}${path}`);
  return { http: res.status, body: (await res.json()) as Json };
}

async function quote(server: TdServer, id: string): Promise<Json> {
  const { http, body } = await getJson(server, `/api/v1/market/quote?instrument=${id}&mode=live`);
  expect(http, `quote ${id}`).toBe(200);
  return body.quotes[0];
}

async function candles(server: TdServer, id: string, timeframe: string): Promise<Json> {
  const { http, body } = await getJson(server, `/api/v1/market/candles?instrument=${id}&timeframe=${timeframe}&limit=50&mode=live`);
  expect(http, `candles ${id} ${timeframe}`).toBe(200);
  return body;
}

async function openChart(page: Page, server: TdServer, instrumentId: string, timeframe: string) {
  await page.goto(`${server.url}/`);
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
  await page.evaluate(([id, tf]) => (window as any).__devx.store.getState().setSlot(0, { instrumentId: id, timeframe: tf }), [instrumentId, timeframe]);
}

const goldOrSilver = (s: TdServer) => s.calls().filter((c) => /^XA[UG]\//.test(c.symbol));

test.describe.configure({ mode: "serial" });

test.describe("provider errors (per instrument, never a server outage)", () => {
  // The PWA service worker would fetch /api/v1/market/* itself after a reload, bypassing page.route().
  test.use({ serviceWorkers: "block" });
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "separate servers: desktop run is enough");
    mkdirSync(SHOTS, { recursive: true });
  });

  test.describe("Twelve Data Basic key", () => {
    let server: TdServer | null = null;
    test.beforeAll(async ({}, testInfo) => {
      if (testInfo.project.name === "mobile") return;
      server = await startTdServer(3223, "provider-errors-basic", { TWELVEDATA_API_KEY: "E2E-PROVIDER-ERRORS-BASIC-0000", ...NO_OTHER_KEYS });
    });
    test.afterAll(() => stopServer(server?.child));

    test("API: crypto, forex and commodities separately; gold is PROVIDER_NOT_SUPPORTED and never requested", async () => {
      const s = server!;
      const btc = await quote(s, "crypto:binance:BTCUSDT");
      expect(btc.provider).toBe("binance");
      expect(["live", "stale", "disconnected"]).toContain(btc.status); // public Binance: whatever the network gives, never "unsupported"

      const eur = await quote(s, "forex:EUR_USD");
      expect(eur).toMatchObject({ provider: "twelvedata", status: "live", live: true });
      expect(Number.isFinite(eur.price)).toBe(true);

      const gold = await quote(s, "commodity:XAU_USD");
      expect(gold).toMatchObject({ status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED", live: false, price: null });
      expect(gold.note).toMatch(/Twelve Data Basic does not include commodities, so it is not used for XAU\/USD\. Configure OANDA .* or Alpha Vantage/);
      const silverChart = await candles(s, "commodity:XAG_USD", "1D");
      expect(silverChart).toMatchObject({ status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED", candles: [] });

      const heatingOil = await quote(s, "commodity:HO_USD");
      expect(heatingOil).toMatchObject({ status: "unavailable", errorCode: "DATA_UNAVAILABLE", live: false });

      // The same instruments in ONE watchlist request: still HTTP 200, every instrument with its own status.
      const batch = await getJson(s, "/api/v1/market/quote?instruments=crypto:binance:BTCUSDT,forex:EUR_USD,commodity:XAU_USD,commodity:HO_USD&mode=live");
      expect(batch.http).toBe(200);
      expect(batch.body.quotes.map((q: Json) => [q.instrumentId, q.errorCode ?? null])).toEqual([
        ["crypto:binance:BTCUSDT", btc.errorCode ?? null],
        ["forex:EUR_USD", null],
        ["commodity:XAU_USD", "PROVIDER_NOT_SUPPORTED"],
        ["commodity:HO_USD", "DATA_UNAVAILABLE"],
      ]);

      const status = await getJson(s, "/api/v1/market/status");
      expect(status.http).toBe(200);
      const td = status.body.providers.find((p: Json) => p.provider === "twelvedata");
      expect(td).toMatchObject({ configured: true, plan: { plan: "basic", source: "default", commodities: false } });
      expect(td.assetClasses).toEqual(["forex"]);
      expect(goldOrSilver(s)).toHaveLength(0);
    });

    test("UI: the gold chart says why it is unavailable; forex on the same key is LIVE; no server banner", async ({ page }) => {
      const s = server!;
      const pageErrors: string[] = [];
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await openChart(page, s, "commodity:XAU_USD", "1D");
      const message = page.getByTestId("chart-provider-message");
      await expect(message).toHaveAttribute("data-status", "unavailable");
      await expect(message).toContainText("Twelve Data Basic does not include commodities");
      await expect(message).toContainText("OANDA");
      const badge = page.getByTestId("feed-status-0");
      await expect(badge).toHaveAttribute("data-status", "unavailable");
      await expect(badge).toContainText("UNAVAILABLE");
      // No source is claimed: not "auto (oanda)", and Twelve Data is "not on this plan" rather than "not configured".
      const source = page.getByLabel("Data source");
      await expect(source.locator("option").first()).toHaveText("Source: auto (none available)");
      await expect(source.locator('option[value="twelvedata"]')).toContainText("(not on this plan)");
      await expect(source.locator('option[value="oanda"]')).toContainText("(not configured)");
      await expect(page.getByTestId("chart-legend-source")).toHaveText("no source selected");
      await expect(page.getByTestId("server-unreachable")).toHaveCount(0);
      await expect(page.getByTestId("server-error")).toHaveCount(0);
      await expect(page.getByTestId("app-feed-status")).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/1-basic-gold-unavailable.png` });

      await page.evaluate(() => (window as any).__devx.store.getState().setSlot(0, { instrumentId: "forex:EUR_USD", timeframe: "1h" }));
      await expect(badge).toHaveAttribute("data-status", "live");
      await expect(page.getByTestId("chart-provider-message")).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/2-basic-eurusd-live.png` });
      expect(goldOrSilver(s)).toHaveLength(0);
      expect(pageErrors).toEqual([]);
    });

    test("frontend: an HTTP 500 from the server is shown as a server error, a refused connection as unreachable", async ({ page }) => {
      const s = server!;
      await page.route("**/api/v1/market/status", (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "INTERNAL", message: "DEVXTRADES server error in GET /api/v1/market/status: simulated failure" } }),
        }),
      );
      await page.goto(`${s.url}/`);
      const serverError = page.getByTestId("server-error");
      await expect(serverError).toBeVisible();
      await expect(serverError).toContainText("is running but its status check failed: DEVXTRADES server error in GET /api/v1/market/status: simulated failure");
      await expect(page.getByTestId("server-unreachable")).toHaveCount(0);
      await expect(page.getByTestId("app-feed-status")).toHaveAttribute("data-status", "error");
      await page.screenshot({ path: `${SHOTS}/3-server-error-banner.png` });

      await page.unroute("**/api/v1/market/status");
      await page.route("**/api/v1/market/status", (route) => route.abort("connectionrefused"));
      await page.reload();
      await expect(page.getByTestId("server-unreachable")).toBeVisible();
      await expect(page.getByTestId("server-unreachable")).toContainText("Cannot reach the DEVXTRADES server");
      await expect(page.getByTestId("server-error")).toHaveCount(0);
      await expect(page.getByTestId("app-feed-status")).toHaveAttribute("data-status", "disconnected");
    });
  });

  test.describe("invalid Twelve Data key", () => {
    let server: TdServer | null = null;
    test.beforeAll(async ({}, testInfo) => {
      if (testInfo.project.name === "mobile") return;
      server = await startTdServer(3224, "provider-errors-invalid", { TWELVEDATA_API_KEY: "E2E-INVALID-KEY-0000", ...NO_OTHER_KEYS });
    });
    test.afterAll(() => stopServer(server?.child));

    test("API + Settings test: AUTH_FAILED with the provider's message; crypto and commodities unaffected", async () => {
      const s = server!;
      const eur = await quote(s, "forex:EUR_USD");
      expect(eur).toMatchObject({ provider: "twelvedata", status: "error", errorCode: "AUTH_FAILED", live: false, price: null });
      expect(eur.note).toMatch(/apikey\*\* parameter is incorrect/);
      expect(eur.note).not.toContain("E2E-INVALID-KEY-0000");
      const chart = await candles(s, "forex:EUR_USD", "1h");
      expect(chart).toMatchObject({ status: "error", errorCode: "AUTH_FAILED", candles: [] });

      const testRes = await fetch(`${s.url}/api/v1/settings/providers/twelvedata/test`, { method: "POST" });
      const result = (await testRes.json()) as Json;
      expect(result).toMatchObject({ ok: false, status: "auth_failed" });
      expect(result.message).not.toContain("E2E-INVALID-KEY-0000");

      expect((await quote(s, "commodity:XAU_USD")).errorCode).toBe("PROVIDER_NOT_SUPPORTED");
      expect((await quote(s, "crypto:binance:BTCUSDT")).provider).toBe("binance");
      expect((await getJson(s, "/api/v1/market/status")).http).toBe(200);
      expect(goldOrSilver(s)).toHaveLength(0);
      expect(s.calls().every((c) => c.result === 401)).toBe(true);
    });

    test("UI: the EUR/USD chart shows ERROR with the provider's reason, not a connection failure", async ({ page }) => {
      const s = server!;
      await openChart(page, s, "forex:EUR_USD", "1h");
      const badge = page.getByTestId("feed-status-0");
      await expect(badge).toHaveAttribute("data-status", "error");
      await expect(badge).not.toContainText("LIVE");
      await expect(page.getByText(/apikey\*\* parameter is incorrect/).first()).toBeVisible();
      await expect(page.getByTestId("server-unreachable")).toHaveCount(0);
      await expect(page.getByTestId("server-error")).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/4-invalid-key-eurusd.png` });
    });
  });

  test.describe("no keyed provider configured", () => {
    let server: TdServer | null = null;
    test.beforeAll(async ({}, testInfo) => {
      if (testInfo.project.name === "mobile") return;
      server = await startTdServer(3225, "provider-errors-nokey", { TWELVEDATA_API_KEY: "", ...NO_OTHER_KEYS });
    });
    test.afterAll(() => stopServer(server?.child));

    test("API: forex intraday and commodities explain what to configure; nothing is requested from Twelve Data", async () => {
      const s = server!;
      const eur1m = await candles(s, "forex:EUR_USD", "1m");
      expect(eur1m).toMatchObject({ status: "error", errorCode: "UNSUPPORTED_TIMEFRAME", candles: [] });
      expect(eur1m.note).toMatch(/Timeframe 1m is not available from the configured source\(s\) \(Frankfurter/);
      const gold = await quote(s, "commodity:XAU_USD");
      expect(gold).toMatchObject({ status: "not_configured", errorCode: "NOT_CONFIGURED", live: false });
      expect(gold.note).toMatch(/OANDA .*Alpha Vantage.*Twelve Data/);
      const testRes = (await (await fetch(`${s.url}/api/v1/settings/providers/twelvedata/test`, { method: "POST" })).json()) as Json;
      expect(testRes).toMatchObject({ ok: false, status: "not_configured" });
      expect((await getJson(s, "/api/v1/market/status")).http).toBe(200);
      expect(s.calls()).toHaveLength(0);
    });

    test("UI: the gold chart says NOT CONFIGURED with a link to Settings", async ({ page }) => {
      const s = server!;
      await openChart(page, s, "commodity:XAU_USD", "1D");
      const message = page.getByTestId("chart-provider-message");
      await expect(message).toHaveAttribute("data-status", "not_configured");
      await expect(message).toContainText("No configured provider for this instrument");
      await expect(message.getByRole("link", { name: /Settings/ })).toBeVisible();
      await expect(page.getByTestId("feed-status-0")).toContainText("NOT CONFIGURED");
      await expect(page.getByTestId("server-unreachable")).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/5-no-key-gold.png` });
    });
  });
});
