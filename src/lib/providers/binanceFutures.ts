import { aggregateCandles, binanceInterval, planTimeframe, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { isProviderReady, missingCredentials, markProviderSuccess } from "@/server/credentials";
import { fetchJson, num } from "./http";

type FuturesKline = [number, string, string, string, string, string, number, string, ...unknown[]];
type Ticker24h = {
  lastPrice: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  baseVolume?: string;
  priceChangePercent: string;
  closeTime: number;
};
type BookTicker = { bidPrice: string; askPrice: string; time?: number };
type Premium = { lastFundingRate: string; nextFundingTime: number; markPrice: string };

const first = <T,>(v: T | T[]): T => (Array.isArray(v) ? v[0] : v);

/**
 * Binance perpetual futures (public market data, no key).
 * - USDⓈ-M: fapi.binance.com, volume in base asset.
 * - COIN-M: dapi.binance.com, kline volume is in CONTRACTS (BTCUSD_PERP = 100 USD/contract, others 10 USD);
 *   we expose base-asset volume (kline field 7) so volume is comparable, and say so in the instrument note.
 * Separate instrument identity from spot; histories are never merged.
 */
export class BinanceFuturesAdapter implements MarketDataAdapter {
  label: string;
  capabilities = {
    instruments: ["crypto" as const],
    realtime: "websocket" as const,
    historical: [] as string[],
    depth: true,
    requiresCredentials: false,
  };

  constructor(
    public provider: ProviderId,
    private base: string,
    private prefix: "fapi" | "dapi",
  ) {
    this.label = prefix === "fapi" ? "Binance USDⓈ-M Futures" : "Binance COIN-M Futures";
  }

  isConfigured(): boolean {
    return isProviderReady(this.provider as "binance-futures" | "binance-coinm");
  }

  missingConfig(): string[] {
    return missingCredentials(this.provider as "binance-futures" | "binance-coinm");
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
    const plan = planTimeframe(this.provider, timeframe);
    if (!plan) throw new ProviderError(this.provider, `Timeframe ${timeframe} is not available from ${this.label}`, "BAD_REQUEST");
    const perBase = plan.native ? 1 : Math.ceil(timeframeSeconds(timeframe) / timeframeSeconds(plan.base));
    const params = new URLSearchParams({
      symbol: providerSymbol,
      interval: binanceInterval(plan.base),
      limit: String(Math.min(1000, limit * perBase)),
    });
    if (endTime) params.set("endTime", String(Math.floor(endTime)));
    const raw = await fetchJson<FuturesKline[]>(`${this.base}/${this.prefix}/v1/klines?${params}`, this.provider);
    const candles = raw.map((k) => ({
      t: num(k[0]),
      o: num(k[1]),
      h: num(k[2]),
      l: num(k[3]),
      c: num(k[4]),
      v: this.prefix === "dapi" ? num(k[7]) : num(k[5]),
    }));
    const exchangeTs = candles.length ? Math.min(num(raw[raw.length - 1][6]), Date.now()) : null;
    const adjusted = plan.native
      ? candles
      : aggregateCandles(candles, timeframeSeconds(timeframe), timeframeSeconds(plan.base));
    markProviderSuccess(this.provider);
    return { candles: adjusted.slice(-limit), exchangeTs };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const sym = encodeURIComponent(providerSymbol);
    const [ticker, book, premium, oi] = await Promise.all([
      fetchJson<Ticker24h | Ticker24h[]>(`${this.base}/${this.prefix}/v1/ticker/24hr?symbol=${sym}`, this.provider),
      fetchJson<BookTicker | BookTicker[]>(`${this.base}/${this.prefix}/v1/ticker/bookTicker?symbol=${sym}`, this.provider).catch(
        () => null,
      ),
      fetchJson<Premium | Premium[]>(`${this.base}/${this.prefix}/v1/premiumIndex?symbol=${sym}`, this.provider).catch(() => null),
      fetchJson<{ openInterest: string }>(`${this.base}/${this.prefix}/v1/openInterest?symbol=${sym}`, this.provider).catch(
        () => null,
      ),
    ]);
    const t = first(ticker);
    const b = book ? first(book) : null;
    const p = premium ? first(premium) : null;
    markProviderSuccess(this.provider);
    return {
      price: num(t.lastPrice),
      bid: b ? num(b.bidPrice) : null,
      ask: b ? num(b.askPrice) : null,
      changePct24h: num(t.priceChangePercent),
      high24h: num(t.highPrice),
      low24h: num(t.lowPrice),
      volume24h: this.prefix === "dapi" ? num(t.baseVolume) : num(t.volume),
      exchangeTs: Math.min(num(t.closeTime), Date.now()),
      fundingRate: p ? num(p.lastFundingRate) : null,
      nextFundingTime: p ? num(p.nextFundingTime) : null,
      openInterest: oi ? num(oi.openInterest) : null,
    };
  }

  async fetchDepth(providerSymbol: string, limit = 20) {
    const allowed = [5, 10, 20, 50, 100, 500, 1000];
    const lim = allowed.find((n) => n >= limit) ?? 20;
    const data = await fetchJson<{ bids: [string, string][]; asks: [string, string][]; E?: number }>(
      `${this.base}/${this.prefix}/v1/depth?symbol=${encodeURIComponent(providerSymbol)}&limit=${lim}`,
      this.provider,
    );
    return {
      bids: data.bids.slice(0, limit).map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      asks: data.asks.slice(0, limit).map(([price, qty]) => ({ price: num(price), qty: num(qty) })),
      exchangeTs: data.E ?? Date.now(),
    };
  }
}

export const binanceFutures = new BinanceFuturesAdapter("binance-futures", "https://fapi.binance.com", "fapi");
export const binanceCoinm = new BinanceFuturesAdapter("binance-coinm", "https://dapi.binance.com", "dapi");
