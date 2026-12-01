import { timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, Quote, QuotePayload } from "@/lib/market/types";

/**
 * DEMO data source. Deterministic synthetic series derived from the instrument id so that
 * reloads are stable within a bucket, but every response is explicitly marked `live: false`
 * and `status: "demo"`. This generator is NEVER used to fill gaps in a live feed.
 */

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function random(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE_PRICES: Record<string, number> = {
  "forex:EUR_USD": 1.0842,
  "forex:GBP_USD": 1.2712,
  "forex:USD_JPY": 151.42,
  "forex:USD_CHF": 0.8815,
  "forex:AUD_USD": 0.6584,
  "forex:NZD_USD": 0.6021,
  "forex:USD_CAD": 1.3612,
  "forex:EUR_GBP": 0.8526,
  "forex:EUR_JPY": 164.12,
  "forex:GBP_JPY": 192.45,
  "forex:EUR_AUD": 1.6462,
  "forex:GBP_AUD": 1.9312,
  "forex:AUD_JPY": 99.68,
  "forex:CAD_JPY": 111.22,
  "forex:USD_TRY": 32.14,
  "forex:USD_ZAR": 18.62,
  "forex:USD_MXN": 16.72,
  "forex:USD_SGD": 1.3421,
  "commodity:XAU_USD": 2338.4,
  "commodity:XAG_USD": 27.42,
  "commodity:XPT_USD": 1012.5,
  "commodity:XPD_USD": 1024.8,
  "commodity:XCU_USD": 4.512,
  "commodity:WTI_USD": 78.34,
  "commodity:Brent_USD": 82.61,
  "commodity:NG_USD": 2.184,
  "commodity:HO_USD": 2.412,
  "commodity:Wheat_USD": 596.2,
  "commodity:Corn_USD": 452.8,
  "commodity:Soybean_USD": 1184.5,
  "commodity:Coffee_USD": 224.6,
  "commodity:Sugar_USD": 19.42,
  "commodity:Cocoa_USD": 8421,
  "commodity:Cotton_USD": 81.32,
};

function basePriceFor(id: string, symbol: string): number {
  if (BASE_PRICES[id]) return BASE_PRICES[id];
  const h = hashString(id);
  if (symbol.includes("BTC")) return 20000 + (h % 40000);
  if (symbol.includes("ETH")) return 1200 + (h % 2000);
  if (symbol.includes("BNB")) return 200 + (h % 300);
  if (symbol.includes("SOL")) return 40 + (h % 120);
  if (symbol.includes("XRP")) return 0.4 + (h % 100) / 200;
  if (symbol.includes("DOGE")) return 0.05 + (h % 100) / 2000;
  if (symbol.includes("ADA")) return 0.3 + (h % 100) / 300;
  return 1 + (h % 1000) / 10;
}

export function demoCandles(instrumentId: string, symbol: string, timeframe: string, limit: number): Candle[] {
  const seconds = timeframeSeconds(timeframe);
  const stepMs = seconds * 1000;
  const nowBucket = Math.floor(Date.now() / stepMs) * stepMs;
  const seed = hashString(`${instrumentId}:${timeframe}`);
  const rnd = mulberry32(seed);
  const start = basePriceFor(instrumentId, symbol);
  // Volatility scales roughly with sqrt(timeframe).
  const volPct = 0.0016 * Math.sqrt(Math.max(1, seconds / 60));
  const out: Candle[] = [];
  let price = start * (1 - volPct * Math.sqrt(limit) * 0.35);
  let drift = 0;
  for (let i = 0; i < limit; i++) {
    if (i % 40 === 0) drift = (rnd() - 0.5) * volPct * 0.5;
    const open = price;
    const shock = (rnd() - 0.5) * 2 * volPct + drift;
    const close = Math.max(0.00001, open * (1 + shock));
    const wickUp = Math.abs(rnd() - 0.2) * volPct * open;
    const wickDown = Math.abs(rnd() - 0.2) * volPct * open;
    const high = Math.max(open, close) + wickUp;
    const low = Math.min(open, close) - wickDown;
    const volume = Math.round((0.4 + rnd()) * 1000 * Math.sqrt(seconds / 60));
    out.push({
      t: nowBucket - (limit - 1 - i) * stepMs,
      o: +open.toFixed(8),
      h: +high.toFixed(8),
      l: +Math.max(0.0000001, low).toFixed(8),
      c: +close.toFixed(8),
      v: volume,
    });
    price = close;
  }
  return out;
}

export class DemoAdapter implements MarketDataAdapter {
  provider: ProviderId = "demo";
  label = "Demo / simulated";
  capabilities = {
    instruments: ["forex" as const, "crypto" as const, "commodity" as const],
    realtime: "none" as const,
    historical: ["1s", "1m", "5m", "15m", "1h", "4h", "1D"],
    depth: false,
    requiresCredentials: false,
  };

  isConfigured(): boolean {
    return true;
  }

  missingConfig(): string[] {
    return [];
  }

  async fetchCandles({
    providerSymbol: _providerSymbol,
    timeframe: _timeframe,
    limit: _limit,
    endTime: _endTime,
  }: {
    providerSymbol: string;
    timeframe: string;
    limit: number;
    endTime?: number;
  }): Promise<{ candles: Candle[]; exchangeTs: number | null }> {
    throw new Error("DemoAdapter requires the canonical instrument id — use demoSeries().");
  }

  async fetchQuote(): Promise<QuotePayload> {
    throw new Error("DemoAdapter requires the canonical instrument id — use demoQuote().");
  }
}

export function demoSeries(instrument: Instrument, timeframe: string, limit = 500): Candle[] {
  return demoCandles(instrument.id, instrument.symbol, timeframe, limit);
}

export function demoQuote(instrument: Instrument): Quote {
  const candles = demoSeries(instrument, "1m", 120);
  const last = candles[candles.length - 1];
  const first = candles[0];
  const spread = last.c * 0.0002;
  return {
    instrumentId: instrument.id,
    provider: "demo",
    providerSymbol: instrument.sources[0]?.symbol ?? instrument.symbol,
    exchange: "DEMO",
    exchangeTs: last.t,
    receivedAt: Date.now(),
    status: "demo",
    live: false,
    note: "Simulated demo data — not a real market price.",
    price: last.c,
    bid: last.c - spread / 2,
    ask: last.c + spread / 2,
    changePct24h: ((last.c - first.c) / first.c) * 100,
    high24h: Math.max(...candles.map((c) => c.h)),
    low24h: Math.min(...candles.map((c) => c.l)),
    volume24h: candles.reduce((s, c) => s + c.v, 0),
  };
}

export const demo = new DemoAdapter();