import { oandaGranularity } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { fetchJson, num } from "./http";

type OandaCandles = {
  candles: Array<{
    time: string;
    complete: boolean;
    volume: number;
    mid: { o: string; h: string; l: string; c: string };
  }>;
};

type OandaPricing = {
  prices: Array<{
    instrument: string;
    time: string;
    bids: Array<{ price: string }>;
    asks: Array<{ price: string }>;
    closeoutBid: string;
    closeoutAsk: string;
    tradeable: boolean;
  }>;
};

type OandaOrderBook = {
  orderBook: {
    time: string;
    bids: Array<{ price: string; longCountPercent: number }>;
    asks: Array<{ price: string; longCountPercent: number }>;
  };
};

/**
 * OANDA v20 adapter (practice or live host). Requires an API token and account id.
 * OANDA prices are broker quotes — not an interbank/consolidated tape. Display rights are
 * governed by your OANDA agreement; do not assume public redistribution is allowed.
 */
export class OandaAdapter implements MarketDataAdapter {
  provider: ProviderId = "oanda";
  label = "OANDA v20";
  capabilities = {
    instruments: ["forex" as const, "commodity" as const],
    realtime: "polled" as const,
    historical: ["5s", "15s", "30s", "1m", "5m", "15m", "30m", "1h", "2h", "3h", "4h", "6h", "12h", "1D", "1W", "1M"],
    depth: true,
    requiresCredentials: true,
  };

  private token(): string | undefined {
    return process.env.OANDA_API_KEY?.trim() || undefined;
  }

  private accountId(): string | undefined {
    return process.env.OANDA_ACCOUNT_ID?.trim() || undefined;
  }

  private host(): string {
    return process.env.OANDA_ENV === "live" ? "https://api-fxtrade.oanda.com" : "https://api-fxpractice.oanda.com";
  }

  isConfigured(): boolean {
    return process.env.OANDA_ENABLED === "true" && Boolean(this.token()) && Boolean(this.accountId());
  }

  missingConfig(): string[] {
    const missing: string[] = [];
    if (process.env.OANDA_ENABLED !== "true") missing.push("OANDA_ENABLED=true");
    if (!this.token()) missing.push("OANDA_API_KEY");
    if (!this.accountId()) missing.push("OANDA_ACCOUNT_ID");
    return missing;
  }

  private headers(): Record<string, string> {
    const token = this.token();
    if (!token) throw new ProviderError("oanda", "OANDA API key is not configured", "NOT_CONFIGURED");
    return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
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
    const params = new URLSearchParams({
      granularity: oandaGranularity(timeframe),
      count: String(Math.min(5000, Math.max(10, limit))),
      price: "M",
    });
    const data = await fetchJson<OandaCandles>(
      `${this.host()}/v3/instruments/${encodeURIComponent(providerSymbol)}/candles?${params}`,
      this.provider,
      { headers: this.headers(), retries: 0 },
    );
    const candles: Candle[] = (data.candles ?? [])
      .map((c) => ({
        t: Date.parse(c.time),
        o: num(c.mid.o),
        h: num(c.mid.h),
        l: num(c.mid.l),
        c: num(c.mid.c),
        v: c.volume,
      }))
      .sort((a, b) => a.t - b.t);
    return { candles, exchangeTs: candles.length ? candles[candles.length - 1].t : null };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const accountId = this.accountId();
    if (!accountId) throw new ProviderError("oanda", "OANDA account id is not configured", "NOT_CONFIGURED");
    const data = await fetchJson<OandaPricing>(
      `${this.host()}/v3/accounts/${encodeURIComponent(accountId)}/pricing?instruments=${encodeURIComponent(providerSymbol)}`,
      this.provider,
      { headers: this.headers(), retries: 0 },
    );
    const p = data.prices?.[0];
    if (!p) throw new ProviderError("oanda", "OANDA returned no price", "UPSTREAM");
    const bid = num(p.bids[0]?.price ?? p.closeoutBid);
    const ask = num(p.asks[0]?.price ?? p.closeoutAsk);
    const mid = (bid + ask) / 2;
    return {
      price: mid,
      bid,
      ask,
      changePct24h: null,
      high24h: null,
      low24h: null,
      volume24h: null,
      exchangeTs: Date.parse(p.time),
    };
  }

  async fetchDepth(providerSymbol: string, limit = 20) {
    const data = await fetchJson<OandaOrderBook>(
      `${this.host()}/v3/instruments/${encodeURIComponent(providerSymbol)}/orderBook`,
      this.provider,
      { headers: this.headers(), retries: 0 },
    );
    return {
      bids: data.orderBook.bids.slice(-limit).map((b) => ({ price: num(b.price), qty: b.longCountPercent })),
      asks: data.orderBook.asks.slice(0, limit).map((a) => ({ price: num(a.price), qty: a.longCountPercent })),
      exchangeTs: Date.parse(data.orderBook.time),
    };
  }
}

export const oanda = new OandaAdapter();