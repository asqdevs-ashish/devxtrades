import { aggregateCandles, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { fetchJson, num } from "./http";

const BASE = "https://api.exchange.coinbase.com";

type Granularity = 60 | 300 | 900 | 3600 | 21600 | 86400;

/** Coinbase Exchange (formerly Coinbase Pro) public market data — no credentials required for market data. */
export class CoinbaseAdapter implements MarketDataAdapter {
  provider: ProviderId = "coinbase";
  label = "Coinbase Exchange";
  capabilities = {
    instruments: ["crypto" as const],
    realtime: "polled" as const,
    historical: ["1m", "5m", "15m", "1h", "6h", "1D"],
    depth: true,
    requiresCredentials: false,
  };

  isConfigured(): boolean {
    return process.env.COINBASE_ENABLED !== "false";
  }

  missingConfig(): string[] {
    return this.isConfigured() ? [] : ["COINBASE_ENABLED is set to false"];
  }

  private granularityFor(timeframe: string): { granularity: Granularity; native: boolean } {
    const map: Record<string, Granularity> = {
      "1m": 60,
      "5m": 300,
      "15m": 900,
      "1h": 3600,
      "6h": 21600,
      "1D": 86400,
    };
    const g = map[timeframe];
    if (g) return { granularity: g, native: true };
    // Fall back to the largest supported granularity below the request.
    const target = timeframeSeconds(timeframe);
    if (target < 300) return { granularity: 60, native: false };
    if (target < 900) return { granularity: 300, native: false };
    if (target < 3600) return { granularity: 900, native: false };
    if (target < 21600) return { granularity: 3600, native: false };
    if (target < 86400) return { granularity: 21600, native: false };
    return { granularity: 86400, native: false };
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
  }): Promise<{ candles: Candle[]; exchangeTs: number | null }> {
    const { granularity, native } = this.granularityFor(timeframe);
    const span = granularity * Math.min(300, limit);
    const end = new Date();
    const start = new Date(end.getTime() - span * 1000);
    const url = `${BASE}/products/${encodeURIComponent(providerSymbol)}/candles?granularity=${granularity}&start=${start.toISOString()}&end=${end.toISOString()}`;
    // Coinbase returns [time, low, high, open, close, volume] newest first.
    const raw = await fetchJson<Array<[number, number, number, number, number, number]>>(url, this.provider);
    const candles: Candle[] = raw
      .map((k) => ({ t: k[0] * 1000, l: k[1], h: k[2], o: k[3], c: k[4], v: k[5] }))
      .sort((a, b) => a.t - b.t);
    const adjusted = native
      ? candles
      : aggregateCandles(candles, timeframeSeconds(timeframe), granularity);
    return {
      candles: adjusted.slice(-limit),
      exchangeTs: candles.length ? candles[candles.length - 1].t : null,
    };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const [ticker, stats] = await Promise.all([
      fetchJson<{ price: string; bid: string; ask: string; time: string; volume: string }>(
        `${BASE}/products/${encodeURIComponent(providerSymbol)}/ticker`,
        this.provider,
      ),
      fetchJson<{ open: string; high: string; low: string; volume: string; last: string }>(
        `${BASE}/products/${encodeURIComponent(providerSymbol)}/stats`,
        this.provider,
      ).catch(() => null),
    ]);
    const price = num(ticker.price);
    const open = stats ? num(stats.open) : NaN;
    return {
      price,
      bid: num(ticker.bid),
      ask: num(ticker.ask),
      changePct24h: Number.isFinite(open) && open > 0 ? ((price - open) / open) * 100 : null,
      high24h: stats ? num(stats.high) : null,
      low24h: stats ? num(stats.low) : null,
      volume24h: stats ? num(stats.volume) : num(ticker.volume),
      exchangeTs: ticker.time ? Date.parse(ticker.time) : Date.now(),
    };
  }

  async fetchDepth(providerSymbol: string, limit = 20) {
    const data = await fetchJson<{ bids: [string, string][]; asks: [string, string][] }>(
      `${BASE}/products/${encodeURIComponent(providerSymbol)}/book?level=2`,
      this.provider,
    );
    return {
      bids: data.bids.slice(0, limit).map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      asks: data.asks.slice(0, limit).map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      exchangeTs: Date.now(),
    };
  }
}

export const coinbase = new CoinbaseAdapter();