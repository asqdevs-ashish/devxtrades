import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

// Isolated database + fake key (never touches data/devxtrades.db, never calls the real API: fetch is stubbed).
const dir = mkdtempSync(join(tmpdir(), "devxtrades-td-"));
process.env.SQLITE_DATABASE_PATH = join(dir, "test.db");
process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.DEVXTRADES_DISABLE_WORKER = "true";
process.env.TWELVEDATA_API_KEY = "unit-test-td-key";
for (const k of ["OANDA_API_KEY", "OANDA_ACCOUNT_ID", "ALPHAVANTAGE_API_KEY", "TWELVEDATA_ENABLED"]) delete process.env[k];
// Twelve Data's own commodity rules are tested without the keyless BiQuote source (biquote.test.ts covers that).
process.env.BIQUOTE_ENABLED = "false";

const { closeDb, getDb } = await import("@/server/db");
const usage = await import("@/server/usage");
const creds = await import("@/server/credentials");
const td = await import("./twelvedata");
const { fetchQuoteFor, fetchSeries, resolveInstrument } = await import("@/lib/providers");
const { clearProviderCache } = await import("./cache");

afterAll(() => {
  vi.unstubAllGlobals();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Mode = "ok" | "json429" | "http429" | "day429" | "network" | "left0";
interface Call {
  path: string;
  params: URLSearchParams;
}
let calls: Call[] = [];
let mode: Mode = "ok";

function body(path: string, p: URLSearchParams): Record<string, unknown> {
  const now = Date.now();
  if (path === "quote") {
    return { symbol: p.get("symbol"), close: "1.10000", percent_change: "0.1", high: "1.2", low: "1.0", timestamp: Math.floor(now / 86_400_000) * 86_400, last_quote_at: Math.floor(now / 60_000) * 60 };
  }
  if (path === "time_series") {
    const size = Number(p.get("outputsize"));
    const end = p.get("end_date") ? Date.parse(`${p.get("end_date")!.replace(" ", "T")}Z`) : now;
    const step = p.get("interval") === "1h" ? 3_600_000 : 60_000;
    const last = Math.floor(end / step) * step;
    const values = Array.from({ length: size }, (_, i) => {
      const t = new Date(last - (size - 1 - i) * step).toISOString();
      return { datetime: `${t.slice(0, 10)} ${t.slice(11, 19)}`, open: "1.1", high: "1.2", low: "1.0", close: "1.15" };
    });
    return { meta: {}, values, status: "ok" };
  }
  if (path === "api_usage") return { current_usage: 1, plan_limit: 8, daily_usage: 42, plan_daily_limit: 800, plan_category: "basic" };
  if (path === "price") return { price: "1.10000" };
  return { status: "error", code: 404, message: "unknown" };
}

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(String(input));
      const path = url.pathname.slice(1);
      calls.push({ path, params: url.searchParams });
      await new Promise((r) => setTimeout(r, 5));
      if (mode === "network") throw new TypeError("fetch failed");
      const used = calls.length;
      const headers = { "content-type": "application/json", "api-credits-used": String(used), "api-credits-left": String(Math.max(0, 8 - used)) };
      if (mode === "json429" || mode === "http429") {
        return new Response(
          JSON.stringify({ code: 429, status: "error", message: "You have run out of API credits for the current minute. 9 API credits were used, with the current limit being 8. Wait for the next minute or consider switching to a higher tier plan at https://twelvedata.com/pricing" }),
          { status: mode === "http429" ? 429 : 200, headers: { ...headers, "api-credits-left": "0" } },
        );
      }
      if (mode === "day429") {
        return new Response(JSON.stringify({ code: 429, status: "error", message: "You have run out of API credits for the day. 801 API credits were used, with the current limit being 800." }), { status: 200, headers });
      }
      if (mode === "left0") return new Response(JSON.stringify(body(path, url.searchParams)), { status: 200, headers: { ...headers, "api-credits-used": "8", "api-credits-left": "0" } });
      return new Response(JSON.stringify(body(path, url.searchParams)), { status: 200, headers });
    }),
  );
}

