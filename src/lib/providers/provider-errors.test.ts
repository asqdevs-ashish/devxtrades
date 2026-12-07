import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";

/**
 * Provider selection must never take the market-data API down, and must never pick a source that cannot serve the
 * instrument. Covers the 2026-12 crash (TypeError "reading 'plan'" in twelveDataPlan → GET /market/quote 500) and
 * forex / crypto / commodities with missing keys, invalid keys, the Twelve Data Basic plan and unavailable instruments.
 *
 * Isolated database + fake keys: never touches data/devxtrades.db and never calls a real API (fetch is stubbed).
 */
const dir = mkdtempSync(join(tmpdir(), "devxtrades-provider-errors-"));
process.env.SQLITE_DATABASE_PATH = join(dir, "test.db");
process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.DEVXTRADES_DISABLE_WORKER = "true";
const KEYED_ENV = [
  "TWELVEDATA_API_KEY",
  "TWELVEDATA_ENABLED",
  "OANDA_API_KEY",
  "OANDA_ACCOUNT_ID",
  "OANDA_ENABLED",
  "OANDA_ENV",
  "ALPHAVANTAGE_API_KEY",
  "ALPHAVANTAGE_ENABLED",
];
for (const k of KEYED_ENV) delete process.env[k];
// These cases are about selection when NO keyless gold / forex source is enabled (the situation before BiQuote, and
// still the situation with BIQUOTE_ENABLED=false). BiQuote enabled is covered in biquote.test.ts.
process.env.BIQUOTE_ENABLED = "false";

// Route handlers are called directly here (provider behaviour, not sign-in): stand in a valid owner session.
// Authentication itself is covered by src/server/auth/auth.test.ts and e2e/auth.spec.ts.
vi.mock("@/server/auth/guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/guard")>()),
  requireApiSession: async () => ({ id: "unit", idHash: "unit", remember: true, createdAt: 0, lastSeenAt: 0, expiresAt: Date.now() + 60_000, label: "unit test" }),
}));
const { closeDb, getDb } = await import("@/server/db");
const usage = await import("@/server/usage");
const creds = await import("@/server/credentials");
const td = await import("./twelvedata");
const { clearProviderCache } = await import("./cache");
const { fetchQuoteFor, fetchSeries, providerStatuses, resolveInstrument, testProvider } = await import("@/lib/providers");
const quoteRoute = await import("@/app/api/v1/market/quote/route");
const statusRoute = await import("@/app/api/v1/market/status/route");

const memo = (globalThis as unknown as { __devxProviderMemo: Map<string, unknown> }).__devxProviderMemo;

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Upstream = "offline" | "td-ok" | "td-invalid-key" | "td-invalid-key-http401" | "td-plan-403";
let upstream: Upstream = "offline";
let calls: URL[] = [];

function tdBody(url: URL): Record<string, unknown> {
  const path = url.pathname.slice(1);
  const now = Date.now();
  if (path === "quote") return { symbol: url.searchParams.get("symbol"), close: "1.10000", percent_change: "0.1", high: "1.2", low: "1.0", last_quote_at: Math.floor(now / 1000) };
  if (path === "api_usage") return { current_usage: 1, plan_limit: 8, daily_usage: 3, plan_daily_limit: 800, plan_category: "Basic" };
  if (path === "price") return { price: "1.10000" };
  return { status: "error", code: 404, message: "unknown" };
}

const INVALID_KEY_BODY = {
  code: 401,
  message: "**apikey** parameter is incorrect or not specified. You can get your free API key instantly following this link: https://twelvedata.com/pricing.",
  status: "error",
};

