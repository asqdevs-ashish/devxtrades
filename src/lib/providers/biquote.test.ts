import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/**
 * BiQuote adapter + provider selection. Isolated database, no keys, fetch stubbed: never calls the real biquote.io.
 * The stub answers like the real API (checked 2026-12-07): OHLC envelope with bars NEWEST-FIRST and the open bar
 * marked isOpen, /api/latest keyed by symbol (absent = not carried), 404 / 429 / 503 bodies.
 */
const dir = mkdtempSync(join(tmpdir(), "devxtrades-biquote-"));
process.env.SQLITE_DATABASE_PATH = join(dir, "test.db");
process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.DEVXTRADES_DISABLE_WORKER = "true";
const ENV = [
  "TWELVEDATA_API_KEY",
  "TWELVEDATA_ENABLED",
  "OANDA_API_KEY",
  "OANDA_ACCOUNT_ID",
  "OANDA_ENABLED",
  "OANDA_ENV",
  "ALPHAVANTAGE_API_KEY",
  "ALPHAVANTAGE_ENABLED",
  "BIQUOTE_ENABLED",
];
for (const k of ENV) delete process.env[k];

const { closeDb } = await import("@/server/db");
const creds = await import("@/server/credentials");
const bqMod = await import("./biquote");
const { clearProviderCache } = await import("./cache");
const { fetchQuoteFor, fetchSeries, resolveInstrument, testProvider } = await import("@/lib/providers");
const { BIQUOTE_SYMBOLS } = await import("@/lib/market/biquote");
const { timeframeSeconds } = await import("@/lib/market/timeframes");

