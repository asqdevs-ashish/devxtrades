import { twelveDataInterval, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { fetchJson, num } from "./http";

const BASE = "https://api.twelvedata.com";

type TimeSeriesResponse = {
  status?: string;
  code?: number;
  message?: string;
  values?: Array<{ datetime: string; open: string; high: string; low: string; close: string; volume?: string }>;
};

type QuoteResponse = {
  status?: string;
  message?: string;
  symbol?: string;
  close?: string;
  change?: string;
  percent_change?: string;
  high?: string;
  low?: string;
  volume?: string;
  timestamp?: number;
};

/**
 * Twelve Data adapter. Requires an API key (free tier available with limits).
 * Real-time/redistribution rights depend on the subscribed plan — verify before public display.
 */
export class TwelveDataAdapter implements MarketDataAdapter {
  provider: ProviderId = "twelvedata";
  label = "Twelve Data";
  capabilities = {
    instruments: ["forex" as const, "commodity" as const],
    realtime: "polled" as const,
    historical: ["1m", "5m", "15m", "30m", "45m", "1h", "2h", "4h", "1D", "1W", "1M"],
    depth: false,
    requiresCredentials: true,
  };

  private key(): string | undefined {
    return process.env.TWELVEDATA_API_KEY?.trim() || undefined;
  }

  isConfigured(): boolean {
    return process.env.TWELVEDATA_ENABLED === "true" && Boolean(this.key());
  }

  missingConfig(): string[] {
    const missing: string[] = [];
    if (process.env.TWELVEDATA_ENABLED !== "true") missing.push("TWELVEDATA_ENABLED=true");
    if (!this.key()) missing.push("TWELVEDATA_API_KEY");
    return missing;
  }

  private requireKey(): string {
    const key = this.key();
    if (!key) throw new ProviderError("twelvedata", "Twelve Data API key is not configured", "NOT_CONFIGURED");
    return key;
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
    const key = this.requireKey();
    const params = new URLSearchParams({
      symbol: providerSymbol,
      interval: twelveDataInterval(timeframe),
      outputsize: String(Math.min(5000, Math.max(10, limit))),
      timezone: "UTC",
      order: "ASC",
      apikey: key,
    });
    const data = await fetchJson<TimeSeriesResponse>(`${BASE}/time_series?${params}`, this.provider, {
      retries: 0,
    });
    if (data.status === "error" || !data.values) {
      throw new ProviderError("twelvedata", data.message ?? "Twelve Data time_series failed", "UPSTREAM");
    }
    const candles: Candle[] = data.values
      .map((v) => ({
        t: Date.parse(v.datetime.includes(" ") || v.datetime.includes("T") ? `${v.datetime}Z` : `${v.datetime}T00:00:00Z`),
        o: num(v.open),
        h: num(v.high),
        l: num(v.low),
        c: num(v.close),
        v: num(v.volume ?? 0, 0),
      }))
      .filter((c) => Number.isFinite(c.c))
      .sort((a, b) => a.t - b.t);
    return { candles, exchangeTs: candles.length ? candles[candles.length - 1].t : null };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const key = this.requireKey();
    const data = await fetchJson<QuoteResponse>(
      `${BASE}/quote?symbol=${encodeURIComponent(providerSymbol)}&apikey=${key}`,
      this.provider,
      { retries: 0 },
    );
    if (data.status === "error" || data.close === undefined) {
      throw new ProviderError("twelvedata", data.message ?? "Twelve Data quote failed", "UPSTREAM");
    }
    return {
      price: num(data.close),
      bid: null,
      ask: null,
      changePct24h: data.percent_change !== undefined ? num(data.percent_change) : null,
      high24h: data.high !== undefined ? num(data.high) : null,
      low24h: data.low !== undefined ? num(data.low) : null,
      volume24h: data.volume !== undefined ? num(data.volume) : null,
      exchangeTs: data.timestamp ? data.timestamp * 1000 : Date.now(),
    };
  }

  /** Economic calendar (plan-dependent). Returns [] when the plan does not expose it. */
  async fetchEconomicCalendar(from: string, to: string): Promise<
    Array<{
      date: string;
      country: string;
      event: string;
      importance: string;
      actual: string;
      forecast: string;
      previous: string;
    }>
  > {
    const key = this.requireKey();
    const params = new URLSearchParams({ apikey: key, start_date: from, end_date: to });
    const data = await fetchJson<{ status?: string; values?: Array<Record<string, string>> }>(
      `${BASE}/economic_calendar?${params}`,
      this.provider,
      { retries: 0 },
    );
    if (data.status === "error" || !data.values) return [];
    return data.values.map((v) => ({
      date: v.date ?? "",
      country: v.country ?? "",
      event: v.event ?? "",
      importance: v.importance ?? "low",
      actual: v.actual ?? "",
      forecast: v.forecast ?? "",
      previous: v.previous ?? "",
    }));
  }
}

export const twelveData = new TwelveDataAdapter();
export { timeframeSeconds };