beforeEach(async () => {
  td.resetTwelveDataCache();
  usage.resetUsageRuntime();
  clearProviderCache();
  getDb().prepare("DELETE FROM api_usage").run();
  for (const p of ["twelvedata", "oanda", "alphavantage"] as const) await creds.removeProviderConfig(p);
  for (const k of KEYED_ENV) delete process.env[k];
  creds.invalidateProviderConfig();
  upstream = "offline";
  calls = [];
  vi.restoreAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      calls.push(url);
      if (upstream === "offline" || url.hostname !== "api.twelvedata.com") throw new TypeError("fetch failed (no network in unit tests)");
      const headers = { "content-type": "application/json", "api-credits-used": "1", "api-credits-left": "7" };
      if (upstream === "td-invalid-key") return new Response(JSON.stringify(INVALID_KEY_BODY), { status: 200, headers });
      if (upstream === "td-invalid-key-http401") return new Response(JSON.stringify(INVALID_KEY_BODY), { status: 401, headers });
      if (upstream === "td-plan-403") {
        return new Response(
          JSON.stringify({ code: 403, status: "error", message: "XAU/USD is available starting with Grow plan. Consider upgrading at https://twelvedata.com/pricing" }),
          { status: 200, headers },
        );
      }
      return new Response(JSON.stringify(tdBody(url)), { status: 200, headers });
    }),
  );
});

function configureTwelveData() {
  process.env.TWELVEDATA_API_KEY = "unit-test-td-key";
  creds.invalidateProviderConfig("twelvedata");
}

function configureOanda() {
  // Fake practice credentials: only provider SELECTION is tested here (fetch is stubbed, nothing reaches OANDA).
  process.env.OANDA_API_KEY = "unit-test-oanda-token";
  process.env.OANDA_ACCOUNT_ID = "101-001-0000000-001";
  creds.invalidateProviderConfig("oanda");
}

function configureAlphaVantage() {
  process.env.ALPHAVANTAGE_API_KEY = "unit-test-av-key";
  creds.invalidateProviderConfig("alphavantage");
}

/** Put a config object into the shared memo the way an older module instance would have left it (no `options`). */
function plantPreOptionsConfig() {
  const current = creds.getProviderConfig("twelvedata") as unknown as Record<string, unknown>;
  const older = { ...current };
  delete older.options;
  delete older.shape;
  memo.set("twelvedata", older);
}

/** A current-shape config whose plan cannot be read: any access to options.plan throws. */
function plantUnreadablePlan() {
  const current = creds.getProviderConfig("twelvedata");
  const options = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "plan") throw new Error("plan storage unreadable (test)");
        return undefined;
      },
    },
  );
  memo.set("twelvedata", { ...current, options });
}

async function quoteBatch(ids: string[]) {
  const res = await quoteRoute.GET(new Request(`http://localhost/api/v1/market/quote?instruments=${ids.join(",")}&mode=live`) as never);
  return { http: res.status, body: (await res.json()) as { quotes: Array<{ instrumentId: string; status: string; errorCode?: string; note?: string; price: number; provider: string }> } };
}

