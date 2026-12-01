import {
  aggregateCandles,
  binanceInterval,
  timeframeSeconds,
} from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { fetchJson, num } from "./http";

const SPOT_BASE = "https://api.binance.com";

type BinanceKline = [number, string, string, string, string, string, number, ...unknown[]];

type Ticker24h = {
  lastPrice: string;
  bidPrice: string;
  askPrice: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  priceChangePercent: string;
  closeTime: number;
};

type BookTicker = { bidPrice: string; askPrice: string };

type Depth = { bids: [string, string][]; asks: [string, string][]; lastUpdateId: number };

/** Native Binance spot intervals. Anything else is aggregated from the closest supported base. */
const NATIVE = new Set([
  "1s",
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "45m",
  "1h",
  "2h",
  "3h",
  "4h",
  "6h",
  "8h",
  "12h",
  "1D",
  "1W",
  "1M",
]);

export class BinanceAdapter implements MarketDataAdapter {
  provider: ProviderId = "binance";
  label = "Binance Spot";
  capabilities = {
    instruments: ["crypto" as const],
    realtime: "websocket" as const,
    historical: [...NATIVE],
    depth: true,
    requiresCredentials: false,
  };

  isConfigured(): boolean {
    return process.env.BINANCE_ENABLED !== "false";
  }

  missingConfig(): string[] {
    return this.isConfigured() ? [] : ["BINANCE_ENABLED is set to false"];
  }

  async fetchCandles({
    providerSymbol,
    timeframe,
    limit,
    endTime,
  }: {
    providerSymbol: string;
    timeframe: string;
    limit: number;
    endTime?: number;
  }): Promise<{ candles: Candle[]; exchangeTs: number | null }> {
    const wants = timeframe;
    const native = NATIVE.has(wants);
    // For unsupported intervals fetch a finer native base and aggregate.
    const base = native ? wants : wants === "5s" || wants === "15s" || wants === "30s" ? "1m" : "1h";
    const fetchLimit = Math.min(1000, native ? limit : Math.min(1000, limit * Math.max(2, Math.ceil(timeframeSeconds(wants) / timeframeSeconds(base)))));
    const params = new URLSearchParams({
      symbol: providerSymbol,
      interval: binanceInterval(base),
      limit: String(fetchLimit),
    });
    if (endTime) params.set("endTime", String(Math.floor(endTime)));
    const raw = await fetchJson<BinanceKline[]>(`${SPOT_BASE}/api/v3/klines?${params}`, this.provider);
    const candles: Candle[] = raw.map((k) => ({
      t: num(k[0]),
      o: num(k[1]),
      h: num(k[2]),
      l: num(k[3]),
      c: num(k[4]),
      v: num(k[5]),
    }));
    const exchangeTs = candles.length ? num(raw[raw.length - 1][6]) : null;
    const adjusted =
      base === wants ? candles : aggregateCandles(candles, timeframeSeconds(wants), timeframeSeconds(base));
    return { candles: adjusted.slice(-limit), exchangeTs };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const data = await fetchJson<Ticker24h>(
      `${SPOT_BASE}/api/v3/ticker/24hr?symbol=${encodeURIComponent(providerSymbol)}`,
      this.provider,
    );
    return {
      price: num(data.lastPrice),
      bid: num(data.bidPrice),
      ask: num(data.askPrice),
      changePct24h: num(data.priceChangePercent),
      high24h: num(data.highPrice),
      low24h: num(data.lowPrice),
      volume24h: num(data.volume),
      exchangeTs: num(data.closeTime),
    };
  }

  async fetchDepth(providerSymbol: string, limit = 20) {
    const data = await fetchJson<Depth>(
      `${SPOT_BASE}/api/v3/depth?symbol=${encodeURIComponent(providerSymbol)}&limit=${limit}`,
      this.provider,
    );
    return {
      bids: data.bids.map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      asks: data.asks.map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      exchangeTs: Date.now(),
    };
  }

  async fetchBookTicker(providerSymbol: string): Promise<BookTicker> {
    return fetchJson<BookTicker>(
      `${SPOT_BASE}/api/v3/ticker/bookTicker?symbol=${encodeURIComponent(providerSymbol)}`,
      this.provider,
    );
  }
}

export const binance = new BinanceAdapter();