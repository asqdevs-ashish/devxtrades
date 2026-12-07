import { aggregateCandles, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { credential, isProviderReady, markProviderSuccess, missingCredentials } from "@/server/credentials";
import { cachedCandles, readCandleCache } from "@/server/candleCache";
import { noteUpstreamRateLimit, reserveRequest } from "@/server/usage";
import { fetchJson, num } from "./http";

const BASE = "https://www.alphavantage.co/query";

/**
 * Alpha Vantage provider symbols used in the instrument catalogue:
 *   FX:EUR/USD                → FX_DAILY / FX_WEEKLY / FX_MONTHLY (free; FX_INTRADAY is premium and not used)
 *   METAL:XAU | METAL:XAG     → GOLD_SILVER_HISTORY (daily/weekly/monthly) + GOLD_SILVER_SPOT for the quote
 *   SERIES:WTI|BRENT|NATURAL_GAS            → daily/weekly/monthly single-value EIA spot series
 *   SERIES:COPPER|WHEAT|CORN|COTTON|SUGAR|COFFEE → monthly single-value global price series (IMF via FRED)
 *
 * Free key = 25 requests/day, so every response is cached in SQLite and quotes are derived from the cached
 * series where possible. Nothing from this provider is ever labelled LIVE.
 */
const DAILY_SERIES = new Set(["WTI", "BRENT", "NATURAL_GAS"]);

type AvJson = Record<string, unknown> & {
  Information?: string;
  Note?: string;
  "Error Message"?: string;
};

/**
 * Alpha Vantage answers HTTP 200 for everything; errors are in the body. Order matters: the rate-limit texts
 * ("…1 request per second…", "…25 requests per day…") ALSO mention the premium plans, so they are matched before the
 * premium-endpoint text. Exported for tests.
 */
export function detectAvError(data: AvJson, key?: string): void {
  // The daily-limit text says "We have detected your API key as <KEY> …": never pass the key on.
  const clean = (t: unknown) => {
    let s = String(t).replace(/(api ?key (?:as|is)\s+)\S+/gi, "$1••••");
    if (key && key.length >= 4) s = s.split(key).join("••••");
    return s;
  };
  const info = data.Information ?? data.Note;
  if (data["Error Message"]) {
    const text = clean(data["Error Message"]);
    throw new ProviderError("alphavantage", text.slice(0, 240), /apikey|api key/i.test(text) ? "AUTH_FAILED" : "BAD_REQUEST");
  }
  if (info) {
    const text = clean(info);
    if (/rate limit|requests per day|per second|sparingly|frequency/i.test(text)) {
      noteUpstreamRateLimit("alphavantage");
      throw new ProviderError("alphavantage", `Alpha Vantage rate limit: ${text.slice(0, 240)}`, "RATE_LIMITED");
    }
    if (/premium/i.test(text)) throw new ProviderError("alphavantage", `Not available on the free key: ${text.slice(0, 240)}`, "UPSTREAM");
    if (/api key|apikey|demo/i.test(text)) throw new ProviderError("alphavantage", `Authentication failed: ${text.slice(0, 240)}`, "AUTH_FAILED");
  }
}

function parseDate(v: unknown): number {
  const s = String(v ?? "");
  if (!s) return NaN;
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s.includes("T") || s.endsWith("Z") ? s : `${s.replace(" ", "T")}Z`);
}

/** FX_* responses: { "Time Series FX (Daily)": { "2026-11-30": { "1. open": … } } } */
export function parseAvTimeSeries(data: AvJson): Candle[] {
  const key = Object.keys(data).find((k) => k.startsWith("Time Series"));
  if (!key) return [];
  const series = data[key] as Record<string, Record<string, string>>;
  return Object.entries(series)
    .map(([date, row]) => ({
      t: parseDate(date),
      o: num(row["1. open"]),
      h: num(row["2. high"]),
      l: num(row["3. low"]),
      c: num(row["4. close"]),
      v: 0,
    }))
    .filter((c) => Number.isFinite(c.t) && Number.isFinite(c.c))
    .sort((a, b) => a.t - b.t);
}

/**
 * Single-value or OHLC "data" arrays (commodities, gold/silver history). Tolerant to field naming because the
 * documentation does not publish the JSON schema: looks for date|timestamp and value|price|close (+ OHLC).
 * Missing observations (".") are skipped, never interpolated.
 */