beforeEach(async () => {
  calls = [];
  mode = "ok";
  td.resetTwelveDataCache();
  usage.resetUsageRuntime();
  clearProviderCache();
  getDb().prepare("DELETE FROM api_usage").run();
  getDb().prepare("DELETE FROM candle_cache").run();
  await creds.removeProviderConfig("twelvedata");
  vi.useRealTimers();
  stubFetch();
});

describe("Twelve Data request gateway", () => {
  it("concurrent duplicate candle requests (different limits, StrictMode-style repeats) cost ONE credit; repeats hit the cache", async () => {
    const reqs = [500, 500, 500, 400, 5, 500].map((limit) => fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit, mode: "live" }));
    const series = await Promise.all(reqs);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe("time_series");
    expect(calls[0].params.get("outputsize")).toBe("1000");
    expect(series.map((s) => s.status)).toEqual(Array(6).fill("live"));
    expect(series[0].candles).toHaveLength(500);
    expect(series[4].candles).toHaveLength(5);

    const again = await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit: 500, mode: "live" });
    expect(calls).toHaveLength(1);
    expect(again.note).toMatch(/Cached copy fetched/);
    expect(usage.usageSummary("twelvedata").requestsToday).toBe(1);
  });

  it("same-instrument quotes are deduplicated and cached for 50 s; the age comes from last_quote_at", async () => {
    const quotes = await Promise.all(Array.from({ length: 6 }, () => fetchQuoteFor("forex:EUR_USD", "live")));
    expect(calls).toHaveLength(1);
    expect(quotes.every((q) => q.status === "live" && q.price === 1.1)).toBe(true);
    expect(quotes[0].exchangeTs).toBe(Math.floor(Date.now() / 60_000) * 60_000);
    await fetchQuoteFor("forex:EUR_USD", "live");
    expect(calls).toHaveLength(1);
  });

  it("records api-credits-used / api-credits-left from every response", async () => {
    await fetchQuoteFor("forex:EUR_USD", "live");
    await fetchQuoteFor("forex:GBP_USD", "live");
    const u = usage.usageSummary("twelvedata");
    expect(u.upstream).toMatchObject({ creditsUsed: 2, creditsLeft: 6, current: true });
    expect(u.usedThisMinute).toBe(2);
    expect(u.requestsToday).toBe(2);
  });

  for (const variant of ["json429", "http429"] as const) {
    it(`429 (${variant === "json429" ? "HTTP 200 + JSON code" : "HTTP status"}) → RATE LIMITED, cooldown to the next minute, no retries, nothing sent meanwhile`, async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-07T10:15:20Z"));
      mode = variant;
      const q = await fetchQuoteFor("forex:EUR_USD", "live");
      expect(q.status).toBe("rate_limited");
      expect(q.live).toBe(false);
      expect(Number.isNaN(q.price)).toBe(true);
      expect(q.note).toMatch(/run out of API credits for the current minute/);
      expect(calls).toHaveLength(1); // no automatic retry

      mode = "ok";
      const burst = await Promise.all([
        fetchQuoteFor("forex:GBP_USD", "live"),
        fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit: 500, mode: "live" }),
        fetchSeries({ instrumentId: "forex:USD_JPY", timeframe: "1h", limit: 500, mode: "live" }),
      ]);
      expect(burst.map((r) => r.status)).toEqual(["rate_limited", "rate_limited", "rate_limited"]);
      expect(calls).toHaveLength(1);
      const u = usage.usageSummary("twelvedata");
      expect(u.cooldownUntil).toBe(Date.parse("2026-12-07T10:16:01Z"));
      expect(u.rateLimitedToday).toBe(1);
      expect(u.upstream?.creditsLeft).toBe(0);

      vi.setSystemTime(new Date("2026-12-07T10:16:02Z"));
      const after = await fetchQuoteFor("forex:GBP_USD", "live");
      expect(after.status).toBe("live");
      expect(calls).toHaveLength(2);
    });
  }

  it("the daily 429 cools down until 00:00 UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T21:00:00Z"));
    mode = "day429";
    await fetchQuoteFor("forex:EUR_USD", "live");
    expect(usage.usageSummary("twelvedata").cooldownUntil).toBe(Date.parse("2026-12-08T00:00:05Z"));
  });

  it("a cached real quote is shown as RATE LIMITED (never LIVE) during a cooldown", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T10:15:05Z"));
    await fetchQuoteFor("forex:EUR_USD", "live");
    vi.setSystemTime(new Date("2026-12-07T10:16:10Z")); // cache expired
    mode = "json429";
    clearProviderCache();
    const q = await fetchQuoteFor("forex:EUR_USD", "live");
    expect(q.status).toBe("rate_limited");
    expect(q.live).toBe(false);
    expect(q.price).toBe(1.1);
    expect(q.receivedAt).toBe(Date.parse("2026-12-07T10:15:05Z"));
    expect(q.note).toMatch(/Showing the last real quote, fetched 2026-12-07T10:15:05/);
  });

  it("0 credits left reported by the provider (key shared with another app) stops requests until the next minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T10:15:05Z"));
    mode = "left0";
    const first = await fetchQuoteFor("forex:EUR_USD", "live");
    expect(first.status).toBe("live");
    mode = "ok";
    const second = await fetchSeries({ instrumentId: "forex:GBP_USD", timeframe: "1m", limit: 100, mode: "live" });
    expect(second.status).toBe("rate_limited");
    expect(second.note).toMatch(/0 credits left this minute/);
    expect(calls).toHaveLength(1);
  });

  it("a burst whose first response already counts the others does not invent '0 credits left'", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T10:15:01.000Z"));
    for (let i = 0; i < 6; i++) usage.reserveRequest("twelvedata"); // 6 requests sent together
    vi.setSystemTime(new Date("2026-12-07T10:15:01.200Z"));
    usage.noteUpstreamCredits("twelvedata", 6, 2); // first response: the provider already counted all 6
    vi.setSystemTime(new Date("2026-12-07T10:15:01.300Z"));
    expect(() => usage.reserveRequest("twelvedata")).not.toThrow(); // 7th: really available
    expect(() => usage.reserveRequest("twelvedata")).not.toThrow(); // 8th
    expect(() => usage.reserveRequest("twelvedata")).toThrow(/0 credits left this minute/); // 9th: provider has none
    expect(usage.usageSummary("twelvedata").cooldownUntil).toBe(Date.parse("2026-12-07T10:16:01Z"));
  });

  it("low-priority quotes keep the last 2 credits of a minute for charts (an older real quote → DELAYED)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T10:15:01Z"));
    await fetchQuoteFor("forex:EUR_USD", "live"); // 1 credit, cached until 10:15:51
    vi.setSystemTime(new Date("2026-12-07T10:15:55Z"));
    for (let i = 0; i < 6; i++) usage.reserveRequest("twelvedata"); // 7 of 8 in the last 60 s
    const deferred = await fetchQuoteFor("forex:GBP_USD", "live");
    expect(deferred.status).toBe("rate_limited"); // nothing cached: the refusal is reported as is
    expect(Number.isNaN(deferred.price)).toBe(true);
    expect(deferred.note).toMatch(/kept for opening charts/);
    const delayed = await fetchQuoteFor("forex:EUR_USD", "live");
    expect(delayed.status).toBe("delayed");
    expect(delayed.live).toBe(false);
    expect(delayed.price).toBe(1.1);
    expect(delayed.receivedAt).toBe(Date.parse("2026-12-07T10:15:01Z"));
    // A chart (high priority) still gets the last credit.
    const chart = await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit: 100, mode: "live" });
    expect(chart.status).not.toBe("rate_limited");
    expect(calls.map((c) => c.path)).toEqual(["quote", "time_series"]);
  });

  it("scrolling back pages with end_date once per page instead of re-downloading the latest window", async () => {
    const latest = await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1h", limit: 500, mode: "live" });
    const before = latest.candles[0].t;
    const page = await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1h", limit: 1000, mode: "live", endTime: before - 1 });
    expect(calls[1].params.get("end_date")).toBe(new Date(before - 1).toISOString().slice(0, 19).replace("T", " "));
    expect(page.candles.every((c) => c.t < before)).toBe(true);
    await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1h", limit: 1000, mode: "live", endTime: before - 1 });
    expect(calls).toHaveLength(2);
  });

  it("candles survive a restart in SQLite (no request after the in-memory cache is gone)", async () => {
    await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit: 500, mode: "live" });
    td.resetTwelveDataCache();
    clearProviderCache();
    const again = await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit: 500, mode: "live" });
    expect(again.candles).toHaveLength(500);
    expect(calls).toHaveLength(1);
  });

  it("a network failure is not retried; cached bars are shown as DISCONNECTED, not LIVE", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T10:15:05Z"));
    await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit: 50, mode: "live" });
    vi.setSystemTime(new Date("2026-12-07T10:17:00Z"));
    mode = "network";
    const s = await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit: 50, mode: "live" });
    expect(calls).toHaveLength(2);
    expect(s.status).toBe("disconnected");
    expect(s.candles).toHaveLength(50);
    expect(s.note).toMatch(/Not refreshed: Network error/);
  });
});

