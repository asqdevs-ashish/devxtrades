/**
 * TEST-ONLY preload: `node --import ./e2e/support/biquote-mock.mjs …next start…` (see startTdServer `imports`).
 *
 * Answers https://biquote.io/api/* inside the spawned server process like the real API (shapes checked 2026-12-07):
 *  - GET /api/{symbol}/ohlc?interval=&limit=&to=  → { symbol, interval, bars } NEWEST-FIRST, the in-progress bar has
 *    isOpen: true (only while the market is open), volume 0, tickVolume > 0. Invalid interval → 400.
 *  - GET /api/latest?symbols=A&symbols=B          → object keyed by symbol (absent = not carried)
 *  - GET /api/{symbol}                            → one tick, 404 when not carried
 * Prices are synthetic and obviously so (XAUUSD ≈ 3000, XAGUSD ≈ 40). Only test servers load this file.
 *
 * BQ_MOCK_STATE: JSON file read on every request, so a spec can switch modes while the server runs:
 *   { "market": "open" | "closed", "fail": null | 503 }
 * BQ_MOCK_LOG: every request is appended as one JSON line { t, path, symbol, interval, to }.
 */
import { appendFileSync, readFileSync } from "node:fs";

const realFetch = globalThis.fetch;
const LOG = process.env.BQ_MOCK_LOG;
const STATE = process.env.BQ_MOCK_STATE;
const BASE = { XAUUSD: 3000, XAGUSD: 40, EURUSD: 1.1, GBPUSD: 1.3, USOIL: 80, UKOIL: 85 };
const IV = { "1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400 };
const WINDOW = { "1m": 300, "5m": 288, "15m": 192, "30m": 192, "1h": 168, "4h": 180, "1d": 500 };

function state() {
  try {
    return { market: "open", fail: null, ...JSON.parse(readFileSync(STATE, "utf8")) };
  } catch {
    return { market: "open", fail: null };
  }
}

function log(entry) {
  if (LOG) appendFileSync(LOG, JSON.stringify({ t: Date.now(), ...entry }) + "\n");
}

function price(symbol, t) {
  const b = BASE[symbol] ?? 100;
  return +(b * (1 + 0.002 * Math.sin(t / 700_000) + 0.0005 * Math.sin(t / 61_000))).toFixed(3);
}

function iso(t) {
  return new Date(t).toISOString().replace(".000Z", "Z");
}

/** Last price of a closed market: fixed (like a weekend close), 3 days before this server started. */
const CLOSED_AT = Math.floor((Date.now() - 3 * 86_400_000) / 1000) * 1000;

/** Last price time: now while open; CLOSED_AT while closed. */
function lastQuoteAt(market) {
  return market === "open" ? Date.now() - 1000 : CLOSED_AT;
}

function bars(symbol, interval, limit, to, market) {
  const step = IV[interval] * 1000;
  const end = Math.min(to ? Date.parse(to) : Infinity, lastQuoteAt(market));
  const newest = Math.floor(end / step) * step;
  const openBar = market === "open" && !to;
  const n = Math.min(limit, WINDOW[interval]) + (openBar ? 1 : 0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = newest - i * step;
    const o = price(symbol, t);
    const c = price(symbol, t + step - 1000);
    const wiggle = (BASE[symbol] ?? 100) * 0.0004;
    out.push({ openTime: iso(t), open: o, high: +(Math.max(o, c) + wiggle).toFixed(3), low: +(Math.min(o, c) - wiggle).toFixed(3), close: c, volume: 0, tickVolume: 50 + (i % 17), isOpen: openBar && i === 0 });
  }
  return out;
}

function tick(symbol, market) {
  const at = lastQuoteAt(market);
  const mid = price(symbol, at);
  const age = Math.round((Date.now() - at) / 1000);
  return {
    symbol,
    bid: +(mid - 0.05).toFixed(3),
    ask: +(mid + 0.05).toFixed(3),
    last: 0,
    volume: 0,
    timestamp: iso(Math.floor(at / 1000) * 1000),
    time: "2026.12.07 06:44:26",
    source: "E2E mock",
    high: +(mid * 1.01).toFixed(3),
    low: +(mid * 0.99).toFixed(3),
    direction: "UP",
    dayDiffPercent: 0.5,
    description: `${symbol} (mock)`,
    spread: 0.1,
    mid,
    marketState: market,
    stale: market !== "open",
    quoteAgeSeconds: age,
    lastQuoteAt: iso(Math.floor(at / 1000) * 1000),
  };
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

globalThis.fetch = async function biquoteMockFetch(input, init) {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
  if (!raw || !raw.startsWith("https://biquote.io/api/")) return realFetch(input, init);
  const url = new URL(raw);
  const s = state();
  const m = url.pathname.match(/^\/api\/([^/]+)\/ohlc$/);
  log({ path: m ? "ohlc" : url.pathname, symbol: m ? decodeURIComponent(m[1]) : url.searchParams.getAll("symbols").join(","), interval: url.searchParams.get("interval"), to: url.searchParams.get("to") });
  if (s.fail) return json(s.fail, { message: `mock failure ${s.fail}` });
  if (m) {
    const symbol = decodeURIComponent(m[1]);
    const interval = url.searchParams.get("interval") ?? "1h";
    if (!IV[interval]) return json(400, { message: `Invalid interval '${interval}'`, validIntervals: Object.keys(IV) });
    if (!(symbol in BASE)) return json(200, { symbol, interval, bars: [] });
    return json(200, { symbol, interval, bars: bars(symbol, interval, Number(url.searchParams.get("limit") ?? 100), url.searchParams.get("to"), s.market) });
  }
  if (url.pathname === "/api/latest") {
    const out = {};
    for (const sym of url.searchParams.getAll("symbols")) if (sym in BASE) out[sym] = tick(sym, s.market);
    return json(200, out);
  }
  if (url.pathname === "/api/symbols") return json(200, Object.keys(BASE).map((name) => ({ name, hasData: true })));
  if (url.pathname === "/api/active") return json(200, s.market === "open" ? Object.keys(BASE).map((name) => ({ name })) : []);
  const one = url.pathname.match(/^\/api\/([^/]+)$/);
  if (one && one[1] in BASE) return json(200, tick(one[1], s.market));
  return json(404, { message: `No tick data available for '${one?.[1] ?? url.pathname}'` });
};
