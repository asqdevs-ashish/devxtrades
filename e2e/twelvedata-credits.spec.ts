import { expect, test } from "@playwright/test";
import { awayFromMinuteEdge, byEndpoint, perMinute, startTdServer, stopServer, tdUsage as usage, writeReport, type TdServer } from "./support/td-server";

/**
 * Twelve Data credit consumption, measured. Each server here is a SEPARATE production server (the build made by the
 * main webServer) with its own SQLite file, a fake TWELVEDATA_API_KEY and the test-only preload
 * e2e/support/twelvedata-mock.mjs, which answers api.twelvedata.com like the Basic plan (8 credits/min, headers
 * api-credits-used / api-credits-left, 429 over the limit) and logs every upstream request. The assertions count
 * those upstream requests — i.e. the credits the app really spends — not what the app says about itself.
 *
 * Results are also written to test-results/td-credits/<label>.json (label: TD_REPORT_LABEL, default "after").
 */
const LABEL = process.env.TD_REPORT_LABEL ?? "after";
const FAKE_KEY = "E2E-TD-CREDITS-FAKE-0000cccc";
const FAKE_ENV = { TWELVEDATA_API_KEY: FAKE_KEY, TWELVEDATA_ENABLED: "true", OANDA_API_KEY: "", OANDA_ACCOUNT_ID: "", ALPHAVANTAGE_API_KEY: "" };
const report: Record<string, unknown> = { label: LABEL, at: new Date().toISOString() };
const record = (key: string, value: unknown) => writeReport(LABEL, report, key, value);

test.describe.configure({ mode: "serial" });

