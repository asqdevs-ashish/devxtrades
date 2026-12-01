import { aggregateCandles, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { fetchJson, num } from "./http";

const BASE = "https://api.kraken.com/0/public";

type KrakenOHLC = {
  error: string[];
  result: Record<string, Array<[number, string, string, string, string, string, string, number]>> & {
    last?: number;
  };
};

type KrakenTicker = {
  result: Record<
    string,
    {
      c: [string, string];
      b: [string, string];
      a: [string, string];
      h: [string, string];
      l: [string, string];
      o: string;
      v: [string, string];
    }
  >;
};

/** Kraken public market data. Interval values are in minutes. */
export class KrakenAdapter implements MarketDataAdapter {
  provider: ProviderId = "kraken";
  label = "Kraken";
  capabilities = {
    instruments: ["crypto" as const],
    realtime: "polled" as const,
    historical: ["1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"],
    depth: true,
    requiresCredentials: false,
  };

  isConfigured(): boolean {
    return process.env.KRAKEN_ENABLED !== "false";
  }

  missingConfig(): string[] {
    return this.isConfigured() ? [] : ["KRAKEN_ENABLED is set to false"];
  }

  private intervalFor(timeframe: string): { interval: number; native: boolean } {
    const map: Record<string, number> = {
      "1m": 1,
      "5m": 5,
      "15m": 15,
      "30m": 30,
      "1h": 60,
      "4h": 240,
      "1D": 1440,
      "1W": 10080,
    };
    if (map[timeframe]) return { interval: map[timeframe], native: true };
    const target = timeframeSeconds(timeframe) / 60;
    if (target <= 1) return { interval: 1, native: false };
    if (target <= 5) return { interval: 1, native: false };
    if (target <= 15) return { interval: 5, native: false };
    if (target <= 60) return { interval: 15, native: false };
    if (target <= 240) return { interval: 60, native: false };
    if (target <= 1440) return { interval: 240, native: false };
    return { interval: 1440, native: false };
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
    const { interval, native } = this.intervalFor(timeframe);
    const data = await fetchJson<KrakenOHLC>(
      `${BASE}/OHLC?pair=${encodeURIComponent(providerSymbol)}&interval=${interval}`,
      this.provider,
    );
    if (data.error && data.error.length) {
      throw new Error(`Kraken: ${data.error.join(", ")}`);
    }
    const key = Object.keys(data.result).find((k) => k !== "last");
    if (!key) return { candles: [], exchangeTs: null };
    const rows = data.result[key];
    const candles: Candle[] = rows.map((r) => ({
      t: r[0] * 1000,
      o: num(r[1]),
      h: num(r[2]),
      l: num(r[3]),
      c: num(r[4]),
      v: num(r[6]),
    }));
    const adjusted = native
      ? candles
      : aggregateCandles(candles, timeframeSeconds(timeframe), interval * 60);
    return {
      candles: adjusted.slice(-limit),
      exchangeTs: candles.length ? candles[candles.length - 1].t : null,
    };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const data = await fetchJson<KrakenTicker>(
      `${BASE}/Ticker?pair=${encodeURIComponent(providerSymbol)}`,
      this.provider,
    );
    const key = Object.keys(data.result)[0];
    const t = data.result[key];
    if (!t) throw new Error("Kraken returned no ticker");
    const price = num(t.c[0]);
    const open = num(t.o);
    return {
      price,
      bid: num(t.b[0]),
      ask: num(t.a[0]),
      changePct24h: open > 0 ? ((price - open) / open) * 100 : null,
      high24h: num(t.h[1]),
      low24h: num(t.l[1]),
      volume24h: num(t.v[1]),
      exchangeTs: Date.now(),
    };
  }

  async fetchDepth(providerSymbol: string, limit = 20) {
    const data = await fetchJson<{
      result: Record<string, { bids: [string, string, number][]; asks: [string, string, number][] }>;
    }>(`${BASE}/Depth?pair=${encodeURIComponent(providerSymbol)}&count=${limit}`, this.provider);
    const key = Object.keys(data.result)[0];
    const book = data.result[key];
    return {
      bids: book.bids.map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      asks: book.asks.map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      exchangeTs: Date.now(),
    };
  }
}

export const kraken = new KrakenAdapter();