export function parseAvDataArray(data: AvJson): Candle[] {
  const arr = (Array.isArray(data.data) ? data.data : Object.values(data).find((v) => Array.isArray(v))) as
    | Array<Record<string, unknown>>
    | undefined;
  if (!arr) return [];
  return arr
    .map((row) => {
      const t = parseDate(row.date ?? row.timestamp ?? row.datetime);
      const close = num(row.close ?? row.value ?? row.price);
      const o = num(row.open, close);
      const h = num(row.high, Math.max(o, close));
      const l = num(row.low, Math.min(o, close));
      return { t, o, h, l, c: close, v: 0 };
    })
    .filter((c) => Number.isFinite(c.t) && Number.isFinite(c.c))
    .sort((a, b) => a.t - b.t);
}

function avInterval(timeframe: string): "daily" | "weekly" | "monthly" {
  return timeframe === "1W" ? "weekly" : timeframe === "1M" ? "monthly" : "daily";
}

export class AlphaVantageAdapter implements MarketDataAdapter {
  provider: ProviderId = "alphavantage";
  label = "Alpha Vantage";
  capabilities = {
    instruments: ["forex" as const, "commodity" as const],
    realtime: "none" as const,
    historical: ["1D", "1W", "1M"],
    depth: false,
    requiresCredentials: true,
  };

  isConfigured(): boolean {
    return isProviderReady("alphavantage");
  }

  missingConfig(): string[] {
    return missingCredentials("alphavantage");
  }

  private key(): string {
    const k = credential("alphavantage", "apiKey");
    if (!k) throw new ProviderError("alphavantage", "Alpha Vantage API key is not configured", "NOT_CONFIGURED");
    return k;
  }

  private async query(params: Record<string, string>): Promise<AvJson> {
    const key = this.key();
    reserveRequest("alphavantage");
    const qs = new URLSearchParams({ ...params, apikey: key });
    const data = await fetchJson<AvJson>(`${BASE}?${qs}`, this.provider, { retries: 0, timeoutMs: 15_000 });
    detectAvError(data, key);
    markProviderSuccess("alphavantage");
    return data;
  }

  /** Request plan for a provider symbol + timeframe (which endpoint, which native interval). */
  private plan(providerSymbol: string, timeframe: string): { params: Record<string, string>; native: string; parse: "ts" | "arr" } {
    const [kind, sym] = providerSymbol.split(":");
    if (kind === "FX") {
      const [from, to] = sym.split("/");
      const fn = timeframe === "1W" ? "FX_WEEKLY" : timeframe === "1M" ? "FX_MONTHLY" : "FX_DAILY";
      return {
        params: { function: fn, from_symbol: from, to_symbol: to, ...(fn === "FX_DAILY" ? { outputsize: "compact" } : {}) },
        native: timeframe === "1W" || timeframe === "1M" ? timeframe : "1D",
        parse: "ts",
      };
    }
    if (kind === "METAL") {
      return { params: { function: "GOLD_SILVER_HISTORY", symbol: sym, interval: avInterval(timeframe) }, native: timeframe, parse: "arr" };
    }
    if (kind === "SERIES") {
      if (DAILY_SERIES.has(sym)) return { params: { function: sym, interval: avInterval(timeframe) }, native: timeframe, parse: "arr" };
      if (timeframe !== "1M") {
        throw new ProviderError("alphavantage", `${sym} is only published monthly by Alpha Vantage (free).`, "BAD_REQUEST");
      }
      return { params: { function: sym, interval: "monthly" }, native: "1M", parse: "arr" };
    }
    throw new ProviderError("alphavantage", `Unknown Alpha Vantage symbol ${providerSymbol}`, "BAD_REQUEST");
  }