test.describe("Twelve Data credit budget (Basic plan simulator)", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "one set of separate servers is enough");
  });

  test.describe("normal plan limit", () => {
    let server: TdServer | null = null;
    test.beforeAll(async ({}, testInfo) => {
      if (testInfo.project.name === "mobile") return;
      server = await startTdServer(3220, "td-credits", FAKE_ENV);
    });
    test.afterAll(() => stopServer(server?.child));

    test("concurrent duplicate candle and quote requests reach Twelve Data once", async () => {
      const s = server!;
      await awayFromMinuteEdge();
      const candles = (q: string) => fetch(`${s.url}/api/v1/market/candles?${q}`).then((r) => r.json());
      const quote = (q: string) => fetch(`${s.url}/api/v1/market/quote?${q}`).then((r) => r.json());
      const burst = () =>
        Promise.all([
          ...Array.from({ length: 6 }, () => candles("instrument=forex:EUR_USD&timeframe=1m&limit=500&mode=live")),
          candles("instrument=forex:EUR_USD&timeframe=1m&limit=400&mode=live"),
          candles("instrument=forex:EUR_USD&timeframe=1m&limit=500&mode=live&provider=twelvedata"),
          fetch(`${s.url}/api/v1/market/sources?instrument=forex:EUR_USD&timeframe=1m`).then((r) => r.json()),
          ...Array.from({ length: 6 }, () => quote("instrument=forex:EUR_USD&mode=live")),
          quote("instruments=forex:EUR_USD,forex:GBP_USD&mode=live"),
          quote("instruments=forex:GBP_USD,forex:EUR_USD&mode=live"),
          quote("instrument=forex:EUR_USD&mode=live&provider=twelvedata"),
        ]);
      const first = await burst();
      const afterFirst = s.calls();
      const second = await burst();
      const afterSecond = s.calls();
      record("duplicateBurst", {
        clientRequestsPerBurst: first.length,
        upstreamAfterFirstBurst: afterFirst.length,
        upstreamAfterSecondBurst: afterSecond.length,
        endpoints: byEndpoint(afterSecond),
      });

      // Real data came back (synthetic mock prices, but through the real code path) and nothing was invented.
      const series = first[0] as { status: string; candles: unknown[]; provider: string };
      expect(series.provider).toBe("twelvedata");
      expect(series.candles.length).toBeGreaterThan(100);
      const q = (second[9] as { quotes: Array<{ price: number; provider: string }> }).quotes[0];
      expect(q.provider).toBe("twelvedata");
      expect(Number.isFinite(q.price)).toBe(true);

      // One time_series for EUR/USD 1min, one quote each for EUR/USD and GBP/USD — and nothing more on the repeat.
      expect(afterFirst.filter((c) => c.path === "time_series")).toHaveLength(1);
      expect(afterFirst.filter((c) => c.path === "quote" && c.symbol === "EUR/USD")).toHaveLength(1);
      expect(afterFirst.filter((c) => c.path === "quote" && c.symbol === "GBP/USD")).toHaveLength(1);
      expect(afterFirst).toHaveLength(3);
      expect(afterSecond).toHaveLength(3);

      // Header tracking: the app saw what the provider reported.
      const u = await usage(s.url);
      record("usageAfterBurst", u);
      expect(u.requestsToday).toBe(3);
      expect(u.upstream?.creditsUsed).toBe(3);
      expect(u.upstream?.creditsLeft).toBe(5);
    });

    test("a 2-minute workspace session with 3 Twelve Data charts + forex watchlist stays within 8 credits/min", async ({ page }) => {
      test.setTimeout(240_000);
      const s = server!;
      const before = s.calls().length;
      await page.goto(`${s.url}/`);
      await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
      await page.evaluate(() => {
        const d = (window as any).__devx;
        const st = d.store.getState();
        d.updateSettings({ layout: "four" });
        st.setSlot(0, { instrumentId: "forex:EUR_USD", timeframe: "1m" });
        st.setSlot(1, { instrumentId: "forex:GBP_USD", timeframe: "15m" });
        st.setSlot(2, { instrumentId: "commodity:XAU_USD", timeframe: "1D" });
        st.setSlot(3, { instrumentId: "forex:EUR_USD", timeframe: "1h" });
      });
      const select = page.getByRole("combobox", { name: "Watchlist" }).first();
      if (await select.isVisible().catch(() => false)) {
        const forex = await select.locator("option", { hasText: "Forex majors" }).getAttribute("value");
        if (forex) await select.selectOption(forex);
      }
      await expect.poll(() => page.evaluate(() => (window as any).__devx?.charts?.[0]?.debugState().bars ?? 0), { timeout: 30_000 }).toBeGreaterThan(100);
      await page.waitForTimeout(125_000);
      const session = s.calls().slice(before);
      const minutes = perMinute(session);
      const u = await usage(s.url);
      record("uiSession", {
        durationSec: 125,
        upstreamTotal: session.length,
        perMinute: minutes,
        rateLimitedByProvider: session.filter((c) => c.result === 429 || c.result === "429-day").length,
        goldOrSilverCalls: session.filter((c) => /^XA[UG]\//.test(c.symbol)).length,
        endpoints: byEndpoint(session),
        appUsage: u,
      });
      const all = s.calls();
      for (const n of Object.values(perMinute(all))) expect(n).toBeLessThanOrEqual(8);
      expect(all.filter((c) => c.result === 429 || c.result === "429-day")).toHaveLength(0);
      // Gold is never requested from Twelve Data Basic (needs OANDA or Alpha Vantage).
      expect(all.filter((c) => /^XA[UG]\//.test(c.symbol))).toHaveLength(0);
      // The app's own counter matches what the provider saw.
      expect(u.requestsToday).toBe(all.length);
    });

    test("Data & health shows this minute's and today's Twelve Data usage", async ({ page }) => {
      const s = server!;
      await page.goto(`${s.url}/`);
      await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
      await page.getByRole("button", { name: "Data & health" }).first().click();
      const card = page.getByTestId("usage-twelvedata").first();
      await expect(card).toBeVisible();
      await expect(card).toContainText(/This minute\s*\d+\s*\/\s*8/);
      await expect(card).toContainText(/Today\s*\d+\s*\/\s*800/);
      await expect(card).toContainText(/Provider says\s*\d+ used · \d+ left/);
      await expect(card).toContainText("basic (assumed until Settings → Test connection reports it)");
      await page.goto(`${s.url}/settings`);
      const settingsCard = page.getByTestId("provider-twelvedata").first();
      await settingsCard.getByRole("button", { expanded: false }).first().click();
      await expect(settingsCard.getByTestId("usage-twelvedata")).toContainText(/Today\s*\d+\s*\/\s*800/);
      // Twelve Data Basic is offered for forex only, not as a commodities provider.
      await expect(page.locator('section[aria-labelledby="sec-forex"]').getByTestId("provider-twelvedata")).toHaveCount(1);
      await expect(page.locator('section[aria-labelledby="sec-commodity"]').getByTestId("provider-twelvedata")).toHaveCount(0);
    });
  });

  test.describe("provider says 429 (key shared with another app)", () => {
    let server: TdServer | null = null;
    test.beforeAll(async ({}, testInfo) => {
      if (testInfo.project.name === "mobile") return;
      // The simulated provider allows only 3 credits/min while its headers still count to 8: as if another app spent
      // 5 credits on the same key after our last response (so the 4th request really gets a 429).
      server = await startTdServer(3221, "td-credits-429", { ...FAKE_ENV, TD_MOCK_PER_MINUTE: "3", TD_MOCK_HEADER_LIMIT: "8" });
    });
    test.afterAll(() => stopServer(server?.child));

    test("429 starts a cooldown until the next minute: no retry storm, and the error stays an error", async () => {
      test.setTimeout(150_000);
      const s = server!;
      await awayFromMinuteEdge(40_000);
      const symbols = ["EUR_USD", "GBP_USD", "USD_JPY", "AUD_USD", "USD_CAD"];
      const results: Array<{ status: string; price: number; note?: string }> = [];
      for (const sym of symbols) {
        const body = (await (await fetch(`${s.url}/api/v1/market/quote?instrument=forex:${sym}&mode=live`)).json()) as {
          quotes: Array<{ status: string; price: number; note?: string }>;
        };
        results.push(body.quotes[0]);
      }
      // Hammer it: charts, quotes, a watchlist batch — all inside the cooldown.
      const hammer = await Promise.all([
        ...Array.from({ length: 10 }, (_, i) =>
          fetch(`${s.url}/api/v1/market/candles?instrument=forex:${symbols[i % 5]}&timeframe=5m&limit=300&mode=live`).then((r) => r.json()),
        ),
        ...Array.from({ length: 10 }, () => fetch(`${s.url}/api/v1/market/quote?instruments=${symbols.map((x) => `forex:${x}`).join(",")}&mode=live`).then((r) => r.json())),
      ]);
      const calls = s.calls();
      const u = await usage(s.url);
      record("rateLimit", {
        quoteStatuses: results.map((r) => r.status),
        upstreamCalls: calls.length,
        upstream429: calls.filter((c) => c.result === 429).length,
        hammerRequests: hammer.length,
        cooldownUntil: u.cooldownUntil ? new Date(u.cooldownUntil).toISOString() : null,
        appUsage: u,
      });
      // 3 accepted + exactly 1 rejected request reached the provider; everything after waited for the reset.
      expect(results.slice(0, 3).map((r) => r.status)).toEqual(["live", "live", "live"]);
      expect(results[3].status).toBe("rate_limited");
      expect(results[3].note).toMatch(/run out of API credits for the current minute/);
      expect(Number.isFinite(results[3].price)).toBe(false); // no price was invented for the rejected symbol
      expect(results[4].status).toBe("rate_limited");
      expect(calls).toHaveLength(4);
      expect(calls.filter((c) => c.result === 429)).toHaveLength(1);
      for (const h of hammer.slice(0, 10) as Array<{ status: string }>) expect(h.status).toBe("rate_limited");
      expect(u.cooldownUntil).toBeGreaterThan(Date.now());
      expect(u.upstream?.creditsLeft).toBe(0);
      expect(u.rateLimitedToday).toBeGreaterThanOrEqual(1);

      // After the reset the app asks again — once — and gets data.
      await new Promise((r) => setTimeout(r, Math.max(0, u.cooldownUntil - Date.now()) + 1_000));
      const again = (await (await fetch(`${s.url}/api/v1/market/quote?instrument=forex:AUD_USD&mode=live`)).json()) as { quotes: Array<{ status: string }> };
      expect(again.quotes[0].status).toBe("live");
      expect(s.calls()).toHaveLength(5);
    });
  });
});
