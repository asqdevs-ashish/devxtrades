import { aggregateCandles, oandaGranularity, planTimeframe, timeframeSeconds } from "@/lib/market/timeframes";
import type { Candle, Instrument, MarketDataAdapter, ProviderId, QuotePayload } from "@/lib/market/types";
import { ProviderError } from "@/lib/market/types";
import { credential, getProviderConfig, isProviderReady, markProviderSuccess, missingCredentials } from "@/server/credentials";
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
    return credential("oanda", "apiKey");
  }

  private accountId(): string | undefined {
    return credential("oanda", "accountId");
  }

  private host(): string {
    return getProviderConfig("oanda").environment === "live"
      ? "https://api-fxtrade.oanda.com"
      : "https://api-fxpractice.oanda.com";
  }

  isConfigured(): boolean {
    return isProviderReady("oanda");
  }

  missingConfig(): string[] {
    return missingCredentials("oanda");
  }

  /** Connection test: account summary + one EUR_USD price. Never returns the token. */
  async testConnection(): Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }> {
    const accountId = this.accountId();
    if (!this.token() || !accountId) return { ok: false, message: "API token and Account ID are required." };
    const env = getProviderConfig("oanda").environment ?? "practice";
    // 1) Token: /v3/accounts lists the accounts this token may use (401 = token rejected for this environment).
    let accounts: Array<{ id: string }>;
    try {
      accounts =
        (await fetchJson<{ accounts?: Array<{ id: string }> }>(`${this.host()}/v3/accounts`, this.provider, { headers: this.headers(), retries: 0 }))
          .accounts ?? [];
    } catch (err) {
      if (err instanceof ProviderError && err.code === "AUTH_FAILED") {
        throw new ProviderError(
          "oanda",
          `Authentication failed: OANDA rejected the API token for the ${env} environment. Check OANDA_API_KEY (or the token saved in Settings); a ${env === "practice" ? "live" : "practice"} token does not work here, so OANDA_ENV must match the account type.`,
          "AUTH_FAILED",
        );
      }
      throw err;
    }
    // 2) Account ID must belong to that token (account IDs are not secret; they are the user's own).
    if (!accounts.some((a) => a.id === accountId)) {
      throw new ProviderError(
        "oanda",
        `Authentication failed: the token is valid, but account ${accountId} is not one of its ${env} accounts${accounts.length ? ` (${accounts.map((a) => a.id).join(", ")})` : ""}. Check OANDA_ACCOUNT_ID.`,
        "AUTH_FAILED",
      );
    }
    const summary = await fetchJson<{ account: { currency: string; alias?: string } }>(
      `${this.host()}/v3/accounts/${encodeURIComponent(accountId)}/summary`,
      this.provider,
      { headers: this.headers(), retries: 0 },
    );
    const instruments = await fetchJson<{ instruments: Array<{ name: string; type: string }> }>(
      `${this.host()}/v3/accounts/${encodeURIComponent(accountId)}/instruments`,
      this.provider,
      { headers: this.headers(), retries: 0 },
    );
    const names = instruments.instruments.map((i) => i.name);
    markProviderSuccess("oanda");
    return {
      ok: true,
      message: `Connected to ${getProviderConfig("oanda").environment} account (${summary.account.currency}). ${names.length} tradeable instruments.`,
      details: {
        currency: summary.account.currency,
        instrumentCount: names.length,
        metals: names.filter((n) => /^X(AU|AG|PT|PD|CU)_/.test(n)),
        commodities: names.filter((n) => /(WTICO|BCO|NATGAS|CORN|WHEAT|SOYBN|SUGAR)_/.test(n)),
      },
    };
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
    const plan = planTimeframe("oanda", timeframe);
    if (!plan) throw new ProviderError("oanda", `Timeframe ${timeframe} is not available from OANDA`, "BAD_REQUEST");
    const perBase = plan.native ? 1 : Math.ceil(timeframeSeconds(timeframe) / timeframeSeconds(plan.base));
    const params = new URLSearchParams({
      granularity: oandaGranularity(plan.base),
      count: String(Math.min(5000, Math.max(10, limit * perBase))),
      price: "M",
    });
    const data = await fetchJson<OandaCandles>(
      `${this.host()}/v3/instruments/${encodeURIComponent(providerSymbol)}/candles?${params}`,
      this.provider,
      { headers: this.headers(), retries: 0 },
    );
    markProviderSuccess("oanda");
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
    const out = plan.native ? candles : aggregateCandles(candles, timeframeSeconds(timeframe), timeframeSeconds(plan.base));
    return { candles: out.slice(-limit), exchangeTs: candles.length ? candles[candles.length - 1].t : null };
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