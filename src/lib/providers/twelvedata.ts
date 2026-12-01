import { aggregateCandles, planTimeframe, twelveDataInterval, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { credential, isProviderReady, markProviderSuccess, missingCredentials } from "@/server/credentials";
import { reserveRequest } from "@/server/usage";
import { fetchJson, num } from "./http";

const BASE = "https://api.twelvedata.com";

type TimeSeriesResponse = {
  status?: string;
  meta?: { exchange_timezone?: string };
  code?: number;
  message?: string;
  values?: Array<{ datetime: string; open: string; high: string; low: string; close: string; volume?: string }>;
};

type QuoteResponse = {
  code?: number;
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
    return credential("twelvedata", "apiKey");
  }

  isConfigured(): boolean {
    return isProviderReady("twelvedata");
  }

  missingConfig(): string[] {
    return missingCredentials("twelvedata");
  }

  /** Connection test: /api_usage costs 0 credits per the docs, then one EUR/USD price (1 credit). */
  async testConnection(): Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }> {
    const key = this.requireKey();
    const usage = await fetchJson<{ status?: string; message?: string; current_usage?: number; plan_limit?: number; plan_category?: string }>(
      `${BASE}/api_usage?apikey=${encodeURIComponent(key)}`,
      this.provider,
      { retries: 0 },
    );
    if (usage.status === "error") return { ok: false, message: usage.message ?? "Twelve Data rejected the key" };
    reserveRequest("twelvedata");
    const price = await fetchJson<{ price?: string; status?: string; message?: string }>(
      `${BASE}/price?symbol=EUR/USD&apikey=${encodeURIComponent(key)}`,
      this.provider,
      { retries: 0 },
    );
    if (price.status === "error" || !price.price) return { ok: false, message: price.message ?? "No EUR/USD price returned" };
    markProviderSuccess("twelvedata");
    return {
      ok: true,
      message: `Key valid (${usage.plan_category ?? "plan"}). EUR/USD = ${price.price}. Credits used this minute: ${usage.current_usage ?? "?"}/${usage.plan_limit ?? "?"}.`,
      details: { plan: usage.plan_category, planLimit: usage.plan_limit },
    };
  }

  private check<T extends { status?: string; code?: number; message?: string }>(data: T, what: string): T {
    if (data.status === "error") {
      const code = data.code === 429 ? "RATE_LIMITED" : data.code === 401 ? "NOT_CONFIGURED" : "UPSTREAM";
      const msg =
        data.code === 403 || /upgrade|plan|available starting/i.test(data.message ?? "")
          ? `Not available on the free Basic plan: ${data.message ?? what}`
          : data.message ?? `Twelve Data ${what} failed`;
      throw new ProviderError("twelvedata", msg, code);
    }
    return data;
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
    const plan = planTimeframe("twelvedata", timeframe);
    if (!plan) throw new ProviderError("twelvedata", `Timeframe ${timeframe} is not available from Twelve Data`, "BAD_REQUEST");
    const perBase = plan.native ? 1 : Math.ceil(timeframeSeconds(timeframe) / timeframeSeconds(plan.base));
    const params = new URLSearchParams({
      symbol: providerSymbol,
      interval: twelveDataInterval(plan.base),
      outputsize: String(Math.min(5000, Math.max(10, limit * perBase))),
      timezone: "UTC",
      order: "ASC",
      apikey: key,
    });
    reserveRequest("twelvedata");
    const data = this.check(
      await fetchJson<TimeSeriesResponse>(`${BASE}/time_series?${params}`, this.provider, { retries: 0 }),
      "time_series",
    );
    markProviderSuccess("twelvedata");
    if (!data.values) {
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
    const out = plan.native ? candles : aggregateCandles(candles, timeframeSeconds(timeframe), timeframeSeconds(plan.base));
    return { candles: out.slice(-limit), exchangeTs: candles.length ? candles[candles.length - 1].t : null };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const key = this.requireKey();
    reserveRequest("twelvedata");
    const data = await fetchJson<QuoteResponse>(
      `${BASE}/quote?symbol=${encodeURIComponent(providerSymbol)}&apikey=${key}`,
      this.provider,
      { retries: 0 },
    );
    this.check(data, "quote");
    if (data.close === undefined) throw new ProviderError("twelvedata", "Twelve Data quote returned no price", "UPSTREAM");
    markProviderSuccess("twelvedata");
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
    reserveRequest("twelvedata");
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