describe("Twelve Data plan and commodities", () => {
  it("Basic is never selected for gold/silver; a recorded Grow plan allows it", async () => {
    const gold = resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1D" });
    expect(gold.ok).toBe(false);
    if (!gold.ok) {
      // Twelve Data IS configured, so this is "not supported on this plan", not "not configured".
      expect(gold.reason).toBe("provider_not_supported");
      expect(gold.message).toMatch(/Twelve Data Basic does not include commodities/);
      expect(gold.missing).toContain("Twelve Data Grow plan or higher (Basic has no commodities)");
    }
    // Even when asked for explicitly.
    expect(resolveInstrument("commodity:XAU_USD", "live", { preferred: "twelvedata", timeframe: "1D" }).ok).toBe(false);
    const series = await fetchSeries({ instrumentId: "commodity:XAG_USD", timeframe: "1D", limit: 100, mode: "live" });
    expect(series.status).toBe("unavailable");
    expect(series.errorCode).toBe("PROVIDER_NOT_SUPPORTED");
    const quote = await fetchQuoteFor("commodity:XAU_USD", "live");
    expect(quote.status).toBe("unavailable");
    expect(quote.errorCode).toBe("PROVIDER_NOT_SUPPORTED");
    expect(quote.note).toMatch(/Configure OANDA .* or Alpha Vantage/);
    expect(calls).toHaveLength(0);

    // Forex still uses Twelve Data.
    const fx = resolveInstrument("forex:EUR_USD", "live", { timeframe: "1m" });
    expect(fx.ok && fx.adapter.provider).toBe("twelvedata");

    creds.setProviderOption("twelvedata", "plan", "grow");
    const paid = resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1D" });
    expect(paid.ok && paid.adapter.provider).toBe("twelvedata");
  });

  it("Test connection records the plan and the provider-reported daily usage", async () => {
    const result = await td.twelveData.testConnection();
    expect(result.ok).toBe(true);
    expect(result.message).toContain("Today: 42/800 credits");
    expect(td.twelveDataPlan()).toMatchObject({ plan: "basic", source: "test" });
    expect(usage.usageSummary("twelvedata").upstreamDaily).toMatchObject({ used: 42, limit: 800 });
    expect(calls.map((c) => c.path)).toEqual(["api_usage", "price"]);
    expect(calls.every((c) => c.params.get("apikey") === "unit-test-td-key")).toBe(true);
  });
});