afterAll(() => {
  vi.unstubAllGlobals();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Market = "open" | "closed" | "stale";
let market: Market = "open";
/** Per-path override: status code (and optional body / headers). */
let failures: Array<{ match: RegExp; status: number | "network"; body?: unknown; headers?: Record<string, string> }> = [];
let calls: URL[] = [];
let bars: (symbol: string, interval: string, limit: number, to: string | null) => unknown[] = defaultBars;
let carried = new Set<string>();

const BASE: Record<string, number> = { XAUUSD: 3000, XAGUSD: 40, EURUSD: 1.1, GBPUSD: 1.3, USOIL: 80 };
const IV_S: Record<string, number> = { "1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400 };

function defaultBars(symbol: string, interval: string, limit: number, to: string | null): unknown[] {
  const step = IV_S[interval] * 1000;
  const now = market === "open" ? Date.now() : Date.now() - 3 * 86_400_000;
  const end = to ? Math.min(Date.parse(to), now) : now;
  const newest = Math.floor(end / step) * step;
  const p = BASE[symbol] ?? 100;
  const out = [];
  for (let i = 0; i < Math.min(limit, 300) + (to ? 0 : 1); i++) {
    const t = newest - i * step;
    const o = +(p + Math.sin(t / 7e6) * p * 0.001).toFixed(3);
    const c = +(o + Math.cos(t / 3e6) * p * 0.0005).toFixed(3);
    out.push({ openTime: new Date(t).toISOString().replace(".000", ""), open: o, high: Math.max(o, c) + 0.1, low: Math.min(o, c) - 0.1, close: c, volume: 0, tickVolume: 10 + i, isOpen: i === 0 && !to });
  }
  return out;
}

function tick(symbol: string) {
  const now = Date.now();
  const age = market === "open" ? 1 : market === "stale" ? 400 : 260_000;
  const at = new Date(now - age * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  const mid = BASE[symbol] ?? 100;
  return {
    symbol,
    bid: mid - 0.05,
    ask: mid + 0.05,
    mid,
    last: 0,
    volume: 0,
    high: mid + 10,
    low: mid - 10,
    dayDiffPercent: 0.42,
    timestamp: at,
    time: "2026.12.07 06:44:26",
    marketState: market === "closed" ? "closed" : "open",
    stale: market !== "open",
    quoteAgeSeconds: age,
    lastQuoteAt: at,
  };
}

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

beforeEach(async () => {
  bqMod.resetBiquoteState();
  clearProviderCache();
  for (const p of ["twelvedata", "oanda", "alphavantage", "biquote"] as const) await creds.removeProviderConfig(p);
  for (const k of ENV) delete process.env[k];
  creds.invalidateProviderConfig();
  market = "open";
  failures = [];
  calls = [];
  bars = defaultBars;
  carried = new Set(BIQUOTE_SYMBOLS);
  vi.restoreAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      calls.push(url);
      if (url.hostname !== "biquote.io") throw new TypeError(`fetch failed (offline test: ${url.hostname})`);
      const failure = failures.find((f) => f.match.test(url.pathname + url.search));
      if (failure) {
        if (failure.status === "network") throw new TypeError("fetch failed");
        return respond(failure.status, failure.body ?? { message: "failure" }, failure.headers);
      }
      const m = url.pathname.match(/^\/api\/([^/]+)\/ohlc$/);
      if (m) {
        const interval = url.searchParams.get("interval") ?? "1h";
        if (!IV_S[interval]) return respond(400, { message: `Invalid interval '${interval}'` });
        const symbol = decodeURIComponent(m[1]);
        const list = carried.has(symbol) ? bars(symbol, interval, Number(url.searchParams.get("limit") ?? 100), url.searchParams.get("to")) : [];
        return respond(200, { symbol, interval, bars: list });
      }
      if (url.pathname === "/api/latest") {
        const out: Record<string, unknown> = {};
        for (const s of url.searchParams.getAll("symbols")) if (carried.has(s)) out[s] = tick(s);
        return respond(200, out);
      }
      if (url.pathname === "/api/symbols") return respond(200, [...carried].map((name) => ({ name, hasData: true })));
      if (url.pathname === "/api/active") return respond(200, [...carried].map((name) => ({ name })));
      return respond(404, { message: `No tick data available for '${url.pathname}'` });
    }),
  );
});

const ohlcCalls = () => calls.filter((u) => u.pathname.endsWith("/ohlc"));
const latestCalls = () => calls.filter((u) => u.pathname === "/api/latest");

describe("provider selection with BiQuote (no keys needed)", () => {
  it("no keys at all: gold and silver resolve to BiQuote on every BiQuote timeframe; forex too", () => {
    for (const id of ["commodity:XAU_USD", "commodity:XAG_USD"]) {
      for (const tf of ["1m", "5m", "15m", "30m", "1h", "4h", "1D"]) {
        expect(resolveInstrument(id, "live", { timeframe: tf })).toMatchObject({ ok: true, source: { provider: "biquote" } });
      }
    }
    expect(resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1m" })).toMatchObject({ providerSymbol: "XAUUSD" });
    expect(resolveInstrument("commodity:XAG_USD", "live", { timeframe: "1m" })).toMatchObject({ providerSymbol: "XAGUSD" });
    expect(resolveInstrument("forex:EUR_USD", "live", { timeframe: "1m" })).toMatchObject({ ok: true, source: { provider: "biquote" }, providerSymbol: "EURUSD" });
    // Before BiQuote, daily EUR/USD came from the ECB fixing: a live source now comes first.
    expect(resolveInstrument("forex:GBP_USD", "live", { timeframe: "1D" })).toMatchObject({ ok: true, source: { provider: "biquote" } });
    expect(resolveInstrument("commodity:WTI_USD", "live", { timeframe: "5m" })).toMatchObject({ ok: true, providerSymbol: "USOIL" });
    expect(resolveInstrument("commodity:Brent_USD", "live", { timeframe: "5m" })).toMatchObject({ ok: true, providerSymbol: "UKOIL" });
  });

  it("timeframes BiQuote does not have natively are aggregated exactly; seconds are refused with the reason", () => {
    for (const tf of ["3m", "45m", "2h", "12h", "1W", "1M"]) {
      expect(resolveInstrument("commodity:XAU_USD", "live", { timeframe: tf })).toMatchObject({ ok: true, source: { provider: "biquote" } });
    }
    const r = resolveInstrument("commodity:XAU_USD", "live", { timeframe: "5s" });
    expect(r).toMatchObject({ ok: false, reason: "unsupported_timeframe" });
    if (!r.ok) expect(r.message).toMatch(/BiQuote/);
  });

  it("a provider configured with a key keeps priority: OANDA for gold, Twelve Data for forex", () => {
    process.env.OANDA_API_KEY = "unit-oanda-token";
    process.env.OANDA_ACCOUNT_ID = "101-001-0000000-001";
    creds.invalidateProviderConfig();
    expect(resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1m" })).toMatchObject({ ok: true, source: { provider: "oanda" } });
    delete process.env.OANDA_API_KEY;
    delete process.env.OANDA_ACCOUNT_ID;
    process.env.TWELVEDATA_API_KEY = "unit-td-key";
    creds.invalidateProviderConfig();
    expect(resolveInstrument("forex:EUR_USD", "live", { timeframe: "1m" })).toMatchObject({ ok: true, source: { provider: "twelvedata" } });
    // Twelve Data Basic is still never used for gold: BiQuote serves it instead.
    expect(resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1m" })).toMatchObject({ ok: true, source: { provider: "biquote" } });
    // Choosing BiQuote in the chart's source picker is honoured.
    expect(resolveInstrument("forex:EUR_USD", "live", { timeframe: "1m", preferred: "biquote" })).toMatchObject({ ok: true, source: { provider: "biquote" } });
  });

  it("BIQUOTE_ENABLED=false: BiQuote is never selected (gold without keys is NOT_CONFIGURED again)", () => {
    process.env.BIQUOTE_ENABLED = "false";
    creds.invalidateProviderConfig();
    const r = resolveInstrument("commodity:XAU_USD", "live", { timeframe: "1m" });
    expect(r).toMatchObject({ ok: false, reason: "not_configured" });
    expect(resolveInstrument("forex:EUR_USD", "live", { timeframe: "1D" })).toMatchObject({ ok: true, source: { provider: "frankfurter" } });
  });

  it("crypto is unaffected", () => {
    expect(resolveInstrument("crypto:binance:BTCUSDT", "live", { timeframe: "1m" })).toMatchObject({ ok: true, source: { provider: "binance" } });
  });
});

describe("candles (REST)", () => {
  it("XAU/USD and XAG/USD on every native timeframe: ascending bars, exact spacing, open bar included, LIVE", async () => {
    for (const id of ["commodity:XAU_USD", "commodity:XAG_USD"]) {
      for (const [tf, iv] of [["1m", "1m"], ["5m", "5m"], ["15m", "15m"], ["30m", "30m"], ["1h", "1h"], ["4h", "4h"], ["1D", "1d"]]) {
        clearProviderCache();
        calls = [];
        const s = await fetchSeries({ instrumentId: id, timeframe: tf, limit: 300, mode: "live" });
        expect(s).toMatchObject({ provider: "biquote", status: "live", live: true, timeframe: tf });
        expect(s.errorCode).toBeUndefined();
        expect(ohlcCalls()).toHaveLength(1);
        expect(ohlcCalls()[0].searchParams.get("interval")).toBe(iv);
        const c = s.candles;
        expect(c.length).toBeGreaterThan(100);
        for (let i = 1; i < c.length; i++) expect(c[i].t - c[i - 1].t).toBe(timeframeSeconds(tf) * 1000);
        // The open (in-progress) bar is the newest one, in the current bucket.
        expect(c[c.length - 1].t).toBe(Math.floor(Date.now() / (timeframeSeconds(tf) * 1000)) * timeframeSeconds(tf) * 1000);
        expect(c.every((b) => b.h >= Math.max(b.o, b.c) && b.l <= Math.min(b.o, b.c) && b.v > 0)).toBe(true);
        expect(s.volumeNote).toMatch(/Tick volume/);
      }
    }
  });

  it("3m is aggregated from 1m bars exactly (open of the first, close of the last, high/low/volume over the bucket)", async () => {
    const s1 = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "1m", limit: 300, mode: "live" });
    clearProviderCache();
    const s3 = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "3m", limit: 50, mode: "live" });
    expect(s3.status).toBe("live");
    const bucket = s3.candles[s3.candles.length - 3];
    const parts = s1.candles.filter((c) => c.t >= bucket.t && c.t < bucket.t + 180_000);
    expect(parts).toHaveLength(3);
    expect(bucket).toEqual({
      t: parts[0].t,
      o: parts[0].o,
      h: Math.max(...parts.map((p) => p.h)),
      l: Math.min(...parts.map((p) => p.l)),
      c: parts[2].c,
      v: parts.reduce((a, p) => a + p.v, 0),
    });
  });

  it("one /api/latest request for the market state, shared by simultaneous charts (symbols param repeated, no commas)", async () => {
    await Promise.all([
      fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "1m", limit: 300, mode: "live" }),
      fetchSeries({ instrumentId: "commodity:XAG_USD", timeframe: "1m", limit: 300, mode: "live" }),
      fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "1m", limit: 300, mode: "live" }),
    ]);
    expect(latestCalls()).toHaveLength(1);
    expect(latestCalls()[0].searchParams.getAll("symbols").sort()).toEqual(["XAGUSD", "XAUUSD"]);
    expect(latestCalls()[0].search).not.toContain("%2C");
    // Identical OHLC requests in flight at the same time cost one upstream request.
    expect(ohlcCalls()).toHaveLength(2);
  });

  it("closed market: last real bars, status MARKET CLOSED, never LIVE", async () => {
    market = "closed";
    for (const tf of ["1m", "1D"]) {
      clearProviderCache();
      const s = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: tf, limit: 300, mode: "live" });
      expect(s.status).toBe("closed");
      expect(s.candles.length).toBeGreaterThan(0);
      expect(s.note).toMatch(/Market closed: last BiQuote XAUUSD price at .*Not a live price/);
    }
  });

  it("BiQuote reports a stale quote while 'open' → STALE", async () => {
    market = "stale";
    const s = await fetchSeries({ instrumentId: "commodity:XAG_USD", timeframe: "1m", limit: 300, mode: "live" });
    expect(s.status).toBe("stale");
    expect(s.note).toMatch(/stale, not a live price/);
  });

  it("market state unknown (tick request failed) → STALE, not LIVE", async () => {
    failures.push({ match: /^\/api\/latest/, status: 503 });
    const s = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "1m", limit: 300, mode: "live" });
    expect(s.candles.length).toBeGreaterThan(0);
    expect(s.status).toBe("stale");
    expect(s.note).toMatch(/did not report whether the XAUUSD market is open/);
  });

  it("malformed bars are dropped, never repaired; duplicate times keep the newest copy", async () => {
    bars = () => [
      { openTime: "2026-12-07T06:44:00Z", open: 10, high: 12, low: 9, close: 11, tickVolume: 5, isOpen: true },
      { openTime: "2026-12-07T06:44:00Z", open: 1, high: 1, low: 1, close: 1, tickVolume: 1 },
      { openTime: "2026-12-07T06:43:00Z", open: 10, high: 9, low: 11, close: 10 },
      { openTime: "2026-12-07T06:42:00Z", open: "x", high: 12, low: 9, close: 11 },
      { openTime: null, open: 10, high: 12, low: 9, close: 11 },
      { openTime: "2026-12-07T06:41:00Z", open: 10, high: 10.5, low: 9.5, close: 10.2, tickVolume: 3 },
    ];
    const s = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "1m", limit: 300, mode: "live" });
    expect(s.candles).toEqual([
      { t: Date.parse("2026-12-07T06:41:00Z"), o: 10, h: 10.5, l: 9.5, c: 10.2, v: 3 },
      { t: Date.parse("2026-12-07T06:44:00Z"), o: 10, h: 12, l: 9, c: 11, v: 5 },
    ]);
  });

  it("older history: `to` = the end time, only bars up to it, no market-state request", async () => {
    const end = Date.now() - 2 * 3600_000;
    const s = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "1m", limit: 100, mode: "live", endTime: end });
    expect(ohlcCalls()[0].searchParams.get("to")).toBe(new Date(end).toISOString());
    expect(latestCalls()).toHaveLength(0);
    expect(s.candles.length).toBeGreaterThan(0);
    expect(s.candles.every((c) => c.t <= end)).toBe(true);
  });

  it("errors stay errors: 503 outage, unknown symbol, network failure, 429 with cooldown", async () => {
    failures = [{ match: /\/ohlc/, status: 503 }];
    let s = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "1m", limit: 300, mode: "live" });
    expect(s).toMatchObject({ status: "error", errorCode: "UPSTREAM", provider: "biquote", candles: [] });
    expect(s.note).toMatch(/provider outage, HTTP 503/);

    failures = [];
    clearProviderCache();
    carried.delete("XAGUSD");
    s = await fetchSeries({ instrumentId: "commodity:XAG_USD", timeframe: "1m", limit: 300, mode: "live" });
    expect(s).toMatchObject({ candles: [], errorCode: "DATA_UNAVAILABLE" });
    carried.add("XAGUSD");

    failures = [{ match: /./, status: "network" }];
    clearProviderCache();
    s = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "5m", limit: 300, mode: "live" });
    expect(s).toMatchObject({ status: "disconnected", errorCode: "NETWORK" });

    failures = [{ match: /./, status: 429, headers: { "Retry-After": "60" }, body: { error: "rate_limited", message: "Too many requests" } }];
    clearProviderCache();
    s = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "15m", limit: 300, mode: "live" });
    expect(s).toMatchObject({ status: "rate_limited", errorCode: "RATE_LIMITED" });
    const before = calls.length;
    failures = [];
    clearProviderCache();
    s = await fetchSeries({ instrumentId: "commodity:XAU_USD", timeframe: "30m", limit: 300, mode: "live" });
    expect(s.status).toBe("rate_limited");
    expect(calls.length).toBe(before); // cooldown: nothing sent until Retry-After has passed
    expect(bqMod.biquoteHealth()).toMatchObject({ consecutiveFailures: expect.any(Number), lastError: expect.stringMatching(/rate limit/) });
  });
});