describe("root cause: provider config objects cached by an older module version", () => {
  it("a memo entry without `options` (built before the field existed) is rebuilt instead of crashing twelveDataPlan()", async () => {
    configureTwelveData();
    plantPreOptionsConfig();
    // Before the fix this threw: TypeError: Cannot read properties of undefined (reading 'plan')
    //   at twelveDataPlan (twelvedata.ts:130) ← twelveDataServesCommodities ← planRestriction ← usable
    //   ← resolveInstrument ← fetchQuoteFor, which made GET /api/v1/market/quote answer HTTP 500.
    expect(() => td.twelveDataPlan()).not.toThrow();
    const cfg = creds.getProviderConfig("twelvedata");
    expect(cfg.shape).toBe(creds.PROVIDER_CONFIG_SHAPE);
    expect(cfg.options).toEqual({});

    plantPreOptionsConfig();
    const q = await fetchQuoteFor("commodity:XAU_USD", "live");
    expect(q.status).toBe("unavailable");
    expect(q.errorCode).toBe("PROVIDER_NOT_SUPPORTED");
    expect(Number.isNaN(q.price)).toBe(true);
    expect(calls).toHaveLength(0); // gold is never requested from a Basic key
  });

  it("the quote route answers 200 for a mixed crypto / forex / commodity batch with a stale memo entry", async () => {
    configureTwelveData();
    upstream = "td-ok";
    plantPreOptionsConfig();
    const { http, body } = await quoteBatch(["forex:EUR_USD", "commodity:XAU_USD"]);
    expect(http).toBe(200);
    const [eur, gold] = body.quotes;
    expect(eur).toMatchObject({ instrumentId: "forex:EUR_USD", provider: "twelvedata", status: "live", price: 1.1 });
    expect(gold).toMatchObject({ instrumentId: "commodity:XAU_USD", status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED" });
    expect(calls.map((u) => u.searchParams.get("symbol"))).toEqual(["EUR/USD"]);
  });

  it("/market/status answers 200 with a stale memo entry (no false 'cannot reach the server')", async () => {
    configureTwelveData();
    plantPreOptionsConfig();
    const res = await statusRoute.GET(new NextRequest("http://127.0.0.1/api/v1/market/status"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { providers: Array<{ provider: string; plan?: { plan: string; commodities: boolean }; assetClasses: string[] }> };
    const tdStatus = body.providers.find((p) => p.provider === "twelvedata")!;
    expect(tdStatus.plan).toMatchObject({ plan: "basic", commodities: false });
    expect(tdStatus.assetClasses).not.toContain("commodity");
  });
});

describe("getProviderConfig: options is always an object", () => {
  for (const [label, json] of [
    ["invalid JSON", "{not json"],
    ["a JSON array", "[1,2]"],
    ["a JSON number", "42"],
    ["JSON null", "null"],
    ["an empty string", ""],
  ] as const) {
    it(`options_json = ${label} → {} and Basic is assumed`, () => {
      configureTwelveData();
      creds.setProviderOption("twelvedata", "probe", 1); // creates the row
      getDb().prepare("UPDATE provider_config SET options_json = ? WHERE provider = 'twelvedata'").run(json);
      creds.invalidateProviderConfig("twelvedata");
      expect(creds.getProviderConfig("twelvedata").options).toEqual({});
      expect(td.twelveDataPlan()).toEqual({ plan: "basic", source: "default", checkedAt: null, commodities: false });
    });
  }
});

describe("twelveDataPlan(): missing or invalid plan information", () => {
  it("never checked → Basic assumed, no commodities", () => {
    expect(td.twelveDataPlan()).toMatchObject({ plan: "basic", source: "default", commodities: false });
    expect(td.twelveDataServesCommodities()).toBe(false);
  });

  it("a non-text plan value is not trusted", () => {
    creds.setProviderOption("twelvedata", "plan", 42);
    creds.setProviderOption("twelvedata", "planCheckedAt", "yesterday");
    const plan = td.twelveDataPlan();
    expect(plan).toMatchObject({ plan: "basic", source: "invalid", checkedAt: null, commodities: false });
    expect(plan.note).toMatch(/not readable/);
  });

  it("an unrecognised plan name never enables commodities", () => {
    creds.setProviderOption("twelvedata", "plan", "Mystery-Tier");
    const plan = td.twelveDataPlan();
    expect(plan).toMatchObject({ plan: "mystery-tier", source: "invalid", commodities: false });
    expect(plan.note).toMatch(/Unrecognised Twelve Data plan/);
  });

  it("recognised plans: Basic/free = no commodities; Grow and higher (any case) = commodities", () => {
    for (const [name, commodities] of [
      ["Basic", false],
      ["free", false],
      ["Grow", true],
      ["PRO", true],
      ["ultra", true],
      ["Enterprise", true],
    ] as const) {
      creds.setProviderOption("twelvedata", "plan", name);
      expect(td.twelveDataPlan()).toMatchObject({ plan: name.toLowerCase(), source: "test", commodities });
    }
  });

  it("an unrecognised plan is shown in the resolver message instead of being treated as paid", () => {
    configureTwelveData();
    creds.setProviderOption("twelvedata", "plan", "Mystery-Tier");
    const r = resolveInstrument("commodity:XAU_USD", "live");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("provider_not_supported");
      expect(r.message).toMatch(/Unrecognised Twelve Data plan "mystery-tier"/);
    }
  });
});

describe("plan detection that throws is contained (fail closed, rest of the API intact)", () => {
  it("commodities: Twelve Data is not selected, the reason is explained, other instruments still work", async () => {
    configureTwelveData();
    upstream = "td-ok";
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    plantUnreadablePlan();
    const gold = resolveInstrument("commodity:XAU_USD", "live");
    expect(gold.ok).toBe(false);
    if (!gold.ok) {
      expect(gold.reason).toBe("provider_not_supported");
      expect(gold.message).toMatch(/plan could not be read \(plan storage unreadable \(test\)\)/);
    }
    // Logged on the server (not silently swallowed).
    expect(errors.mock.calls.some((c) => String(c[0]).includes("Twelve Data plan could not be read"))).toBe(true);

    plantUnreadablePlan();
    const { http, body } = await quoteBatch(["crypto:binance:BTCUSDT", "forex:EUR_USD", "commodity:XAU_USD"]);
    expect(http).toBe(200);
    expect(body.quotes.map((q) => q.instrumentId)).toEqual(["crypto:binance:BTCUSDT", "forex:EUR_USD", "commodity:XAU_USD"]);
    expect(body.quotes[0]).toMatchObject({ provider: "binance", status: "disconnected" }); // no network here, reported honestly
    expect(body.quotes[1]).toMatchObject({ provider: "twelvedata", status: "live", price: 1.1 });
    expect(body.quotes[2]).toMatchObject({ status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED" });
    expect(calls.filter((u) => u.hostname === "api.twelvedata.com").map((u) => u.searchParams.get("symbol"))).toEqual(["EUR/USD"]);
  });

  it("/market/status keeps every provider; only the unreadable one carries an error", async () => {
    configureTwelveData();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    plantUnreadablePlan();
    const statuses = providerStatuses();
    // 10 providers since BiQuote (public) was added; every one is still reported.
    expect(statuses).toHaveLength(10);
    expect(statuses.find((s) => s.provider === "biquote")).toMatchObject({ requiresCredentials: false });
    const tdStatus = statuses.find((s) => s.provider === "twelvedata")!;
    expect(tdStatus.error).toContain("Twelve Data (Basic) status could not be read: plan storage unreadable");
    expect(tdStatus.assetClasses).toEqual([]);
    expect(statuses.find((s) => s.provider === "binance")).toMatchObject({ configured: true });
    expect(statuses.filter((s) => s.error)).toHaveLength(1);

    plantUnreadablePlan();
    expect((await statusRoute.GET(new NextRequest("http://127.0.0.1/api/v1/market/status"))).status).toBe(200);
  });
});

describe("crypto (public providers): unaffected by keyed-provider state", () => {
  it("BTC/USDT resolves to Binance with no keys, with Twelve Data configured and with its plan unreadable", () => {
    expect(resolveInstrument("crypto:binance:BTCUSDT", "live", { timeframe: "1m" })).toMatchObject({ ok: true, source: { provider: "binance" } });
    configureTwelveData();
    expect(resolveInstrument("crypto:binance:BTCUSDT", "live", { timeframe: "1m" })).toMatchObject({ ok: true, source: { provider: "binance" } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    plantUnreadablePlan();
    expect(resolveInstrument("crypto:binance:BTCUSDT", "live", { timeframe: "1m" })).toMatchObject({ ok: true, source: { provider: "binance" } });
  });

  it("a network failure is reported as DISCONNECTED with the error, never as live", async () => {
    const q = await fetchQuoteFor("crypto:binance:BTCUSDT", "live");
    expect(q).toMatchObject({ provider: "binance", status: "disconnected", live: false, errorCode: "NETWORK" });
    expect(Number.isNaN(q.price)).toBe(true);
  });
});

describe("forex", () => {
  it("missing Twelve Data key: intraday is refused with the reason, daily falls back to the ECB reference rate", async () => {
    const intraday = resolveInstrument("forex:EUR_USD", "live", { timeframe: "1m" });
    expect(intraday.ok).toBe(false);
    if (!intraday.ok) {
      expect(intraday.reason).toBe("unsupported_timeframe");
      expect(intraday.message).toMatch(/Timeframe 1m is not available from the configured source\(s\) \(Frankfurter/);
    }
    const series = await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1m", limit: 50, mode: "live" });
    expect(series).toMatchObject({ status: "error", errorCode: "UNSUPPORTED_TIMEFRAME" });
    expect(resolveInstrument("forex:EUR_USD", "live", { timeframe: "1D" })).toMatchObject({ ok: true, source: { provider: "frankfurter" } });
    expect(calls.filter((u) => u.hostname === "api.twelvedata.com")).toHaveLength(0);
    const test = await testProvider("twelvedata");
    expect(test).toMatchObject({ ok: false, status: "not_configured" });
    expect(test.message).toContain("Twelve Data (Basic) API key (TWELVEDATA_API_KEY");
  });

  it("Basic key: EUR/USD is served by Twelve Data (forex is included in Basic)", async () => {
    configureTwelveData();
    upstream = "td-ok";
    const q = await fetchQuoteFor("forex:EUR_USD", "live");
    expect(q).toMatchObject({ provider: "twelvedata", status: "live", live: true, price: 1.1 });
    expect(q.errorCode).toBeUndefined();
  });

  for (const variant of ["td-invalid-key", "td-invalid-key-http401"] as const) {
    it(`invalid key (${variant === "td-invalid-key" ? "HTTP 200 + code 401" : "HTTP 401"}) → AUTH_FAILED error with the provider's message, never live`, async () => {
      configureTwelveData();
      upstream = variant;
      const q = await fetchQuoteFor("forex:EUR_USD", "live");
      expect(q).toMatchObject({ provider: "twelvedata", status: "error", live: false, errorCode: "AUTH_FAILED" });
      expect(q.noSource).toBeUndefined(); // Twelve Data WAS selected; it refused the key
      expect(Number.isNaN(q.price)).toBe(true);
      expect(q.note).toMatch(/apikey|Authentication failed/);
      expect(q.note).not.toContain("unit-test-td-key");
      const series = await fetchSeries({ instrumentId: "forex:EUR_USD", timeframe: "1h", limit: 50, mode: "live" });
      expect(series).toMatchObject({ status: "error", errorCode: "AUTH_FAILED", candles: [] });
      const test = await testProvider("twelvedata");
      expect(test).toMatchObject({ ok: false, status: "auth_failed" });
      expect(test.message).not.toContain("unit-test-td-key");
    });
  }
});

describe("commodities", () => {
  it("no keys at all: XAU/USD is NOT CONFIGURED and names the providers that can serve it", async () => {
    const q = await fetchQuoteFor("commodity:XAU_USD", "live");
    expect(q).toMatchObject({ status: "not_configured", errorCode: "NOT_CONFIGURED", live: false });
    expect(q.note).toMatch(/OANDA .*Alpha Vantage.*Twelve Data/);
    expect(calls).toHaveLength(0);
  });

  it("Twelve Data Basic only: XAU/USD and XAG/USD are PROVIDER_NOT_SUPPORTED (Twelve Data is never selected, not even when preferred)", async () => {
    configureTwelveData();
    upstream = "td-ok";
    for (const id of ["commodity:XAU_USD", "commodity:XAG_USD"]) {
      const q = await fetchQuoteFor(id, "live", "twelvedata");
      expect(q).toMatchObject({ status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED", live: false });
      expect(q.note).toMatch(/Twelve Data Basic does not include commodities, so it is not used for XA[UG]\/USD\. Configure OANDA .* or Alpha Vantage/);
      expect(q.noSource).toBe(true);
      const s = await fetchSeries({ instrumentId: id, timeframe: "1D", limit: 50, mode: "live", provider: "twelvedata" });
      expect(s).toMatchObject({ status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED", candles: [], noSource: true });
      // Configured but not on the plan — said as such, not as "not configured".
      expect(s.alternatives?.find((a) => a.provider === "twelvedata")).toMatchObject({ ready: false, notSupported: expect.stringMatching(/Basic has no commodities/) });
      expect(s.alternatives?.find((a) => a.provider === "oanda")).toMatchObject({ ready: false });
      expect(s.alternatives?.find((a) => a.provider === "oanda")?.notSupported).toBeUndefined();
    }
    expect(calls).toHaveLength(0);
  });

  it("Twelve Data Basic + OANDA configured: XAU/USD uses OANDA (a genuinely supported provider)", () => {
    configureTwelveData();
    configureOanda();
    const r = resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1h" });
    expect(r).toMatchObject({ ok: true, source: { provider: "oanda", symbol: "XAU_USD" } });
    // Asked for Twelve Data explicitly: still OANDA, and the switch is reported.
    const preferred = resolveInstrument("commodity:XAU_USD", "live", { preferred: "twelvedata", timeframe: "1h" });
    expect(preferred).toMatchObject({ ok: true, source: { provider: "oanda" }, fallbackFrom: "twelvedata" });
  });

  it("Twelve Data Basic + Alpha Vantage configured: daily XAU/USD uses Alpha Vantage; intraday is refused with the reason", () => {
    configureTwelveData();
    configureAlphaVantage();
    expect(resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1D" })).toMatchObject({ ok: true, source: { provider: "alphavantage" } });
    const intraday = resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1m" });
    expect(intraday).toMatchObject({ ok: false, reason: "unsupported_timeframe" });
  });

  it("a recorded Grow plan selects Twelve Data; if the provider then refuses (plan error), that is PROVIDER_NOT_SUPPORTED, not success", async () => {
    configureTwelveData();
    creds.setProviderOption("twelvedata", "plan", "grow");
    expect(resolveInstrument("commodity:XAU_USD", "live")).toMatchObject({ ok: true, source: { provider: "twelvedata" } });
    upstream = "td-plan-403";
    const q = await fetchQuoteFor("commodity:XAU_USD", "live");
    expect(q).toMatchObject({ provider: "twelvedata", status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED", live: false });
    expect(q.note).toMatch(/Not included in this Twelve Data plan: XAU\/USD is available starting with Grow/);
    expect(Number.isNaN(q.price)).toBe(true);
  });

  it("an instrument with no free source (Heating oil) is DATA_UNAVAILABLE", async () => {
    configureTwelveData();
    const q = await fetchQuoteFor("commodity:HO_USD", "live");
    expect(q).toMatchObject({ status: "unavailable", errorCode: "DATA_UNAVAILABLE", live: false });
    expect(q.note).toMatch(/DATA NOT AVAILABLE FROM CONFIGURED FREE PROVIDERS/);
    const s = await fetchSeries({ instrumentId: "commodity:HO_USD", timeframe: "1D", limit: 50, mode: "live" });
    expect(s).toMatchObject({ status: "unavailable", errorCode: "DATA_UNAVAILABLE", candles: [] });
  });

  it("an unknown instrument id is DATA_UNAVAILABLE (and does not fail the batch)", async () => {
    const { http, body } = await quoteBatch(["commodity:NOPE_USD", "commodity:XAU_USD"]);
    expect(http).toBe(200);
    expect(body.quotes[0]).toMatchObject({ status: "unavailable", errorCode: "DATA_UNAVAILABLE" });
    expect(body.quotes[1]).toMatchObject({ status: "not_configured", errorCode: "NOT_CONFIGURED" });
  });
});
