import { aggregateCandles, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { isProviderReady, markProviderSuccess, missingCredentials } from "@/server/credentials";
import { cachedCandles } from "@/server/candleCache";
import { fetchJson, num } from "./http";

const BASE = "https://api.frankfurter.dev/v1";

/** Currencies published in the ECB reference-rate set served by Frankfurter (GET /v1/currencies, 2026-12-01). */
export const FRANKFURTER_CURRENCIES = new Set([
  "AUD", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY",
  "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR",
]);

type TimeSeries = { base: string; start_date: string; end_date: string; rates: Record<string, Record<string, number>> };

/**
 * Frankfurter — keyless JSON API over the European Central Bank's daily euro reference rates.
 * One fixing per TARGET business day (~16:00 CET). Each bar is a single value (o=h=l=c), there is no
 * bid/ask, intraday data or volume. Always labelled HISTORICAL.
 */
export class FrankfurterAdapter implements MarketDataAdapter {
  provider: ProviderId = "frankfurter";
  label = "Frankfurter (ECB)";
  capabilities = {
    instruments: ["forex" as const],
    realtime: "none" as const,
    historical: ["1D", "1W", "1M"],
    depth: false,
    requiresCredentials: false,
  };

  isConfigured(): boolean {
    return isProviderReady("frankfurter");
  }

  missingConfig(): string[] {
    return missingCredentials("frankfurter");
  }

  private pair(providerSymbol: string): [string, string] {
    const [base, quote] = providerSymbol.split("/");
    if (!FRANKFURTER_CURRENCIES.has(base) || !FRANKFURTER_CURRENCIES.has(quote)) {
      throw new ProviderError("frankfurter", `${providerSymbol} is not in the ECB reference-rate set`, "BAD_REQUEST");
    }
    return [base, quote];
  }

  private async daily(providerSymbol: string, days: number): Promise<{ candles: Candle[]; exchangeTs: number | null }> {
    const [base, quote] = this.pair(providerSymbol);
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const data = await fetchJson<TimeSeries>(
      `${BASE}/${iso(start)}..${iso(end)}?base=${base}&symbols=${quote}`,
      this.provider,
      { timeoutMs: 12_000 },
    );
    const candles: Candle[] = Object.entries(data.rates ?? {})
      .map(([date, rates]) => {
        const v = num(rates[quote]);
        return { t: Date.parse(`${date}T00:00:00Z`), o: v, h: v, l: v, c: v, v: 0 };
      })
      .filter((c) => Number.isFinite(c.c))
      .sort((a, b) => a.t - b.t);
    markProviderSuccess("frankfurter");
    return { candles, exchangeTs: candles.length ? candles[candles.length - 1].t : null };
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
      throw new ProviderError("frankfurter", `ECB reference rates are daily only — ${timeframe} is not available.`, "BAD_REQUEST");
    }
    // ~2 years of business days covers 500 daily bars and gives enough weekly/monthly history.
    const result = await cachedCandles("frankfurter", providerSymbol, "1D", 60 * 60_000, () => this.daily(providerSymbol, 730));
    const out = timeframe === "1D" ? result.candles : aggregateCandles(result.candles, timeframeSeconds(timeframe), 86_400);
    return { candles: out.slice(-limit), exchangeTs: result.exchangeTs, fetchedAt: result.fetchedAt, fromCache: result.fromCache };
  }

  async fetchQuote(providerSymbol: string, _instrument: Instrument): Promise<QuotePayload> {
    const { candles } = await this.fetchCandles({ providerSymbol, timeframe: "1D", limit: 5 });
    const last = candles[candles.length - 1];
    const prev = candles[candles.length - 2];
    if (!last) throw new ProviderError("frankfurter", "No ECB fixing available", "UPSTREAM");
    return {
      price: last.c,
      bid: null,
      ask: null,
      changePct24h: prev ? ((last.c - prev.c) / prev.c) * 100 : null,
      high24h: null,
      low24h: null,
      volume24h: null,
      exchangeTs: last.t,
    };
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const data = await fetchJson<{ date: string; rates: Record<string, number> }>(`${BASE}/latest?base=EUR&symbols=USD`, this.provider);
    markProviderSuccess("frankfurter");
    return { ok: true, message: `Reachable. ECB EUR/USD fixing ${data.rates.USD} for ${data.date}.` };
  }
}

export const frankfurter = new FrankfurterAdapter();