describe("quotes", () => {
  it("open market: mid price, bid/ask, day change, LIVE; several instruments = one batched request", async () => {
    const [xau, xag, eur] = await Promise.all([
      fetchQuoteFor("commodity:XAU_USD", "live"),
      fetchQuoteFor("commodity:XAG_USD", "live"),
      fetchQuoteFor("forex:EUR_USD", "live"),
    ]);
    expect(xau).toMatchObject({ provider: "biquote", providerSymbol: "XAUUSD", price: 3000, bid: 2999.95, ask: 3000.05, changePct24h: 0.42, status: "live", live: true, volume24h: null });
    expect(xag).toMatchObject({ provider: "biquote", price: 40, status: "live" });
    expect(eur).toMatchObject({ provider: "biquote", price: 1.1, status: "live" });
    expect(latestCalls()).toHaveLength(1);
    expect(latestCalls()[0].searchParams.getAll("symbols").sort()).toEqual(["EURUSD", "XAGUSD", "XAUUSD"]);
    expect("freshness" in xau).toBe(false);
  });

  it("closed market: last price with MARKET CLOSED, not live, no day change arrow", async () => {
    market = "closed";
    const q = await fetchQuoteFor("commodity:XAU_USD", "live");
    expect(q).toMatchObject({ status: "closed", live: false, changePct24h: null, price: 3000 });
    expect(q.note).toMatch(/Market closed/);
  });

  it("symbol BiQuote does not carry → DATA_UNAVAILABLE for that quote only", async () => {
    carried.delete("USOIL");
    const [oil, gold] = await Promise.all([fetchQuoteFor("commodity:WTI_USD", "live"), fetchQuoteFor("commodity:XAU_USD", "live")]);
    expect(oil).toMatchObject({ errorCode: "DATA_UNAVAILABLE", live: false });
    expect(oil.note).toMatch(/BiQuote has no quote for USOIL/);
    expect(gold.status).toBe("live");
  });
});

describe("connection test and catalogue check", () => {
  it("reports prices, market state and whether every catalogue symbol is carried", async () => {
    let r = await testProvider("biquote");
    expect(r).toMatchObject({ ok: true, status: "connected" });
    expect(r.message).toMatch(/XAUUSD 3000 \(open\)/);
    expect(r.message).toContain(`All ${BIQUOTE_SYMBOLS.length} DEVXTRADES symbols are carried`);
    carried.delete("XPBUSD");
    r = await testProvider("biquote");
    expect(r.message).toMatch(/1 of \d+ DEVXTRADES symbols are NOT carried: XPBUSD/);
  });

  it("the catalogue maps gold, silver, oil and the majors to BiQuote symbols", () => {
    for (const s of ["XAUUSD", "XAGUSD", "XPTUSD", "XPDUSD", "USOIL", "UKOIL", "XNGUSD", "EURUSD", "GBPUSD", "USDJPY"]) expect(BIQUOTE_SYMBOLS).toContain(s);
  });
});