  async fetchCandles({
    providerSymbol,
    timeframe,
    limit,
  }: {
    providerSymbol: string;
    timeframe: string;
    limit: number;
    endTime?: number;
  }): Promise<{ candles: Candle[]; exchangeTs: number | null; fetchedAt?: number; fromCache?: boolean }> {
    if (!["1D", "1W", "1M"].includes(timeframe)) {
      throw new ProviderError("alphavantage", `Alpha Vantage free data is end-of-day only (1D/1W/1M), not ${timeframe}.`, "BAD_REQUEST");
    }
    const plan = this.plan(providerSymbol, timeframe);
    const ttl = timeframe === "1D" ? 6 * 3600_000 : 24 * 3600_000;
    const result = await cachedCandles("alphavantage", providerSymbol, plan.native, ttl, async () => {
      const data = await this.query(plan.params);
      const candles = plan.parse === "ts" ? parseAvTimeSeries(data) : parseAvDataArray(data);
      if (!candles.length) throw new ProviderError("alphavantage", "Alpha Vantage returned no observations", "UPSTREAM");
      return { candles, exchangeTs: candles[candles.length - 1].t };
    });
    const candles =
      plan.native === timeframe ? result.candles : aggregateCandles(result.candles, timeframeSeconds(timeframe), timeframeSeconds(plan.native));
    return { candles: candles.slice(-limit), exchangeTs: result.exchangeTs, fetchedAt: result.fetchedAt, fromCache: result.fromCache };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const [kind, sym] = providerSymbol.split(":");
    if (kind === "METAL") {
      // Spot endpoint gives a fresher figure than the daily history; cached 30 min to respect 25/day.
      const res = await cachedCandles("alphavantage", `SPOT:${sym}`, "spot", 30 * 60_000, async () => {
        const data = await this.query({ function: "GOLD_SILVER_SPOT", symbol: sym });
        const price = num(data.price ?? data.value ?? (data as Record<string, unknown>)["spot_price"]);
        if (!Number.isFinite(price)) throw new ProviderError("alphavantage", "Spot price missing in response", "UPSTREAM");
        const ts = parseDate(data.timestamp ?? data.date ?? data.last_updated);
        const t = Number.isFinite(ts) ? ts : Date.now();
        return { candles: [{ t, o: price, h: price, l: price, c: price, v: 0 }], exchangeTs: t };
      });
      const last = res.candles[res.candles.length - 1];
      return { price: last.c, bid: null, ask: null, changePct24h: null, high24h: null, low24h: null, volume24h: null, exchangeTs: last.t };
    }
    // Derive from the cached daily (or monthly) series to avoid spending a request per quote.
    const tf = kind === "SERIES" && !DAILY_SERIES.has(sym) ? "1M" : "1D";
    const cached = readCandleCache("alphavantage", providerSymbol, tf);
    const candles = cached?.candles ?? (await this.fetchCandles({ providerSymbol, timeframe: tf, limit: 400 })).candles;
    const last = candles[candles.length - 1];
    const prev = candles[candles.length - 2];
    if (!last) throw new ProviderError("alphavantage", "No observations available", "UPSTREAM");
    return {
      price: last.c,
      bid: null,
      ask: null,
      changePct24h: prev ? ((last.c - prev.c) / prev.c) * 100 : null,
      high24h: tf === "1D" ? last.h : null,
      low24h: tf === "1D" ? last.l : null,
      volume24h: null,
      exchangeTs: last.t,
    };
  }

  /** Connection test: one CURRENCY_EXCHANGE_RATE request (uses 1 of the 25 daily requests). */
  async testConnection(): Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }> {
    const data = await this.query({ function: "CURRENCY_EXCHANGE_RATE", from_currency: "EUR", to_currency: "USD" });
    const block = data["Realtime Currency Exchange Rate"] as Record<string, string> | undefined;
    const rate = block?.["5. Exchange Rate"];
    if (!rate) return { ok: false, message: "Reachable, but no EUR/USD exchange rate was returned (data unavailable)." };
    // Verified 2026-12-06: Alpha Vantage serves its free endpoints for ANY non-empty key, so a successful call proves
    // connectivity, not that the key is genuine. Say so instead of claiming the key was authenticated.
    return {
      ok: true,
      message: `Data received: EUR/USD = ${rate} (as of ${block?.["6. Last Refreshed"] ?? "?"} UTC). Alpha Vantage does not verify keys on free endpoints, so the key itself cannot be confirmed — make sure it was copied exactly. Free key: 25 requests/day.`,
      details: { keyVerified: false },
    };
  }
}

export const alphaVantage = new AlphaVantageAdapter();
