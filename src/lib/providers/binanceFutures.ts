import { aggregateCandles, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { fetchJson, num } from "./http";

const FUT_BASE = "https://fapi.binance.com";

type FuturesKline = [number, string, string, string, string, string, number, ...unknown[]];
type FuturesTicker = {
  lastPrice: string;
  bidPrice: string;
  askPrice: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  priceChangePercent: string;
  closeTime: number;
  lastFundingRate?: string;
  openInterest?: string;
};

const NATIVE = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1D", "1W", "1M"]);

/** Binance USDⓈ-M perpetual futures. Separate instrument identity from spot. */
export class BinanceFuturesAdapter implements MarketDataAdapter {
  provider: ProviderId = "binance-futures";
  label = "Binance USDⓈ-M Futures";
  capabilities = {
    instruments: ["crypto" as const],
    realtime: "websocket" as const,
    historical: [...NATIVE],
    depth: true,
    requiresCredentials: false,
  };

  isConfigured(): boolean {
    return process.env.BINANCE_FUTURES_ENABLED !== "false";
  }

  missingConfig(): string[] {
    return this.isConfigured() ? [] : ["BINANCE_FUTURES_ENABLED is set to false"];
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
    const native = NATIVE.has(timeframe);
    const base = native ? timeframe : "1h";
    const params = new URLSearchParams({
      symbol: providerSymbol,
      interval: base,
      limit: String(Math.min(1000, native ? limit : limit * Math.ceil(timeframeSeconds(timeframe) / timeframeSeconds(base)))),
    });
    if (endTime) params.set("endTime", String(Math.floor(endTime)));
    const raw = await fetchJson<FuturesKline[]>(`${FUT_BASE}/fapi/v1/klines?${params}`, this.provider);
    const candles = raw.map((k) => ({
      t: num(k[0]),
      o: num(k[1]),
      h: num(k[2]),
      l: num(k[3]),
      c: num(k[4]),
      v: num(k[5]),
    }));
    const exchangeTs = candles.length ? num(raw[raw.length - 1][6]) : null;
    const adjusted = native
      ? candles
      : aggregateCandles(candles, timeframeSeconds(timeframe), timeframeSeconds(base));
    return { candles: adjusted.slice(-limit), exchangeTs };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const [ticker, premium] = await Promise.all([
      fetchJson<FuturesTicker>(
        `${FUT_BASE}/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(providerSymbol)}`,
        this.provider,
      ),
      fetchJson<{ lastFundingRate: string; nextFundingTime: number; markPrice: string }>(
        `${FUT_BASE}/fapi/v1/premiumIndex?symbol=${encodeURIComponent(providerSymbol)}`,
        this.provider,
      ).catch(() => null),
    ]);
    const openInterest = await fetchJson<{ openInterest: string }>(
      `${FUT_BASE}/fapi/v1/openInterest?symbol=${encodeURIComponent(providerSymbol)}`,
      this.provider,
    ).catch(() => null);
    return {
      price: num(ticker.lastPrice),
      bid: num(ticker.bidPrice),
      ask: num(ticker.askPrice),
      changePct24h: num(ticker.priceChangePercent),
      high24h: num(ticker.highPrice),
      low24h: num(ticker.lowPrice),
      volume24h: num(ticker.volume),
      exchangeTs: num(ticker.closeTime),
      fundingRate: premium ? num(premium.lastFundingRate) : null,
      nextFundingTime: premium ? num(premium.nextFundingTime) : null,
      openInterest: openInterest ? num(openInterest.openInterest) : null,
    };
  }

  async fetchDepth(providerSymbol: string, limit = 20) {
    const data = await fetchJson<{ bids: [string, string][]; asks: [string, string][] }>(
      `${FUT_BASE}/fapi/v1/depth?symbol=${encodeURIComponent(providerSymbol)}&limit=${limit}`,
      this.provider,
    );
    return {
      bids: data.bids.map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      asks: data.asks.map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      exchangeTs: Date.now(),
    };
  }
}

export const binanceFutures = new BinanceFuturesAdapter();